use super::*;
use std::{collections::BTreeMap, fmt::Write};
mod bands;
mod chart;
mod rows;
pub(crate) use rows::timecode;

pub struct ReportOptions<'a> {
    pub original_name: &'a str,
    pub revised_name: &'a str,
    pub original_format: Format,
    pub revised_format: Format,
    pub date: &'a str,
    pub include_unchanged: bool,
}
/// Trusted fragments are produced by the package renderer. All user content in
/// them has already passed through escape_html.
#[derive(Default)]
pub struct ExtraSections {
    /// Desktop exports capture the active profile. CLI uses the authoring default.
    pub line_limit: Option<u32>,
    pub scene_cuts: SceneCuts,
    pub head_html: String,
    pub(super) reference: BTreeMap<String, Vec<ReferenceLine>>,
    pub change_html: BTreeMap<String, String>,
    pub end_html: String,
    pub open_rows: BTreeMap<String, usize>,
    pub open: usize,
    pub total: usize,
    pub author: String,
    pub round: Option<u32>,
}
pub fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
pub(crate) fn change_ids(changes: &[Change]) -> Vec<String> {
    let mut occurrences = BTreeMap::new();
    changes
        .iter()
        .map(|c| {
            let n = occurrences.entry(&c.key).or_insert(0);
            let key = escape_html(&c.key);
            let id = if *n == 0 {
                format!("change-{key}")
            } else {
                format!("change-{key}-{n}")
            };
            *n += 1;
            id
        })
        .collect()
}
const KINDS: [(&str, &str); 6] = [
    ("added", "Added"),
    ("removed", "Removed"),
    ("split", "Split or merged"),
    ("text", "Text"),
    ("style", "Style"),
    ("timing", "Timing"),
];
fn filters(out: &mut String, c: &Comparison, unchanged: bool) {
    out.push_str("<nav class=\"filters\" aria-label=\"Filter changes\"><h2>Changes</h2>");
    for (i, (k, label)) in KINDS.iter().enumerate() {
        let count = c
            .changes
            .iter()
            .filter(|row| {
                matches!((row.kind, i), (Kind::TextAndTiming, 3 | 5))
                    || (row.kind != Kind::Timing && kind_index(row) == Some(i))
                    || (i == 5 && row.kind == Kind::Timing)
            })
            .count();
        if count == 0 {
            continue;
        }
        let _ = write!(
            out,
            "<input type=\"checkbox\" class=\"vh\" id=\"f-{k}\" checked><label class=\"toggle\" for=\"f-{k}\"><span class=\"sw k-{k}\"></span>{label}<span class=\"count\">{count}</span></label>"
        );
    }
    if c.changes.iter().any(|row| row.kind == Kind::TextAndTiming) {
        out.push_str(r#"<input type="checkbox" class="vh" id="f-both"><label class="toggle" for="f-both">Only text and timing together</label>"#);
    }
    out.push_str(r#"<input type="checkbox" class="vh" id="f-keep"><label class="toggle" for="f-keep">Keep discussed rows</label>"#);
    if unchanged {
        let checked = if c.statistics.changes == 0 {
            " checked"
        } else {
            ""
        };
        let _ = write!(
            out,
            "<input type=\"checkbox\" class=\"vh\" id=\"f-unchanged\"{checked}><label class=\"toggle\" for=\"f-unchanged\">Unchanged</label>"
        );
    }
    out.push_str(r#"<input type="checkbox" class="vh" id="f-plain"><label class="toggle" for="f-plain">Hide highlighting</label>"#);
    out.push_str("<input type=\"checkbox\" class=\"vh\" id=\"f-open\"><label class=\"toggle\" for=\"f-open\">Only with open threads</label><input type=\"checkbox\" class=\"vh\" id=\"f-expand\"><label class=\"toggle\" for=\"f-expand\"><span class=\"when-off\">Expand all comments</span><span class=\"when-on\">Collapse all comments</span></label></nav>");
}
pub fn html(c: &Comparison, opts: &ReportOptions<'_>, extra: &ExtraSections) -> String {
    let Ok(page) = html_checked(c, opts, extra, |_| Ok::<_, std::convert::Infallible>(()));
    page
}

/// Check progress between rows and on the complete document. The byte
/// count includes deferred comments. An error discards the entire report.
pub fn html_checked<E>(
    c: &Comparison,
    opts: &ReportOptions<'_>,
    extra: &ExtraSections,
    mut check: impl FnMut(usize) -> std::result::Result<(), E>,
) -> std::result::Result<String, E> {
    check(0)?;
    let mut out = String::from(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Subtitle comparison</title><style>",
    );
    out.push_str(include_str!("report/report.css"));
    out.push_str("</style>");
    out.push_str(&extra.head_html);
    out.push_str("</head><body><main class=\"page\"><header><span class=\"eyebrow\">VisualSubForge · comparison report");
    if let Some(round) = extra.round {
        let _ = write!(out, " · round {round}");
    }
    let _ = write!(
        out,
        "</span><h1>{} → {}</h1><p class=\"sub\">Exported ",
        escape_html(opts.original_name),
        escape_html(opts.revised_name)
    );
    if !extra.author.is_empty() {
        let _ = write!(
            out,
            "by <strong>{}</strong> on ",
            escape_html(&extra.author)
        );
    }
    let s = &c.statistics;
    let _ = write!(
        out,
        "{} · {} original cues</p><ul class=\"chips\" aria-label=\"Comparison options\"><li>Timing tolerance {} ms</li>",
        escape_html(opts.date),
        s.original_cues,
        c.options.tolerance_ms
    );
    for (label, ignored) in [
        ("Tags", c.options.ignore_tags),
        ("Line breaks", c.options.ignore_line_breaks),
        ("Whitespace", c.options.ignore_whitespace),
    ] {
        let _ = write!(
            out,
            "<li>{label} {}</li>",
            if ignored { "ignored" } else { "compared" }
        );
    }
    out.push_str("</ul></header><dl class=\"tiles\" aria-label=\"Summary\">");
    let removed = c.changes.iter().filter(|q| q.kind == Kind::Removed).count();
    let mut tile = |label: &str, count: u32, total: u32, percent: f64| {
        let _ = write!(
            out,
            "<div><dt>{label} · {count} of {total}</dt><dd>{percent:.1}%</dd></div>"
        );
    };
    tile(
        "Originals changed",
        s.changed_cues,
        s.original_cues,
        s.total_percent,
    );
    tile(
        "Originals with text changes",
        s.text_cues,
        s.original_cues,
        s.text_percent,
    );
    tile(
        "Originals with timing changes",
        s.timing_cues,
        s.original_cues,
        s.timing_percent,
    );
    if let Some(i) = &s.including_additions {
        tile(
            "Total including additions",
            i.changed_cues,
            i.denominator,
            i.total_percent,
        );
        tile(
            "Text including additions",
            i.text_cues,
            i.denominator,
            i.text_percent,
        );
        tile(
            "Timing including additions",
            i.timing_cues,
            i.denominator,
            i.timing_percent,
        );
    }
    if s.added_cues != 0 || removed != 0 {
        let _ = write!(
            out,
            "<div><dt>cues added / removed</dt><dd>+{} / −{removed}</dd></div>",
            s.added_cues
        );
    }
    let bands = bands::Distribution::new(&c.changes);
    if s.changes > 0 {
        let delta = bands.outer_delta();
        let _ = write!(
            out,
            "<div><dt>cues in the outer reading-speed bands (by cue duration)</dt><dd>{delta:+}</dd></div>"
        );
    }
    if extra.total > 0 {
        let _ = write!(
            out,
            "<div><dt>of {} thread{}</dt><dd>{} open thread{}</dd></div>",
            extra.total,
            if extra.total == 1 { "" } else { "s" },
            extra.open,
            if extra.open == 1 { "" } else { "s" }
        );
    }
    out.push_str("</dl>");
    if s.changes == 0 {
        out.push_str("<section class=\"card empty\"><h2>No cue changes</h2></section>");
    }
    if let Some(notice) = &c.rendering_notice {
        let _ = write!(
            out,
            "<p class=\"card\">{}</p>",
            escape_html(&notice.to_string())
        );
    }
    // Preserve all visible discussion, including comments on unchanged cues.
    if s.changes > 0 || extra.total > 0 || (opts.include_unchanged && !c.changes.is_empty()) {
        let limit = extra.line_limit.unwrap_or_else(|| {
            crate::quality::Profile::default()
                .rules
                .lines
                .maximum_characters
        });
        let ids = change_ids(&c.changes);
        if s.changes > 0 {
            chart::render(&mut out, c, &ids, extra, opts.include_unchanged);
            bands.render(&mut out);
        }
        filters(&mut out, c, opts.include_unchanged);
        out.push_str("<section id=\"changes\" aria-label=\"Cue changes\"><div class=\"cols\"><span>Cue</span><span>Original</span><span>Revised</span><span>Reading speed</span></div>");
        let mut blocks = c.blocks.iter().enumerate().peekable();
        let mut cue_discussion = String::new();
        for (i, (row, id)) in c.changes.iter().zip(&ids).enumerate() {
            check(out.len() + cue_discussion.len() + extra.end_html.len())?;
            if row.kind == Kind::Unchanged {
                if let Some(threads) = extra.change_html.get(id)
                    && let Some(q) = row.revised.first()
                {
                    let target = if opts.include_unchanged {
                        format!("discussion-{id}")
                    } else {
                        id.clone()
                    };
                    let _ = write!(
                        cue_discussion,
                        "<article class=\"detached-card\" id=\"{target}\"><strong>Cue #{}</strong><div class=\"side\">{}</div>{threads}</article>",
                        q.source_index + 1,
                        escape_html(&q.text)
                    );
                }
                if !opts.include_unchanged {
                    continue;
                }
            }
            if let Some(&(n, b)) = blocks.peek()
                && b.first as usize == i
            {
                let _ = write!(
                    out,
                    "<div class=\"shift k-timing\"><input type=\"checkbox\" class=\"vh sb\" id=\"b-{}\"><label class=\"shift-head\" for=\"b-{}\"><span class=\"chev\"></span><span class=\"kind k-timing\">Timing</span><span>Shifted {} cues by <strong>{:+.3} s</strong></span><span class=\"tc\">{} → {}</span></label><div class=\"shift-body\">",
                    n + 1,
                    n + 1,
                    b.end - b.first,
                    b.delta_ms as f64 / 1000.,
                    rows::timecode(b.revised_start_ms, opts.revised_format),
                    rows::timecode(b.revised_end_ms, opts.revised_format)
                );
            }
            rows::row(&mut out, row, id, opts, extra, limit);
            if blocks.peek().is_some_and(|(_, b)| b.end as usize == i + 1) {
                out.push_str("</div></div>");
                blocks.next();
            }
        }
        out.push_str("</section>");
        if !cue_discussion.is_empty() {
            let _ = write!(
                out,
                "<section class=\"detached\"><h2>Discussion on unchanged cues</h2>{cue_discussion}</section>"
            );
        }
        out.push_str(&extra.end_html);
    }
    out.push_str("</main></body></html>\n");
    check(out.len())?;
    Ok(out)
}
