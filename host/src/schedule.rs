//! The Grade 9 Orosa timetable, on the Qatar clock (UTC+3, no daylight saving).

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, Utc};
use std::collections::BTreeMap;

pub const DEFAULT_CATCH_UP_MINUTES: i64 = 15;

const STARTS: [i64; 7] = [420, 480, 550, 610, 670, 760, 820];
const WEEK: [[Option<&str>; 7]; 5] = [
    [Some("Homeroom"), Some("Filipino"), Some("Values Education"), Some("Math"), Some("TLE"), Some("AP"), Some("Science")],
    [Some("English"), Some("MAPEH"), Some("Filipino"), Some("Science"), Some("TLE"), Some("AP"), Some("Math")],
    [None, Some("Math"), Some("Science"), Some("ICT"), Some("English"), Some("MAPEH"), Some("Filipino")],
    [Some("ICT"), Some("Values Education"), None, Some("TLE"), Some("Science"), Some("English"), Some("MAPEH")],
    [Some("ICT"), Some("Filipino"), Some("AP"), Some("Values Education"), Some("MAPEH"), Some("English"), Some("Math")],
];

/// Every subject once, ordinal order.
pub const SUBJECTS: [&str; 10] = [
    "AP", "English", "Filipino", "Homeroom", "ICT", "MAPEH", "Math", "Science", "TLE", "Values Education",
];

pub fn is_subject(name: &str) -> bool {
    SUBJECTS.contains(&name)
}

#[derive(Clone, Debug, PartialEq)]
pub struct Period {
    pub subject: Option<String>,
    pub start: NaiveDateTime,
    pub end: NaiveDateTime,
}

impl Period {
    pub fn new(subject: Option<&str>, start: NaiveDateTime, end: NaiveDateTime) -> Self {
        Period { subject: subject.map(str::to_string), start, end }
    }
    pub fn vacant(&self) -> bool {
        self.subject.is_none()
    }
    pub fn key(&self) -> String {
        self.start.format("%Y%m%d-%H%M").to_string()
    }
    pub fn label(&self) -> &str {
        self.subject.as_deref().unwrap_or("Practice")
    }
}

pub fn qatar_now() -> NaiveDateTime {
    (Utc::now() + Duration::hours(3)).naive_utc()
}

pub fn qatar_time(utc: chrono::DateTime<Utc>) -> NaiveDateTime {
    (utc + Duration::hours(3)).naive_utc()
}

pub fn on(date: NaiveDate) -> Vec<Period> {
    let day = date.weekday().num_days_from_monday() as usize;
    if day >= WEEK.len() {
        return Vec::new();
    }
    let midnight = date.and_hms_opt(0, 0, 0).unwrap();
    STARTS
        .iter()
        .zip(WEEK[day].iter())
        .map(|(minutes, subject)| {
            let start = midnight + Duration::minutes(*minutes);
            Period::new(*subject, start, start + Duration::hours(1))
        })
        .collect()
}

pub fn next(now: NaiveDateTime) -> Option<Period> {
    (0..8)
        .flat_map(|offset| on(now.date() + Duration::days(offset)))
        .find(|period| !period.vacant() && period.start > now)
}

fn date_key(date: NaiveDate) -> String {
    date.format("%Y-%m-%d").to_string()
}

pub fn is_skipped(date: NaiveDate, no_class: &[String]) -> bool {
    no_class.contains(&date_key(date))
}

pub fn parse_time(value: &str) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(value.trim(), "%H:%M").ok()
}

pub fn cutoff(date: NaiveDate, early: &BTreeMap<String, String>) -> Option<NaiveDateTime> {
    let value = early.get(&date_key(date))?;
    parse_time(value).map(|time| date.and_time(time))
}

pub fn due(
    now: NaiveDateTime,
    catch_up_minutes: i64,
    no_class: &[String],
    early: &BTreeMap<String, String>,
) -> Option<Period> {
    let catch_up = Duration::minutes(catch_up_minutes.clamp(1, 60));
    let cut = cutoff(now.date(), early);
    on(now.date()).into_iter().find(|period| {
        !period.vacant()
            && !is_skipped(period.start.date(), no_class)
            && cut.map_or(true, |c| period.start < c)
            && now >= period.start
            && now < period.start + catch_up
            && cut.map_or(true, |c| now < c)
    })
}

pub fn due_default(now: NaiveDateTime) -> Option<Period> {
    due(now, DEFAULT_CATCH_UP_MINUTES, &[], &BTreeMap::new())
}
