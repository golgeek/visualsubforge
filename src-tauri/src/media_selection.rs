//! Only the media control worker owns a run or changes mpv's clipping/loop options.
use crate::media::{Audition, RunState};
use media_player::Player;

#[derive(Default)]
pub struct SelectionPlayback {
    target: Option<Target>,
    // Keep the exclusive clip end for legacy ClearPlaySelection(None) after
    // native keep-open has parked on the final frame and the run has expired.
    completed_end: Option<f64>,
}

#[derive(Clone, Copy)]
struct Target {
    start: f64,
    end: Option<f64>,
    // None identifies cursor-to-EOF playback. Editing a range cannot retarget it.
    audition: Option<Audition>,
    looping: bool,
}

impl Target {
    fn cursor(start: f64, looping: bool) -> Self {
        Self {
            start,
            end: None,
            audition: None,
            looping,
        }
    }

    fn interval(start: f64, end: f64, audition: Audition, looping: bool) -> Self {
        let (start, end) = match audition {
            Audition::Whole => (start, end),
            Audition::Start => (start, end.min(start + 0.5)),
            Audition::End => (start.max(end - 0.5), end),
        };
        Self {
            start,
            end: Some(end),
            audition: Some(audition),
            looping,
        }
    }

    fn contains(self, position: f64) -> bool {
        self.start <= position && self.end.is_none_or(|end| position < end)
    }

    fn install(self, player: &mut Player) -> Result<(), String> {
        if self.looping {
            let end = self
                .end
                .or_else(|| player.number(c"duration"))
                .ok_or("Unknown loop end")?;
            if end <= self.start {
                return Err("Loop start must precede the end of media".into());
            }
            player.command(&["set", "ab-loop-a", &self.start.to_string()])?;
            player.command(&["set", "ab-loop-b", &end.to_string()])
        } else if let Some(end) = self.end {
            player.command(&["set", "end", &end.to_string()])
        } else {
            Ok(())
        }
    }
}

fn exact_seek(player: &mut Player, seconds: f64) -> Result<(), String> {
    player.command(&["seek", &seconds.to_string(), "absolute+exact"])
}

impl SelectionPlayback {
    pub fn state(&self, player: &mut Player) -> RunState {
        match (self.target, player.paused()) {
            (None, true) => RunState::Idle,
            (Some(_), true) => RunState::Paused,
            (_, false) => RunState::Running,
        }
    }

    pub fn finish_if_drained(&mut self, player: &mut Player) -> Result<(), String> {
        if self.target.is_some()
            && player.paused()
            && !player.seeking()
            && player.flag(c"eof-reached")
        {
            let end = self.target.and_then(|t| t.end);
            self.cancel(player)?;
            self.completed_end = end;
        }
        Ok(())
    }

    pub fn preview(&mut self, player: &mut Player, seconds: f64) -> Result<(), String> {
        if self.state(player) != RunState::Idle {
            return Ok(());
        }
        // The bundled mpv selects a containing frame using real decoded PTS. A
        // system mpv still seeks exactly and leaves the frame timestamp unknown.
        self.completed_end = None;
        let mode = if player.number(c"vsf-frame-preview-version") == Some(1.0) {
            "absolute+containing"
        } else {
            "absolute+exact"
        };
        player.command(&["seek", &seconds.to_string(), mode])
    }

    pub fn start(
        &mut self,
        player: &mut Player,
        start: f64,
        end: Option<f64>,
        looping: bool,
        audition: Audition,
    ) -> Result<(), String> {
        let target = end.map_or(Target::cursor(start, looping), |end| {
            Target::interval(start, end, audition, looping)
        });
        // Restart is intentional, even when a paused run has identical bounds.
        self.stop(player)?;
        self.target = Some(target);
        let result = target
            .install(player)
            .and_then(|()| exact_seek(player, target.start))
            .and_then(|()| player.command(&["set", "pause", "no"]));
        self.finish_change(player, result)
    }

    fn finish_change(
        &mut self,
        player: &mut Player,
        result: Result<(), String>,
    ) -> Result<(), String> {
        if let Err(error) = result {
            self.stop(player)
                .map_err(|cleanup| format!("{error}; stopping partial run: {cleanup}"))?;
            return Err(error);
        }
        Ok(())
    }

