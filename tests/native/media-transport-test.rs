//! Compile the actual transport policy against a deterministic client boundary.
//! These tests validate transactions/errors, not mpv or native audio output.
extern crate self as media_player;

use std::{collections::BTreeMap, ffi::CStr};

#[path = "../../src-tauri/src/media_transport.rs"]
mod media_transport;

pub struct Player {
    properties: BTreeMap<String, String>,
    commands: Vec<Vec<String>>,
    fail: Vec<Vec<String>>,
}

impl Player {
    fn new(paused: bool) -> Self {
        let mut player = Self {
            properties: [
                ("ab-loop-a", ".5"),
                ("ab-loop-b", ".823"),
                ("aid", "1"),
                ("audio-pts", ".65"),
                ("time-pos", ".66"),
                ("vsf-audio-continuation-version", "1"),
                ("vsf-audio-continuation-pts", ".7"),
                ("current-ao", "coreaudio"),
            ]
            .into_iter()
            .map(|(k, v)| (k.into(), v.into()))
            .collect(),
            commands: vec![],
            fail: vec![],
        };
        player
            .properties
            .insert("pause".into(), if paused { "yes" } else { "no" }.into());
        player
    }

    pub fn text(&mut self, name: &CStr) -> Option<String> {
        self.properties.get(name.to_str().unwrap()).cloned()
    }

    pub fn number(&mut self, name: &CStr) -> Option<f64> {
        self.text(name)?.parse().ok()
    }

    pub fn flag(&mut self, name: &CStr) -> bool {
        self.text(name).as_deref() == Some("yes")
    }

    pub fn paused(&mut self) -> bool {
        self.flag(c"pause")
    }

    pub fn seeking(&mut self) -> bool {
        self.flag(c"seeking")
    }

    pub fn command(&mut self, args: &[&str]) -> Result<(), String> {
        self.commands
            .push(args.iter().map(|s| (*s).into()).collect());
        if let Some(index) = self.fail.iter().position(|failure| failure == args) {
            self.fail.remove(index);
            return Err("injected client failure".into());
        }
        if args[0] == "set" {
            self.properties.insert(args[1].into(), args[2].into());
        }
        Ok(())
    }
}

#[test]
fn resting_cursor_requires_a_settled_pause_at_the_client_boundary() {
    let mut player = Player::new(true);
    player.properties.remove("audio-pts");
    player.properties.insert("time-pos".into(), "2.5".into());
    assert_eq!(media_transport::position(&mut player, true), Some(2.5));

    player.properties.insert("seeking".into(), "yes".into());
    assert_eq!(media_transport::position(&mut player, true), None);

    player.properties.insert("seeking".into(), "no".into());
    player.properties.insert("pause".into(), "no".into());
    assert_eq!(media_transport::position(&mut player, true), None);

    player.properties.insert("audio-pts".into(), "2.49".into());
    assert_eq!(media_transport::position(&mut player, true), Some(2.49));
}

#[test]
fn submitted_clear_preserves_pause_and_does_not_change_follow_clock() {
    for paused in [false, true] {
        let mut player = Player::new(paused);
        media_transport::clear_loop(&mut player, true).unwrap();
        assert_eq!(player.paused(), paused);
        assert_eq!(player.text(c"ab-loop-a").as_deref(), Some("no"));
        assert_eq!(player.text(c"ab-loop-b").as_deref(), Some("no"));
        assert!(
            player
                .commands
                .iter()
                .any(|c| c == &["seek", "0.7", "absolute+exact"])
        );
        assert_eq!(media_transport::position(&mut player, true), Some(0.65));
    }
}

