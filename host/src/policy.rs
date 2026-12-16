//! UI-free timing rules, ported from JoinScheduler, MeetingTracker and HostPolicy.

use crate::schedule::Period;
use chrono::{DateTime, Duration, NaiveDateTime, Utc};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Opening,
    Connecting,
    Lobby,
    InMeeting,
    NeedsAttention,
    Ended,
}

pub const MAX_ATTEMPTS: u32 = 4;
pub fn retry_delay() -> Duration {
    Duration::seconds(30)
}

/// Retries a scheduled join a few times when Teams fails transiently.
#[derive(Default)]
pub struct JoinScheduler {
    key: Option<String>,
    attempted_at: Option<DateTime<Utc>>,
    attempts: u32,
}

impl JoinScheduler {
    pub fn should_attempt(&self, period: &Period, now: DateTime<Utc>, opened: bool) -> bool {
        if opened {
            return false;
        }
        if self.key.as_deref() != Some(&period.key()) {
            return true;
        }
        self.attempts < MAX_ATTEMPTS && self.attempted_at.map_or(true, |at| now >= at + retry_delay())
    }

    pub fn record_attempt(&mut self, period: &Period, now: DateTime<Utc>) -> u32 {
        let key = period.key();
        if self.key.as_deref() != Some(&key) {
            self.key = Some(key);
            self.attempts = 0;
        }
        self.attempts += 1;
        self.attempted_at = Some(now);
        self.attempts
    }
}

/// Turns raw Teams observations into stable phase changes. Two in-meeting reads in a row
/// are needed so a passing toolbar read cannot mark a lobby as attendance.
#[derive(Default)]
pub struct MeetingTracker {
    tracked_presence: bool,
    prior: Option<Phase>,
    missing: u32,
    requested_at: Option<DateTime<Utc>>,
}

impl MeetingTracker {
    pub fn reset(&mut self) {
        *self = MeetingTracker::default();
    }

    pub fn begin(&mut self, now: DateTime<Utc>) {
        self.reset();
        self.requested_at = Some(now);
    }

    pub fn observe(&mut self, seen: Option<Phase>, now: DateTime<Utc>) -> Option<Phase> {
        match seen {
            Some(Phase::Ended) => {
                return Some(if self.tracked_presence { Phase::Ended } else { Phase::NeedsAttention })
            }
            None => {
                self.missing += 1;
                if self.missing >= 3 {
                    return Some(Phase::NeedsAttention);
                }
                self.prior = None;
                return None;
            }
            _ => {}
        }
        self.missing = 0;
        if seen == Some(Phase::Lobby) || (seen == Some(Phase::InMeeting) && self.prior == seen) {
            self.tracked_presence = true;
            self.prior = seen;
            return seen;
        }
        if seen == Some(Phase::NeedsAttention)
            && self.requested_at.map_or(true, |at| now - at >= Duration::seconds(7))
        {
            self.prior = seen;
            return seen;
        }
        self.prior = seen;
        None
    }
}

pub fn scan_timed_out(now: DateTime<Utc>, started: DateTime<Utc>) -> bool {
    now - started >= Duration::seconds(8)
}

pub fn scan_abandoned(now: DateTime<Utc>, started: DateTime<Utc>) -> bool {
    now - started >= Duration::seconds(20)
}

pub fn should_cancel_join_at_end(now: NaiveDateTime, period: Option<&Period>, scheduled: bool) -> bool {
    matches!(period, Some(p) if scheduled && now >= p.end)
}

pub fn should_clear_meeting(
    now: NaiveDateTime,
    period: Option<&Period>,
    phase: Option<Phase>,
    phase_changed: DateTime<Utc>,
    now_utc: DateTime<Utc>,
) -> bool {
    matches!(period, Some(p) if now >= p.end)
        && matches!(phase, Some(Phase::Ended) | Some(Phase::NeedsAttention))
        && now_utc >= phase_changed + Duration::minutes(2)
}

/// A practice run has no class end, so it clears two minutes after its meeting window is gone.
pub fn should_clear_practice(
    phase: Option<Phase>,
    window_gone: bool,
    phase_changed: DateTime<Utc>,
    now_utc: DateTime<Utc>,
) -> bool {
    window_gone
        && matches!(phase, Some(Phase::Ended) | Some(Phase::NeedsAttention))
        && now_utc >= phase_changed + Duration::minutes(2)
}

/// The status a Teams window shows, from which labels and enabled actions are present.
pub fn classify_status(
    lobby_message: bool,
    lobby_label: bool,
    pre_join: bool,
    participants: bool,
    meeting_action: bool,
    leave: bool,
) -> Option<Phase> {
    // Teams may show a Leave control during pre-join or while waiting in the lobby.
    if lobby_message || (lobby_label && !(participants && meeting_action)) {
        return Some(Phase::Lobby);
    }
    if pre_join {
        return Some(Phase::NeedsAttention);
    }
    if participants && meeting_action && leave {
        Some(Phase::InMeeting)
    } else {
        None
    }
}
