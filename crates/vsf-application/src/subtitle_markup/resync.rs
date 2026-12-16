//! Static scene distances written by Spirit's action_resync.js (4a1a08de).
//! Borrow the body for timing validation only. The raw cues and markup
//! comparison still include every marker, including any removed by pass two.

fn milliseconds(value: &str) -> bool {
    value.bytes().all(|b| b.is_ascii_digit())
        && (value == "0" || !value.starts_with('0'))
        && value.parse::<i32>().is_ok()
}

fn scene(marker: &str, leading: bool) -> bool {
    if let Some(distance) = marker.strip_prefix("SC") {
        return distance.is_empty() || milliseconds(distance);
    }
    marker.strip_prefix("BSC").is_some_and(milliseconds)
        || marker.strip_prefix("FSC").is_some_and(milliseconds)
        || (leading && marker.strip_prefix("ESC").is_some_and(milliseconds))
}

pub(super) fn body(mut text: &str, index: usize) -> &str {
    // At most one preset header, then one scene marker at each edge. Leave
    // malformed, compound and misplaced blocks for the normal markup guard.
    if index == 0
        && let Some((offsets, rest)) = text.strip_prefix(r"{\RS").and_then(|s| s.split_once('}'))
        && let Some((start, stop)) = offsets.split_once(',')
        && milliseconds(start)
        && milliseconds(stop)
    {
        text = rest;
    }
    if let Some((marker, rest)) = text.strip_prefix(r"{\").and_then(|s| s.split_once('}'))
        && scene(marker, true)
    {
        text = rest;
    }
    if let Some((rest, marker)) = text.strip_suffix('}').and_then(|s| s.rsplit_once(r"{\"))
        && !rest.ends_with('\\')
        && scene(marker, false)
    {
        text = rest;
    }
    text
}