#[test]
fn unavailable_continuation_never_falls_back_to_audible_position() {
    for paused in [false, true] {
        let mut player = Player::new(paused);
        player.properties.remove("vsf-audio-continuation-pts");
        assert!(
            media_transport::clear_loop(&mut player, true)
                .unwrap_err()
                .contains("continuation")
        );
        assert!(!player.commands.iter().any(|c| c[0] == "seek"));
        assert_eq!(player.text(c"ab-loop-a").as_deref(), Some(".5"));
        assert_eq!(player.text(c"ab-loop-b").as_deref(), Some(".823"));
        assert_eq!(player.paused(), paused);
    }
}

#[test]
fn other_outputs_and_old_libraries_keep_their_existing_policy() {
    for (key, value) in [
        ("current-ao", "wasapi"),
        ("vsf-audio-continuation-version", "0"),
    ] {
        let mut player = Player::new(false);
        player.properties.insert(key.into(), value.into());
        media_transport::clear_loop(&mut player, true).unwrap();
        assert!(
            player
                .commands
                .iter()
                .any(|c| c == &["seek", "0.65", "absolute+exact"])
        );
    }
}

#[test]
fn failed_seek_restores_endpoints_and_pause() {
    let mut player = Player::new(false);
    player
        .fail
        .push(vec!["seek".into(), "0.7".into(), "absolute+exact".into()]);
    assert!(media_transport::clear_loop(&mut player, true).is_err());
    assert_eq!(player.text(c"ab-loop-a").as_deref(), Some(".5"));
    assert_eq!(player.text(c"ab-loop-b").as_deref(), Some(".823"));
    assert!(!player.paused());
}

#[test]
fn failed_rollback_reports_the_failure_and_keeps_output_paused() {
    let mut player = Player::new(false);
    player.properties.remove("vsf-audio-continuation-pts");
    player
        .fail
        .push(vec!["set".into(), "ab-loop-a".into(), ".5".into()]);
    assert!(
        media_transport::clear_loop(&mut player, true)
            .unwrap_err()
            .contains("remains paused")
    );
    assert!(player.paused());
}

// This standalone rustc harness has no Tauri or serde dependency.
mod media {
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub enum Audition {
        Whole,
        Start,
        End,
    }
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum RunState {
        Idle,
        Running,
        Paused,
    }
}
use media::{Audition, RunState};

#[path = "../../src-tauri/src/media_selection.rs"]
mod media_selection;

#[test]
fn one_shot_resumes_only_a_user_pause_inside_the_same_session_and_range() {
    let mut player = Player::new(true);
    let mut selection = media_selection::SelectionPlayback::default();
    let starts = |player: &Player| {
        player
            .commands
            .iter()
            .filter(|cmd| cmd[0] == "seek")
            .count()
    };
    selection.play(&mut player, 0.5, 1.5, false).unwrap();
    assert_eq!(starts(&player), 1);
    selection.pause(&mut player, true).unwrap();
    selection.play(&mut player, 0.5, 1.5, false).unwrap();
    assert_eq!(starts(&player), 1);
    // The last displayed frame can lie strictly inside the cut after natural EOF.
    player.command(&["set", "pause", "yes"]).unwrap();
    player.command(&["set", "eof-reached", "yes"]).unwrap();
    selection.play(&mut player, 0.5, 1.5, false).unwrap();
    assert_eq!(starts(&player), 2);
    player.command(&["set", "eof-reached", "no"]).unwrap();
    selection.pause(&mut player, true).unwrap();
    selection = Default::default(); // media worker replaces its run owner on open
    selection.play(&mut player, 0.5, 1.5, false).unwrap();
    assert_eq!(starts(&player), 3);
}

#[test]
fn cue_retargets_playback_and_an_outside_seek_removes_the_native_cut() {
    let mut player = Player::new(true);
    let mut selection = media_selection::SelectionPlayback::default();
    selection.play(&mut player, 0.5, 1.5, false).unwrap();
    selection.seek_to_cue(&mut player, 2.0, 3.0).unwrap();
    assert_eq!(player.text(c"end").as_deref(), Some("3"));
    selection.seek(&mut player, 2.4).unwrap();
    assert_eq!(player.text(c"end").as_deref(), Some("3"));
    selection.seek(&mut player, 4.0).unwrap();
    assert_eq!(player.text(c"end").as_deref(), Some("none"));
    assert!(
        player
            .commands
            .iter()
            .any(|cmd| cmd == &["seek", "4", "absolute+exact"])
    );
    assert!(!player.paused());
    selection.seek_to_cue(&mut player, 2.0, 3.0).unwrap();
    assert_eq!(player.text(c"end").as_deref(), Some("none"));
}

