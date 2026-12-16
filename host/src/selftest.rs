//! `Homeroom.exe --self-test [result file]`: schedule, retries, links, join signals and preferences.

use crate::links::{desktop_link, valid};
use crate::log;
use crate::policy::{self, classify_status, JoinScheduler, MeetingTracker, Phase};
use crate::prefs::{Preferences, Store};
use crate::schedule::{self, due, due_default, next, on, Period, SUBJECTS};
use chrono::{Duration, NaiveDate, TimeZone, Utc};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

fn check(condition: bool, name: &str) -> Result<(), String> {
    if condition {
        Ok(())
    } else {
        Err(format!("Check failed for {name}"))
    }
}

pub fn run(result_file: Option<&str>) -> i32 {
    log::set_silent(true);
    let folder = std::env::temp_dir().join(format!("Homeroom-Lite-test-{}", fastrand::u64(..)));
    let _ = fs::create_dir_all(&folder);
    let outcome = checks(&folder);
    let _ = fs::remove_dir_all(&folder);
    let (code, text) = match outcome {
        Ok(()) => (0, "Schedule, retries, recovery, calendar, Teams links, join signals and preferences passed.".to_string()),
        Err(error) => (1, error),
    };
    if let Some(file) = result_file {
        let _ = fs::write(file, text);
    }
    code
}

