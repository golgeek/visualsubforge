use super::*;
use crate::quality::Profile;
use subtitle_core::Editor;

fn cue(id: u64, start: u64, end: u64, text: &str) -> Cue {
    Cue::new(
        CueId(id),
        Milliseconds::new(start).unwrap(),
        Milliseconds::new(end).unwrap(),
        text.into(),
    )
    .unwrap()
}
fn fixture() -> (Profile, Document, PluginGroup) {
    let mut profile = Profile::default().custom("mixed".into(), "Mixed".into());
    profile.rules.speed.enabled = false;
    profile.timing.scene_before_ms = 0;
    profile.timing.scene_after_ms = 0;
    profile.language_tools.spelling = true;
    let doc = Document::new(vec![
        cue(1, 0, 2000, "One"),
        cue(2, 3000, 3300, "Two"),
        cue(
            3,
            5000,
            8500,
            "This line is too long to fit on a single line of text.",
        ),
        cue(4, 9000, 10500, "“Ready?”"),
        cue(5, 11000, 12500, "“Go”"),
        cue(6, 13000, 15000, "Zzyyxx"),
        cue(7, 16000, 18100, "Seven"),
        cue(8, 18000, 20000, "Eight"),
    ])
    .unwrap();
    let group = PluginGroup {
        source: "Quotes".into(),
        include: true,
        conflict: false,
        findings: [4, 5]
            .map(|id| PluginFinding {
                source_key: "quotes-grant".into(),
                source: "Quotes".into(),
                cue_id: id.to_string(),
                message: "Curly quotes".into(),
                severity: Severity::Advisory,
            })
            .into(),
        changes: vec![
            cue(4, 9000, 10500, "\"Ready?\""),
            cue(5, 11000, 12500, "\"Go\""),
        ],
    };
    (profile, doc, group)
}
fn ready(plan: &IssuePlan) -> Vec<String> {
    plan.proposals
        .iter()
        .filter(|p| p.reason == Reason::Eligible)
        .map(|p| p.id.clone())
        .collect()
}
#[test]
fn mixed_batch_restores_all_fields_in_one_step() {
    let (profile, doc, group) = fixture();
    let plan = prepare(
        doc.clone(),
        (&profile).into(),
        &Scenes::NoMedia,
        Request::default(),
        &[group],
        || Ok(()),
    )
    .unwrap();
    let ids = ready(&plan);
    assert_eq!(ids.len(), 4, "{:?} {:?}", plan.findings(), plan.proposals);
    let selection = plan.select(&ids, || Ok(())).unwrap();
    assert_eq!(
        (selection.before, selection.after),
        (6, 1),
        "{:?}",
        plan.findings()
    );
    let mut editor = Editor::new(doc.clone());
    editor.apply_edit(0, selection.edit, |_| Ok(())).unwrap();
    let fixed = editor.document().clone();
    assert_ne!(doc.cues()[1].end(), fixed.cues()[1].end());
    assert!(fixed.cues()[2].text().contains('\n'));
    assert_eq!(fixed.cues()[3].text(), "\"Ready?\"");
    assert_eq!(fixed.cues()[4].text(), "\"Go\"");
    assert_eq!(fixed.cues()[5], doc.cues()[5]);
    assert!(fixed.cues()[6].end() < fixed.cues()[7].start());
    assert!(editor.undo(1).unwrap());
    assert_eq!(editor.document(), &doc);
    assert!(editor.redo(2).unwrap());
    assert_eq!(editor.document(), &fixed);
}
#[test]
fn plugin_groups_are_indivisible_and_never_expand_scope() {
    let (profile, doc, group) = fixture();
    let scoped = Request {
        scope: Some(vec![CueId(4)]),
        ..Default::default()
    };
    let plan = prepare(
        doc.clone(),
        (&profile).into(),
        &Scenes::NoMedia,
        scoped,
        std::slice::from_ref(&group),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(plan.proposals[0].reason, Reason::OutsideScope);
    assert!(plan.select(&["g0".into()], || Ok(())).is_err());
    let plan = prepare(
        doc.clone(),
        (&profile).into(),
        &Scenes::NoMedia,
        Request::default(),
        &[group],
        || Ok(()),
    )
    .unwrap();
    assert!(plan.select(&["g0".into(), "g0".into()], || Ok(())).is_err());
    assert!(plan.select(&["n0".into()], || Ok(())).is_err());
    let result = plan.select(&["g0".into()], || Ok(())).unwrap();
    let mut editor = Editor::new(doc.clone());
    editor.apply_edit(0, result.edit, |_| Ok(())).unwrap();
    assert_eq!(editor.document().cues()[..3], doc.cues()[..3]);
    assert_eq!(editor.document().cues()[5..], doc.cues()[5..]);
    assert_eq!(result.after, 4);
}
#[test]
fn duplicate_and_opposing_checker_edits_are_order_independent() {
    let (profile, doc, group) = fixture();
    let (_, _, mut other) = fixture();
    let plan = prepare(
        doc.clone(),
        (&profile).into(),
        &Scenes::NoMedia,
        Request::default(),
        &[group, other],
        || Ok(()),
    )
    .unwrap();
    assert_eq!(ready(&plan).len(), 4);
    let (_, _, group) = fixture();
    other = fixture().2;
    other.changes[0] = cue(4, 9000, 10500, "Ready?");
    let plan = prepare(
        doc,
        (&profile).into(),
        &Scenes::NoMedia,
        Request::default(),
        &[group, other],
        || Ok(()),
    )
    .unwrap();
    assert_eq!(
        plan.proposals
            .iter()
            .filter(|p| p.reason == Reason::Conflict)
            .count(),
        2
    );
    assert!(plan.select(&["g0".into()], || Ok(())).is_err());
}
#[test]
fn checker_group_lists_every_competing_reflow_across_the_file() {
    let (mut profile, doc, mut group) = fixture();
    profile.language_tools.spelling = false;
    let mut cues = doc.cues().to_vec();
    let line = "This “line” is too long to fit on a single line of text.";
    cues[2] = cue(3, 5000, 8500, line);
    cues[3] = cue(4, 9000, 10500, line);
    group.findings.push(PluginFinding {
        cue_id: "3".into(),
        ..group.findings[0].clone()
    });
    let straight = line.replace(['“', '”'], "\"");
    group.changes.push(cue(3, 5000, 8500, &straight));
    group.changes[0] = cue(4, 9000, 10500, &straight);
    let doc = Document::new(cues).unwrap();
    let plan = prepare(
        doc.clone(),
        (&profile).into(),
        &Scenes::NoMedia,
        Request::default(),
        std::slice::from_ref(&group),
        || Ok(()),
    )
    .unwrap();
    let checker = plan
        .proposals
        .iter()
        .find(|p| p.kind == Kind::Plugin)
        .unwrap();
    assert_eq!(checker.reason, Reason::Decision);
    assert_eq!(checker.conflicts_with, ["x3", "x4"]);
    assert_eq!(plan.eligible().len(), 2);
    for id in &checker.conflicts_with {
        let native = plan.proposals.iter().find(|p| &p.id == id).unwrap();
        assert_eq!(native.reason, Reason::Decision);
        assert_eq!(native.conflicts_with, ["g0"]);
        assert!(
            plan.select(&[id.clone(), checker.id.clone()], || Ok(()))
                .is_err()
        );
    }
    let reflows = plan.select(&checker.conflicts_with, || Ok(())).unwrap();
    assert!(
        reflows.candidate.cues()[2..4]
            .iter()
            .all(|c| c.text().contains('\n'))
    );
    assert_eq!(reflows.candidate.cues()[4], doc.cues()[4]);

    // Narrowing the scope must never make the linked checker selectable.
    let scoped = prepare(
        doc,
        (&profile).into(),
        &Scenes::NoMedia,
        Request {
            scope: Some(vec![CueId(3)]),
            ..Default::default()
        },
        &[group],
        || Ok(()),
    )
    .unwrap();
    assert_eq!(scoped.eligible(), ["x3"]);
    assert!(scoped.select(&["g0".into()], || Ok(())).is_err());
}

#[test]
fn large_file_is_cancellable_and_exclusions_are_exact() {
    let (mut profile, _, _) = fixture();
    profile.language_tools.spelling = false;
    let doc = Document::new(
        (1..=10000)
            .map(|i| {
                cue(
                    i,
                    i * 3000,
                    i * 3000 + 1500,
                    "This line is too long to fit on a single line of text.",
                )
            })
            .collect(),
    )
    .unwrap();
    assert!(matches!(
        prepare(
            doc.clone(),
            (&profile).into(),
            &Scenes::NoMedia,
            Request::default(),
            &[],
            || Err(Error::Cancelled)
        ),
        Err(Error::Cancelled)
    ));
    let plan = prepare(
        doc.clone(),
        (&profile).into(),
        &Scenes::NoMedia,
        Request::default(),
        &[],
        || Ok(()),
    )
    .unwrap();
    let mut ids = ready(&plan);
    assert_eq!(ids.len(), 10000);
    ids.remove(5000);
    let result = plan.select(&ids, || Ok(())).unwrap();
    assert_eq!((result.before, result.after), (10000, 1));
    let mut editor = Editor::new(doc.clone());
    editor.apply_edit(0, result.edit, |_| Ok(())).unwrap();
    assert_eq!(editor.document().cues()[5000], doc.cues()[5000]);
    assert!(editor.document().cues()[9999].text().contains('\n'));
}

#[test]
fn plugin_timing_respects_lock_and_protected_markup() {
    use subtitle_core::{Assignment, Role};
    let (profile, doc, mut group) = fixture();
    for protected in [
        doc.cues()[3].clone().with_assignment(Some(Assignment {
            role: Role::Sign,
            group: 2.try_into().unwrap(),
            locked: true,
        })),
        cue(4, 9000, 10500, "{\\k30}Ready?"),
    ] {
        let mut cues = doc.cues().to_vec();
        cues[3] = protected;
        group.changes[0] = cue(4, 9000, 10400, cues[3].text());
        let plan = prepare(
            Document::new(cues).unwrap(),
            (&profile).into(),
            &Scenes::NoMedia,
            Request::default(),
            std::slice::from_ref(&group),
            || Ok(()),
        )
        .unwrap();
        assert!(plan.select(&["g0".into()], || Ok(())).is_err());
        assert_eq!(
            plan.proposals.iter().find(|p| p.id == "g0").unwrap().reason,
            Reason::Unsafe
        );
    }
}

#[test]
fn combined_reading_speed_can_invalidate_an_otherwise_safe_subset() {
    let (mut profile, doc, mut group) = fixture();
    profile.rules.speed.enabled = true;
    profile.rules.speed.maximum_cps = Some(10);
    profile.rules.speed.minimum_rs = None;
    profile.rules.speed.maximum_rs_exclusive = None;
    group.changes[0] = cue(4, 9000, 10500, "This would read far too quickly.");
    let plan = prepare(
        doc,
        (&profile).into(),
        &Scenes::NoMedia,
        Request::default(),
        &[group],
        || Ok(()),
    )
    .unwrap();
    assert!(plan.select(&["g0".into()], || Ok(())).is_err());
    assert!(!ready(&plan).contains(&"g0".into()));
}

#[test]
fn shot_boundary_and_partial_scene_evidence_in_a_mixed_file() {
    let (mut profile, doc, group) = fixture();
    profile.timing.scene_before_ms = 130;
    profile.timing.scene_after_ms = 130;
    let mut cues = doc.cues().to_vec();
    cues[1] = cue(2, 3000, 4500, "Two");
    let doc = Document::new(cues).unwrap();
    let cuts = vec![Milliseconds::new(3000).unwrap()];
    for scenes in [Scenes::Complete(cuts.clone()), Scenes::Provisional(cuts)] {
        let plan = prepare(
            doc.clone(),
            (&profile).into(),
            &scenes,
            Request::default(),
            std::slice::from_ref(&group),
            || Ok(()),
        )
        .unwrap();
        let mut ids = ready(&plan);
        if matches!(scenes, Scenes::Provisional(_)) {
            assert_eq!(ids.len(), 2);
            ids.extend(
                plan.proposals
                    .iter()
                    .filter(|p| p.reason == Reason::Provisional)
                    .map(|p| p.id.clone()),
            );
        }
        assert_eq!(ids.len(), 4);
        let result = plan.select(&ids, || Ok(())).unwrap();
        assert_eq!((result.before, result.after), (6, 1));
        let mut editor = Editor::new(doc.clone());
        editor.apply_edit(0, result.edit, |_| Ok(())).unwrap();
        let fixed = editor.document().clone();
        assert_eq!(fixed.cues()[1].start().get(), 3130);
        assert!(editor.undo(1).unwrap());
        assert_eq!(editor.document(), &doc);
        assert!(editor.redo(2).unwrap());
        assert_eq!(editor.document(), &fixed);
    }
}

#[test]
fn two_unsafe_checker_shifts_do_not_block_other_default_fixes() {
    let (profile, doc, mut group) = fixture();
    let mut groups = vec![];
    for (f, mut c) in group.findings.drain(..).zip(group.changes.drain(..)) {
        c = cue(c.id().0, c.start().get() + 10, c.end().get(), c.text());
        groups.push(PluginGroup {
            source: f.source.clone(),
            findings: vec![f],
            changes: vec![c],
            include: true,
            conflict: false,
        });
    }
    let plan = prepare(
        doc,
        (&profile).into(),
        &Scenes::NoMedia,
        Request::default(),
        &groups,
        || Ok(()),
    )
    .unwrap();
    assert_eq!(
        plan.proposals
            .iter()
            .filter(|p| p.reason == Reason::Unsafe)
            .count(),
        2
    );
    let ids = ready(&plan);
    assert_eq!(ids.len(), 3);
    plan.select(&ids, || Ok(())).unwrap();
}

#[test]
fn reflow_must_clear_the_profiles_actual_line_finding() {
    let profile = Profile::default();
    let doc = Document::new(vec![cue(
        1,
        0,
        4000,
        r"A careful test of\Nsubtitles that are too long for one line.",
    )])
    .unwrap();
    let plan = prepare(
        doc.clone(),
        Evaluation {
            profile: &profile,
            format: subtitle_formats::Format::Ass,
            lexicon: None,
        },
        &Scenes::NoMedia,
        Request::default(),
        &[],
        || Ok(()),
    )
    .unwrap();
    assert!(plan.findings().iter().any(|f| f.rule == Rule::LineLength));
    assert!(!plan.proposals.iter().any(|p| p.kind == Kind::Text));
    assert_eq!(plan.original(), &doc);
}