#[test]
fn failed_range_seek_does_not_leave_a_native_end_on_the_file() {
    let mut player = Player::new(true);
    player
        .fail
        .push(vec!["seek".into(), "1".into(), "absolute+exact".into()]);
    let mut selection = media_selection::SelectionPlayback::default();
    assert!(selection.play(&mut player, 1.0, 2.0, false).is_err());
    assert_eq!(player.text(c"end").as_deref(), Some("none"));
    assert!(player.paused());
}

#[test]
fn points_never_seek_an_active_or_paused_run_and_play_restarts() {
    for looping in [true, false] {
        let mut player = Player::new(true);
        let mut run = media_selection::SelectionPlayback::default();
        run.start(&mut player, 0.5, Some(1.5), looping, Audition::Whole)
            .unwrap();
        assert_eq!(run.state(&mut player), RunState::Running);
        player.commands.clear();
        run.preview(&mut player, 2.).unwrap();
        assert!(player.commands.is_empty());
        run.pause(&mut player, true).unwrap();
        player.commands.clear();
        run.preview(&mut player, 3.).unwrap();
        assert!(player.commands.is_empty());
        assert_eq!(run.state(&mut player), RunState::Paused);
        run.pause(&mut player, false).unwrap();
        assert_eq!(player.commands, [vec!["set", "pause", "no"]]);
        run.stop(&mut player).unwrap();
        assert_eq!(run.state(&mut player), RunState::Idle);
        assert_eq!(player.text(c"end").as_deref(), Some("none"));
        assert_eq!(player.text(c"ab-loop-b").as_deref(), Some("no"));
        player
            .command(&["set", "vsf-frame-preview-version", "1"])
            .unwrap();
        run.preview(&mut player, 2.05).unwrap();
        assert_eq!(
            player.commands.last().unwrap(),
            &["seek", "2.05", "absolute+containing"]
        );
        run.start(&mut player, 0.5, Some(1.5), looping, Audition::Whole)
            .unwrap();
        assert_eq!(
            player.commands[player.commands.len() - 2],
            ["seek", "0.5", "absolute+exact"]
        );
    }
}
#[test]
fn cursor_run_ignores_range_and_replacements_observe_clock_and_pause() {
    let mut player = Player::new(false);
    player.command(&["set", "duration", "10"]).unwrap();
    let mut run = media_selection::SelectionPlayback::default();
    run.start(&mut player, 0.5, None, true, Audition::Whole)
        .unwrap();
    assert_eq!(player.text(c"ab-loop-b").as_deref(), Some("10"));
    player.commands.clear();
    run.retarget(&mut player, 3., 4., false).unwrap();
    assert!(player.commands.is_empty());
    for looping in [true, false] {
        run.start(&mut player, 0.5, Some(1.5), looping, Audition::Whole)
            .unwrap();
        player.commands.clear();
        run.retarget(&mut player, 0.6, 2., false).unwrap();
        assert!(
            !player
                .commands
                .iter()
                .any(|cmd| cmd[0] == "seek" || cmd[1] == "pause")
        );
        run.pause(&mut player, true).unwrap();
        run.retarget(&mut player, 4., 5., false).unwrap();
        assert!(player.paused());
        if looping {
            assert_eq!(run.state(&mut player), RunState::Paused);
            assert_eq!(
                player.commands.last().unwrap(),
                &["seek", "4", "absolute+exact"]
            );
            run.cleared_loop();
            player.commands.clear();
            run.retarget(&mut player, 3., 4., false).unwrap();
            assert!(player.commands.is_empty());
        } else {
            assert_eq!(run.state(&mut player), RunState::Idle);
        }
    }
}
#[test]
fn endpoint_auditions_retarget_the_edited_half_second_and_shorten_to_fit() {
    let mut player = Player::new(true);
    let mut run = media_selection::SelectionPlayback::default();
    run.start(&mut player, 1., Some(2.), true, Audition::End)
        .unwrap();
    assert_eq!(player.text(c"ab-loop-a").as_deref(), Some("1.5"));
    run.retarget(&mut player, 1., 2.01, false).unwrap();
    assert!((player.number(c"ab-loop-a").unwrap() - 1.51).abs() < 1e-8);
    assert_eq!(player.number(c"ab-loop-b"), Some(2.01));
    run.start(&mut player, 0., Some(1.), false, Audition::Start)
        .unwrap();
    assert_eq!(player.number(c"end"), Some(0.5));
    run.start(&mut player, 0., Some(0.01), false, Audition::End)
        .unwrap();
    assert_eq!(player.number(c"end"), Some(0.01));
    player.command(&["set", "pause", "yes"]).unwrap();
    player.command(&["set", "eof-reached", "yes"]).unwrap();
    run.finish_if_drained(&mut player).unwrap();
    assert_eq!(run.state(&mut player), RunState::Idle);
    assert_eq!(player.text(c"end").as_deref(), Some("none"));
}