fn checks(folder: &Path) -> Result<(), String> {
    let monday = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap().and_hms_opt(0, 0, 0).unwrap();
    let friday = monday + Duration::days(4);
    let filipino = monday + Duration::hours(8);
    let none: &[String] = &[];
    let no_early = BTreeMap::new();

    check(on(monday.date()).len() == 7 && SUBJECTS.len() == 10, "schedule and subjects")?;
    let classes = (0..5).flat_map(|d| on((monday + Duration::days(d)).date())).filter(|p| !p.vacant()).count();
    check(classes == 33, "weekday classes")?;
    check(next(monday + Duration::minutes(462)).and_then(|p| p.subject).as_deref() == Some("Filipino"), "Monday next class")?;
    let subject = |p: Option<Period>| p.and_then(|p| p.subject);
    check(due_default(filipino - Duration::seconds(1)).is_none() && subject(due_default(filipino)).as_deref() == Some("Filipino"), "start boundary")?;
    check(
        subject(due_default(filipino + Duration::seconds(299))).as_deref() == Some("Filipino")
            && subject(due_default(filipino + Duration::seconds(899))).as_deref() == Some("Filipino")
            && due_default(filipino + Duration::minutes(15)).is_none(),
        "catch-up boundary",
    )?;
    check(due(filipino, 15, &["2026-11-30".to_string()], &no_early).is_none(), "no-class date")?;
    let early: BTreeMap<String, String> = [("2026-11-30".to_string(), "12:00".to_string())].into();
    check(subject(due(monday + Duration::minutes(670), 15, none, &early)).as_deref() == Some("TLE"), "class before early dismissal")?;
    check(due(monday + Duration::minutes(760), 15, none, &early).is_none(), "class after early dismissal")?;
    check(schedule::cutoff(monday.date(), &early) == Some(monday + Duration::hours(12)), "early dismissal cutoff")?;
    check(subject(due_default(monday + Duration::days(1) + Duration::hours(8))).as_deref() == Some("MAPEH"), "Tuesday morning")?;
    check(
        due_default(monday + Duration::days(2) + Duration::hours(7)).is_none()
            && subject(due_default(monday + Duration::days(3) + Duration::hours(7))).as_deref() == Some("ICT"),
        "vacant and ICT",
    )?;
    check(due_default(monday + Duration::days(3) + Duration::minutes(550)).is_none(), "Thursday vacancy")?;
    check(due_default(monday + Duration::minutes(740)).is_none(), "lunch")?;
    check(next(friday + Duration::hours(15)).map(|p| p.start) == Some(monday + Duration::days(7) + Duration::hours(7)), "weekend rollover")?;
    check(schedule::qatar_time(Utc.with_ymd_and_hms(2026, 11, 29, 23, 30, 0).unwrap()) == monday + Duration::minutes(150), "Qatar day boundary")?;

    let mut scheduler = JoinScheduler::default();
    let class = due_default(filipino).unwrap();
    let at = Utc.with_ymd_and_hms(2026, 11, 30, 5, 0, 0).unwrap();
    check(scheduler.should_attempt(&class, at, false), "first join attempt")?;
    check(scheduler.record_attempt(&class, at) == 1, "first attempt count")?;
    check(!scheduler.should_attempt(&class, at + Duration::seconds(29), false), "retry waits")?;
    check(scheduler.should_attempt(&class, at + Duration::seconds(30), false), "retry after delay")?;
    for s in [30, 60, 90] {
        scheduler.record_attempt(&class, at + Duration::seconds(s));
    }
    check(!scheduler.should_attempt(&class, at + Duration::seconds(200), false), "retry limit")?;
    check(!scheduler.should_attempt(&class, at, true), "recorded launch blocks retry")?;
    check(scheduler.should_attempt(&due_default(monday + Duration::days(1) + Duration::hours(8)).unwrap(), at, false), "new class resets retry")?;

    let mut tracker = MeetingTracker::default();
    tracker.begin(at);
    check(tracker.observe(None, at).is_none() && tracker.observe(None, at).is_none() && tracker.observe(None, at) == Some(Phase::NeedsAttention), "missing meeting observations")?;
    tracker.begin(at);
    check(tracker.observe(Some(Phase::Lobby), at) == Some(Phase::Lobby) && tracker.observe(Some(Phase::Ended), at) == Some(Phase::Ended), "lobby then meeting ended")?;
    tracker.begin(at);
    check(tracker.observe(Some(Phase::Ended), at) == Some(Phase::NeedsAttention), "unconfirmed meeting ended")?;
    tracker.begin(at);
    check(tracker.observe(Some(Phase::InMeeting), at).is_none() && tracker.observe(Some(Phase::InMeeting), at + Duration::seconds(1)) == Some(Phase::InMeeting), "meeting needs two observations")?;
    tracker.begin(at);
    check(
        tracker.observe(Some(Phase::NeedsAttention), at + Duration::seconds(6)).is_none()
            && tracker.observe(Some(Phase::NeedsAttention), at + Duration::seconds(7)) == Some(Phase::NeedsAttention),
        "attention grace period",
    )?;

    check(!policy::scan_timed_out(at + Duration::seconds(7), at) && policy::scan_timed_out(at + Duration::seconds(8), at), "status scan timeout")?;
    check(!policy::scan_abandoned(at + Duration::seconds(19), at) && policy::scan_abandoned(at + Duration::seconds(20), at), "status scan abandon")?;
    check(
        policy::should_cancel_join_at_end(monday + Duration::hours(9), Some(&class), true)
            && !policy::should_cancel_join_at_end(monday + Duration::hours(9), Some(&class), false),
        "cancel scheduled join at class end",
    )?;
    let nine = monday + Duration::hours(9);
    check(
        policy::should_clear_meeting(nine, Some(&class), Some(Phase::NeedsAttention), at, at + Duration::minutes(2))
            && !policy::should_clear_meeting(nine, Some(&class), Some(Phase::InMeeting), at, at + Duration::minutes(2))
            && !policy::should_clear_meeting(nine, Some(&class), Some(Phase::NeedsAttention), at, at + Duration::minutes(1)),
        "end-of-class cleanup",
    )?;
    check(
        policy::should_clear_practice(Some(Phase::Ended), true, at, at + Duration::minutes(2))
            && !policy::should_clear_practice(Some(Phase::Ended), false, at, at + Duration::minutes(2))
            && !policy::should_clear_practice(Some(Phase::InMeeting), true, at, at + Duration::minutes(2))
            && !policy::should_clear_practice(Some(Phase::NeedsAttention), true, at, at + Duration::minutes(1)),
        "practice cleanup",
    )?;

    let sample = "https://teams.microsoft.com/meet/000000000000000?p=PaSSCase";
    check(log::redact(sample) == "https://teams.microsoft.com/meet/000000000000000?...", "meeting passcode redaction")?;
    check(desktop_link(sample).as_deref() == Some("msteams://teams.microsoft.com/meet/000000000000000?p=PaSSCase"), "case-sensitive Teams passcode")?;
    check(valid("https://teams.microsoft.com/l/meetup-join/19%3ameeting_fake%40thread.v2/0?context=Example"), "long Teams link")?;
    check(!valid("https://teams.microsoft.com.example/meet/123") && !valid("file:///meet/123") && !valid("https://user@teams.microsoft.com/meet/1") && !valid("https://teams.microsoft.com:444/meet/1"), "meeting link validation")?;
    check(classify_status(false, false, false, false, false, true).is_none(), "Leave alone cannot confirm attendance")?;
    check(classify_status(false, false, false, true, false, true).is_none(), "partial meeting toolbar remains unconfirmed")?;
    check(classify_status(false, false, true, true, true, true) == Some(Phase::NeedsAttention), "pre-join takes precedence over toolbar")?;
    check(classify_status(true, false, false, true, true, true) == Some(Phase::Lobby), "direct lobby message overrides toolbar")?;
    check(classify_status(false, true, false, false, false, true) == Some(Phase::Lobby), "lobby label with limited controls")?;
    check(classify_status(false, true, false, true, true, true) == Some(Phase::InMeeting), "waiting label does not override a meeting toolbar")?;
    check(classify_status(false, false, false, true, true, true) == Some(Phase::InMeeting), "meeting toolbar confirms attendance")?;

    let store = Store::new(folder.join("test.json"), false);
    let seed = folder.join("initial.json");
    fs::write(&seed, format!("\u{feff}{{\"Filipino\":\"{sample}\"}}")).map_err(|e| e.to_string())?;
    let mut preferences = store.load(&seed);
    check(preferences.link_for("Filipino") == Some(sample) && preferences.link_for("Homeroom").is_none(), "link preload")?;
    check(preferences.catch_up_minutes == 15 && preferences.no_class_dates.is_empty(), "new preference defaults")?;
    store.record(&mut preferences, &class).map_err(|e| e.to_string())?;
    store.record(&mut preferences, &class).map_err(|e| e.to_string())?;
    let mut saved = store.load(&seed);
    check(saved.opened == ["20261130-0800"], "one launch across restarts")?;
    saved.auto_join = false;
    store.save(&saved).map_err(|e| e.to_string())?;
    check(!store.load(&seed).auto_join && store.load(&seed).link_for("Filipino") == Some(sample), "atomic preferences update")?;
    // Fields this version doesn't know survive a save.
    let shared = folder.join("shared.json");
    fs::write(&shared, r#"{"AutoJoin":false,"InterfaceFont":"Inter","DesignRevision":4,"Links":null}"#).map_err(|e| e.to_string())?;
    let shared_store = Store::new(shared.clone(), false);
    let loaded = shared_store.load(&seed);
    shared_store.save(&loaded).map_err(|e| e.to_string())?;
    let text = fs::read_to_string(&shared).map_err(|e| e.to_string())?;
    check(!loaded.auto_join && text.contains("\"InterfaceFont\":\"Inter\"") && text.contains("\"DesignRevision\":4"), "unknown fields are kept")?;

    let blocked_path = folder.join("blocked.json");
    fs::create_dir_all(&blocked_path).map_err(|e| e.to_string())?;
    let blocked = Store::new(blocked_path, false);
    let mut blocked_prefs = Preferences::default();
    check(blocked.record(&mut blocked_prefs, &class).is_err(), "blocked launch history should fail")?;
    check(blocked_prefs.opened.is_empty(), "launch history rolls back after a save failure")?;

    let recovery_path = folder.join("recovery.json");
    let recovery_seed = folder.join("recovery-seed.json");
    fs::write(&recovery_seed, format!("{{\"Math\":\"{sample}\"}}")).map_err(|e| e.to_string())?;
    let recovery = Store::new(recovery_path.clone(), false);
    let mut first = recovery.load(&recovery_seed);
    first.auto_join = false;
    recovery.save(&first).map_err(|e| e.to_string())?;
    let mut second = recovery.load(&recovery_seed);
    second.auto_join = true;
    recovery.save(&second).map_err(|e| e.to_string())?;
    fs::write(&recovery_path, "{not json").map_err(|e| e.to_string())?;
    let recovered = recovery.load(&recovery_seed);
    check(!recovered.auto_join && recovered.link_for("Math") == Some(sample), "corrupt preferences recover from backup")?;
    check(recovery_path.exists(), "recovered preferences rewritten")?;
    let mut backup = recovery_path.as_os_str().to_owned();
    backup.push(".bak");
    fs::remove_file(&backup).map_err(|e| e.to_string())?;
    fs::write(&recovery_path, "{not json").map_err(|e| e.to_string())?;
    let fallback = recovery.load(&recovery_seed);
    check(fallback.auto_join && fallback.link_for("Math") == Some(sample), "corrupt preferences fall back to seed")?;
    let quarantined = fs::read_dir(folder).map_err(|e| e.to_string())?.filter_map(Result::ok)
        .any(|entry| entry.file_name().to_string_lossy().starts_with("recovery.json.corrupt-"));
    check(quarantined, "corrupt preferences quarantined")?;

    let calendar_folder = folder.join("calendar");
    fs::create_dir_all(&calendar_folder).map_err(|e| e.to_string())?;
    fs::write(calendar_folder.join("calendar.local.json"), r#"{"NoClassDates":["2026-12-25"],"EarlyDismissal":{"2026-12-18":"8:00"}}"#).map_err(|e| e.to_string())?;
    let calendar = Store::new(calendar_folder.join("preferences.json"), false).load(&seed);
    check(calendar.no_class_dates == ["2026-12-25"] && calendar.early_dismissal.get("2026-12-18").map(String::as_str) == Some("08:00"), "calendar overrides load")?;

    saved.catch_up_minutes = 500;
    saved.no_class_dates = vec!["2026-12-25".into(), "bad".into(), "2026-12-25".into()];
    saved.early_dismissal = [("2026-12-18".to_string(), "8:00".to_string()), ("bad".to_string(), "9:00".to_string())].into();
    store.save(&saved).map_err(|e| e.to_string())?;
    let normalized = store.load(&seed);
    check(
        normalized.catch_up_minutes == 15 && normalized.no_class_dates == ["2026-12-25"]
            && normalized.early_dismissal.get("2026-12-18").map(String::as_str) == Some("08:00") && normalized.early_dismissal.len() == 1,
        "preference normalization",
    )?;
    Ok(())
}