    pub fn retarget(
        &mut self,
        player: &mut Player,
        start: f64,
        end: f64,
        queued_audio: bool,
    ) -> Result<(), String> {
        let Some(previous) = self.target else {
            return Ok(());
        };
        let Some(audition) = previous.audition else {
            return Ok(());
        };
        let target = Target::interval(start, end, audition, previous.looping);
        if target.start == previous.start && target.end == previous.end {
            return Ok(());
        }
        let position = crate::media_transport::position(player, queued_audio)
            .ok_or("Playback position is unavailable for range editing")?;
        let inside = target.contains(position);
        if !inside && !target.looping {
            return self.stop(player);
        }
        self.target = Some(target);
        let result = target.install(player).and_then(|()| {
            if inside {
                Ok(())
            } else {
                exact_seek(player, target.start)
            }
        });
        self.finish_change(player, result)
    }

    pub fn stop(&mut self, player: &mut Player) -> Result<(), String> {
        player.command(&["set", "pause", "yes"])?;
        self.cancel(player)
    }

    pub fn pause(&mut self, player: &mut Player, paused: bool) -> Result<(), String> {
        let was_running = !player.paused();
        player.command(&["set", "pause", if paused { "yes" } else { "no" }])?;
        if self.target.is_none() && (was_running || !paused) {
            self.target = Some(Target::cursor(0., false));
        }
        Ok(())
    }

    pub fn seek(&mut self, player: &mut Player, seconds: f64) -> Result<(), String> {
        self.completed_end = None;
        if self.target.is_none_or(|t| t.contains(seconds)) {
            return exact_seek(player, seconds);
        }
        // An explicit scrub out of the run releases its clip. Freeze output
        // first, so a rejected seek cannot leave unconstrained audio playing.
        let paused = player.paused();
        self.stop(player)?;
        exact_seek(player, seconds)?;
        self.target = Some(Target::cursor(0., false));
        self.pause(player, paused)
    }

    pub fn cancel(&mut self, player: &mut Player) -> Result<(), String> {
        // Do not use the seamless live-loop continuation seek when stopping or
        // replacing a run. Its next position is explicitly chosen by the caller.
        player.command(&["set", "end", "none"])?;
        player.command(&["set", "ab-loop-a", "no"])?;
        player.command(&["set", "ab-loop-b", "no"])?;
        self.target = None;
        self.completed_end = None;
        Ok(())
    }

    // Older explicit cue/selection commands retain their paused-selection behavior.
    pub fn play(
        &mut self,
        player: &mut Player,
        start: f64,
        end: f64,
        queued_audio: bool,
    ) -> Result<(), String> {
        if self.target.is_some_and(|t| {
            t.audition == Some(Audition::Whole) && t.start == start && t.end == Some(end)
        }) && player.paused()
            && !player.flag(c"eof-reached")
            && crate::media_transport::position(player, queued_audio)
                .is_some_and(|t| start < t && t < end)
        {
            self.pause(player, false)
        } else {
            self.start(player, start, Some(end), false, Audition::Whole)
        }
    }

    pub fn seek_to_cue(&mut self, player: &mut Player, start: f64, end: f64) -> Result<(), String> {
        if self.target.is_some_and(|t| t.audition.is_some()) && !player.paused() {
            self.start(player, start, Some(end), false, Audition::Whole)
        } else {
            self.cancel(player)?;
            exact_seek(player, start)
        }
    }

    pub fn clear_selection(
        &mut self,
        player: &mut Player,
        seek: Option<f64>,
    ) -> Result<(), String> {
        let cursor = seek.or_else(|| {
            self.target
                .and_then(|t| t.end)
                .or(self.completed_end)
                .filter(|end| {
                    player.flag(c"eof-reached")
                        && player
                            .number(c"duration")
                            .is_some_and(|duration| *end < duration)
                })
        });
        self.cancel(player)?;
        if let Some(seconds) = cursor {
            exact_seek(player, seconds)?;
        }
        Ok(())
    }

    pub fn cleared_loop(&mut self) {
        if let Some(t) = &mut self.target
            && t.looping
        {
            // clear_loop() has already continued at the submitted-audio boundary.
            *t = Target::cursor(0., false);
        }
    }
}