#[test]
fn explicit_clear_selection_seeks_after_removing_the_native_cut() {
    let mut player = Player::new(true);
    let mut run = media_selection::SelectionPlayback::default();
    run.play(&mut player, 1., 2., false).unwrap();
    run.clear_selection(&mut player, Some(2.5)).unwrap();
    assert_eq!(player.text(c"end").as_deref(), Some("none"));
    assert_eq!(
        player.commands.last().unwrap(),
        &["seek", "2.5", "absolute+exact"]
    );
}

#[test]
fn legacy_clear_after_natural_completion_seeks_to_the_exclusive_end() {
    let mut player = Player::new(true);
    let mut run = media_selection::SelectionPlayback::default();
    run.play(&mut player, 1., 2., false).unwrap();
    player.command(&["set", "duration", "5"]).unwrap();
    player.command(&["set", "pause", "yes"]).unwrap();
    player.command(&["set", "eof-reached", "yes"]).unwrap();
    run.finish_if_drained(&mut player).unwrap();
    run.clear_selection(&mut player, None).unwrap();
    assert_eq!(
        player.commands.last().unwrap(),
        &["seek", "2", "absolute+exact"]
    );
}

#[test]
fn failed_live_loop_retarget_stops_and_clears_both_native_endpoints() {
    let mut player = Player::new(true);
    let mut run = media_selection::SelectionPlayback::default();
    run.start(&mut player, 1., Some(2.), true, Audition::Whole)
        .unwrap();
    player
        .fail
        .push(vec!["set".into(), "ab-loop-b".into(), "5".into()]);
    assert!(run.retarget(&mut player, 4., 5., false).is_err());
    assert!(player.paused());
    assert_eq!(run.state(&mut player), RunState::Idle);
    assert_eq!(player.text(c"ab-loop-a").as_deref(), Some("no"));
    assert_eq!(player.text(c"ab-loop-b").as_deref(), Some("no"));
}

#[test]
fn failed_scrub_out_of_a_run_never_releases_unbounded_audio() {
    let mut player = Player::new(true);
    let mut run = media_selection::SelectionPlayback::default();
    run.start(&mut player, 1., Some(2.), false, Audition::Whole)
        .unwrap();
    player
        .fail
        .push(vec!["seek".into(), "4".into(), "absolute+exact".into()]);
    assert!(run.seek(&mut player, 4.).is_err());
    assert!(player.paused());
    assert_eq!(run.state(&mut player), RunState::Idle);
}
