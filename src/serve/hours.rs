//! `GET` and `POST /api/hours`: hours by person and day, over the time
//! interface ([`crate::timelog`]). Each day says what it requires, what is
//! logged, and what the mirror proposes for the rest: the work items the person
//! had in progress that day (an Epic, Feature or Initiative never: time goes on
//! its children) and the pull requests they opened, weighted in that
//! order, split and rounded to the configured block so the day sums to exactly
//! what it requires. Nothing is logged without a click: `accept` turns a
//! proposal into entries, one day or several.
//!
//! When the time system cannot list another person's entries
//! (`[timelog] others_visible = false`), the team's days are proposals only,
//! and the page shows them in grey, never red.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use time::Date;

use super::Shared;
use super::board::{Loaded, category_of};
use crate::timelog::{Evidence, TimeEntry, propose};
use crate::timestamp::Timestamp;

/// Weight of a work item the person had in progress that day.
const IN_PROGRESS: f64 = 1.0;
/// Weight added for a pull request the person opened on it that day.
const PULL_REQUEST: f64 = 2.0;
/// The most days one request answers for.
const MAX_DAYS: i64 = 31;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hours {
    pub configured: bool,
    pub others_visible: bool,
    pub day_hours: f64,
    pub block_hours: f64,
    pub time_off_task: Option<i64>,
    pub me: Option<String>,
    /// Today, on this machine's calendar.
    pub today: String,
    pub dates: Vec<String>,
    pub people: Vec<PersonHours>,
    /// Why the time system could not be read, when it could not.
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct PersonHours {
    pub person: String,
    pub days: Vec<DayHours>,
}

#[derive(Clone, Debug, Serialize)]
pub struct DayHours {
    pub date: String,
    pub required: f64,
    pub logged: f64,
    /// Whether these are the time system's figures, or a proposal standing in
    /// for figures it cannot give.
    pub known: bool,
    pub off: bool,
    pub entries: Vec<EntryJson>,
    pub proposed: Vec<Proposed>,
}

#[derive(Clone, Debug, Serialize)]
pub struct EntryJson {
    pub id: String,
    pub task: i64,
    pub hours: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Proposed {
    pub task: i64,
    pub hours: f64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum HoursAction {
    /// Log hours on one work item on one day, replacing what that item has
    /// that day; zero removes it.
    Log { date: String, task: i64, hours: f64 },
    /// Turn the proposals for these days into entries.
    Accept { dates: Vec<String> },
    /// Log yesterday's entries again today.
    CopyYesterday { date: String },
}

fn parse_date(raw: &str) -> Option<Date> {
    Date::parse(
        raw,
        time::macros::format_description!("[year]-[month]-[day]"),
    )
    .ok()
}

/// Every day from `since` to `until`, Monday to Friday.
fn working_dates(since: Date, until: Date) -> Vec<Date> {
    let mut days = Vec::new();
    let mut day = since;
    while day <= until && days.len() < usize::try_from(MAX_DAYS).unwrap_or(31) {
        if !matches!(
            day.weekday(),
            time::Weekday::Saturday | time::Weekday::Sunday
        ) {
            days.push(day);
        }
        let Some(next) = day.next_day() else { break };
        day = next;
    }
    days
}

/// Who had what in progress over which days, from the revisions: for each
/// work item, the spans it was in progress and whose it was.
fn spans(data: &Loaded) -> HashMap<String, Vec<(i64, Date, Date)>> {
    let mut by_item: HashMap<i64, Vec<&crate::model::Revision>> = HashMap::new();
    for revision in &data.revisions {
        by_item
            .entry(revision.work_item)
            .or_default()
            .push(revision);
    }
    let types: HashMap<i64, &crate::model::Ticket> = data
        .tickets
        .iter()
        .map(|ticket| (ticket.key.id, ticket))
        .collect();
    let today = Timestamp::now().local_date();
    let mut out: HashMap<String, Vec<(i64, Date, Date)>> = HashMap::new();
    for (item, mut revisions) in by_item {
        // An Epic or a Feature is in progress while its children are worked;
        // time goes on the children.
        let Some(ticket) = types
            .get(&item)
            .filter(|ticket| !crate::signals::is_portfolio(&ticket.work_item_type))
        else {
            continue;
        };
        revisions.sort_by_key(|revision| revision.revision);
        let mut open: Option<(String, Date)> = None;
        for revision in revisions {
            let state = revision.state.as_deref().unwrap_or(&ticket.state);
            let working = matches!(
                category_of(&data.states, &ticket.work_item_type, state),
                crate::model::StateCategory::InProgress | crate::model::StateCategory::Resolved
            );
            let holder = revision.assigned_to.clone().filter(|_| working);
            let day = revision.changed_at.local_date();
            if open.as_ref().map(|(who, _)| who) != holder.as_ref() {
                if let Some((who, from)) = open.take() {
                    out.entry(who.to_lowercase())
                        .or_default()
                        .push((item, from, day));
                }
                open = holder.map(|who| (who, day));
            }
        }
        if let Some((who, from)) = open {
            out.entry(who.to_lowercase())
                .or_default()
                .push((item, from, today));
        }
    }
    out
}

/// What ties a person to work on one day.
fn evidence(
    data: &Loaded,
    spans: &HashMap<String, Vec<(i64, Date, Date)>>,
    person: &str,
    day: Date,
) -> Vec<Evidence> {
    let mut weights: HashMap<i64, f64> = HashMap::new();
    for (item, from, to) in spans.get(&person.to_lowercase()).into_iter().flatten() {
        if *from <= day && day <= *to {
            *weights.entry(*item).or_default() += IN_PROGRESS;
        }
    }
    for request in &data.pull_requests {
        let opened_that_day = request.created_at.is_some_and(|at| {
            at.local_date() == day && request.created_by.display_name.eq_ignore_ascii_case(person)
        });
        if opened_that_day {
            for item in &request.work_items {
                *weights.entry(*item).or_default() += PULL_REQUEST;
            }
        }
    }
    let mut out: Vec<Evidence> = weights
        .into_iter()
        .map(|(task, weight)| Evidence { task, weight })
        .collect();
    out.sort_by_key(|item| item.task);
    out
}

/// Hours for the people named, over the days from `since` to `until`.
#[must_use]
pub fn hours(shared: &Shared, people: &[String], since: Date, until: Date) -> Hours {
    let board = shared.board.read().expect("board");
    let data = &board.data;
    let config = &shared.timelog_config;
    let me = data.me.clone();
    let spans = spans(data);
    let dates = working_dates(since, until);
    let mut error = None;
    let people = people
        .iter()
        .map(|person| {
            let mine = me
                .as_deref()
                .is_some_and(|me| me.eq_ignore_ascii_case(person));
            let readable =
                shared.timelog.configured() && (mine || config.others_visible.unwrap_or(true));
            let entries = if readable {
                shared
                    .timelog
                    .entries(person, since, until)
                    .unwrap_or_else(|failure| {
                        error = Some(format!("{failure:#}"));
                        Vec::new()
                    })
            } else {
                Vec::new()
            };
            PersonHours {
                person: person.clone(),
                days: dates
                    .iter()
                    .map(|day| day_of(data, &spans, person, *day, &entries, readable, shared))
                    .collect(),
            }
        })
        .collect();
    Hours {
        configured: shared.timelog.configured(),
        others_visible: config.others_visible.unwrap_or(true),
        day_hours: config.day_hours(),
        block_hours: config.block_hours(),
        time_off_task: config.time_off_task,
        me,
        today: Timestamp::now().local_date().to_string(),
        dates: dates.iter().map(ToString::to_string).collect(),
        people,
        error,
    }
}

fn day_of(
    data: &Loaded,
    spans: &HashMap<String, Vec<(i64, Date, Date)>>,
    person: &str,
    day: Date,
    entries: &[TimeEntry],
    known: bool,
    shared: &Shared,
) -> DayHours {
    let config = &shared.timelog_config;
    let date = day.to_string();
    let todays: Vec<&TimeEntry> = entries.iter().filter(|entry| entry.date == date).collect();
    // `+ 0.0` turns the empty sum, -0.0, into 0.
    let logged: f64 = todays.iter().map(|entry| entry.hours).sum::<f64>() + 0.0;
    let off = config
        .time_off_task
        .is_some_and(|task| todays.iter().any(|entry| entry.task == task));
    let required = if off {
        logged
    } else {
        shared.timelog.required(person, day, config)
    };
    // Only today and the days before it are proposed: hours are for time spent.
    let proposed = if day <= Timestamp::now().local_date() {
        propose(
            &evidence(data, spans, person, day),
            required,
            logged,
            config.block_hours(),
        )
    } else {
        Vec::new()
    };
    DayHours {
        date,
        required,
        logged,
        known,
        off,
        entries: todays
            .iter()
            .map(|entry| EntryJson {
                id: entry.id.clone(),
                task: entry.task,
                hours: entry.hours,
            })
            .collect(),
        proposed: proposed
            .into_iter()
            .map(|(task, hours)| Proposed { task, hours })
            .collect(),
    }
}

/// The days a request asks about: `from` to `to`, this week's Monday to Friday
/// for `range=week`, and two working weeks back from today when it names none.
#[must_use]
pub fn range(from: Option<&str>, to: Option<&str>, span: Option<&str>) -> (Date, Date) {
    let today = Timestamp::now().local_date();
    if span == Some("week") {
        let monday =
            today - time::Duration::days(i64::from(today.weekday().number_days_from_monday()));
        return (monday, monday + time::Duration::days(4));
    }
    let until = to.and_then(parse_date).unwrap_or(today);
    let since = from
        .and_then(parse_date)
        .unwrap_or_else(|| until - time::Duration::days(13));
    let since = since.max(until - time::Duration::days(MAX_DAYS - 1));
    (since, until)
}

/// Logs, accepts or copies hours, for me only: nobody logs another's time.
pub fn act(shared: &Shared, action: &HoursAction) -> anyhow::Result<()> {
    let me = shared
        .board
        .read()
        .expect("board")
        .data
        .me
        .clone()
        .ok_or_else(|| anyhow::anyhow!("nobody is signed in to log hours as"))?;
    match action {
        HoursAction::Log { date, task, hours } => log(shared, &me, date, *task, *hours),
        HoursAction::Accept { dates } => {
            for date in dates {
                let day =
                    parse_date(date).ok_or_else(|| anyhow::anyhow!("{date:?} is not a day"))?;
                let answer = hours(shared, std::slice::from_ref(&me), day, day);
                let proposed = answer
                    .people
                    .first()
                    .and_then(|person| person.days.first())
                    .map(|day| day.proposed.clone())
                    .unwrap_or_default();
                for item in proposed {
                    shared.timelog.create(&TimeEntry {
                        id: String::new(),
                        person: me.clone(),
                        task: item.task,
                        date: date.clone(),
                        hours: item.hours,
                    })?;
                }
            }
            Ok(())
        }
        HoursAction::CopyYesterday { date } => {
            let day = parse_date(date).ok_or_else(|| anyhow::anyhow!("{date:?} is not a day"))?;
            let mut before = day
                .previous_day()
                .ok_or_else(|| anyhow::anyhow!("no day before {date}"))?;
            while matches!(
                before.weekday(),
                time::Weekday::Saturday | time::Weekday::Sunday
            ) {
                before = before
                    .previous_day()
                    .ok_or_else(|| anyhow::anyhow!("no day before {date}"))?;
            }
            for entry in shared.timelog.entries(&me, before, before)? {
                log(shared, &me, date, entry.task, entry.hours)?;
            }
            Ok(())
        }
    }
}

fn log(shared: &Shared, me: &str, date: &str, task: i64, hours: f64) -> anyhow::Result<()> {
    let day = parse_date(date).ok_or_else(|| anyhow::anyhow!("{date:?} is not a day"))?;
    let existing = shared
        .timelog
        .entries(me, day, day)?
        .into_iter()
        .find(|entry| entry.task == task);
    match existing {
        Some(entry) if hours <= 0.0 => shared.timelog.delete(me, &entry.id),
        Some(entry) => shared.timelog.update(&TimeEntry { hours, ..entry }),
        None if hours > 0.0 => shared
            .timelog
            .create(&TimeEntry {
                id: String::new(),
                person: me.to_owned(),
                task,
                date: date.to_owned(),
                hours,
            })
            .map(drop),
        None => Ok(()),
    }
}
