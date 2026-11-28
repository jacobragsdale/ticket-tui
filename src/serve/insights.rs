//! The board's two summaries. `GET /api/insights` is the team's flow on one
//! panel: how long work takes from start to finish (the percentiles the age
//! bands use), how much finished each of the last six weeks, how much is in
//! progress now, and the exceptions behind them as lists — work older than the
//! 85th percentile, work carried two sprints or more, unowned and quiet work
//! in the sprint. It is the team's, never a person's: the plan ranks nobody.
//!
//! The weekly digest is the week in Markdown, to paste or mail: what finished,
//! what started, what was added to the sprint after it began, what is stuck
//! past the 85th percentile and what has been carried twice, and, with a time
//! system, the short days. `GET /api/digest` serves it and `ticket-tui digest`
//! prints it.

use std::collections::HashMap;
use std::fmt::Write as _;

use serde::Serialize;
use time::Date;

use super::board::{Loaded, calendar_of, category_of};
use crate::classification::SprintBucket;
use crate::model::StateCategory;
use crate::signals::{self, QUIET_DAYS, SignalSet};
use crate::timestamp::Timestamp;

/// Weeks of throughput the panel shows.
const WEEKS: i64 = 6;
/// Working days the cumulative flow covers.
const FLOW_DAYS: usize = 30;
/// The cycle-time histogram's last bucket, in working days: it holds this
/// many and more.
pub const CYCLE_CAP: u32 = 30;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Insights {
    /// Working days from start to finish: the 50th, 70th and 85th
    /// percentiles over the last half year's finished work, and how many that
    /// is; none with fewer than ten finished.
    pub cycle_p50: Option<u32>,
    pub cycle_p70: Option<u32>,
    pub cycle_p85: Option<u32>,
    pub finished_counted: usize,
    /// Work finished in each of the last six weeks, oldest first.
    pub throughput: Vec<Week>,
    /// Work in progress now.
    pub in_progress: usize,
    /// Open work started longer ago than the 85th percentile.
    pub past_p85: Vec<i64>,
    /// Open work in the current sprint carried two sprints or more.
    pub carried_twice: Vec<i64>,
    /// Open work in the current sprint nobody holds.
    pub unowned: Vec<i64>,
    /// Open, started work with nothing done to it for the quiet days.
    pub quiet: Vec<i64>,
    /// The last thirty working days, oldest first: the team's work items by
    /// state category at the end of each, for a cumulative-flow diagram.
    pub flow: Vec<FlowDay>,
    /// Cycle time in working days over the finished work the percentiles are
    /// taken over: one bucket a day from 0 to [`CYCLE_CAP`], the last holding
    /// that many and more.
    pub cycle: Vec<CycleBucket>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Week {
    /// The Monday it starts on, `YYYY-MM-DD`.
    pub start: String,
    pub finished: usize,
    /// Work that first went in progress that week, by the revisions feed.
    pub started: usize,
    /// Work created that week.
    pub created: usize,
    /// The ids behind the three counts.
    pub finished_ids: Vec<i64>,
    pub started_ids: Vec<i64>,
    pub created_ids: Vec<i64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct FlowDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// Proposed, or a state no category names.
    pub todo: usize,
    /// In progress or resolved (in review).
    pub doing: usize,
    /// Completed, and finished on or after the window's first day, so the
    /// band grows from what finished that day.
    pub done: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct CycleBucket {
    /// Working days from start to finish; the last bucket is this many or
    /// more.
    pub days: u32,
    pub count: usize,
    pub ids: Vec<i64>,
}

fn monday_of(day: Date) -> Date {
    day - time::Duration::days(i64::from(day.weekday().number_days_from_monday()))
}

fn is_open(data: &Loaded, ticket: &crate::model::Ticket) -> bool {
    !matches!(
        category_of(&data.states, &ticket.work_item_type, &ticket.state),
        StateCategory::Completed | StateCategory::Removed
    )
}

/// The panel, as of `now`.
#[must_use]
pub fn insights(data: &Loaded, signals: &SignalSet, now: Timestamp) -> Insights {
    let today = now.local_date();
    let calendar = calendar_of(data);
    let this_monday = monday_of(today);
    let mut weeks: Vec<Week> = (0..WEEKS)
        .rev()
        .map(|back| Week {
            start: (this_monday - time::Duration::weeks(back)).to_string(),
            finished: 0,
            started: 0,
            created: 0,
            finished_ids: Vec::new(),
            started_ids: Vec::new(),
            created_ids: Vec::new(),
        })
        .collect();
    // The panel gives the real percentiles or none; past p85 uses the fixed
    // threshold the bands use with thin history.
    let p85 = signals.percentile(85);
    let [cycle_p50, cycle_p70, cycle_p85] = signals
        .percentiles
        .map_or([None; 3], |found| found.map(Some));
    let mut out = Insights {
        cycle_p50,
        cycle_p70,
        cycle_p85,
        finished_counted: signals.history,
        throughput: Vec::new(),
        in_progress: 0,
        past_p85: Vec::new(),
        carried_twice: Vec::new(),
        unowned: Vec::new(),
        quiet: Vec::new(),
        flow: flow(data, today),
        cycle: cycle(signals),
    };
    let started_on = first_started(data);
    for ticket in &data.tickets {
        if signals::is_portfolio(&ticket.work_item_type) {
            continue;
        }
        let id = ticket.key.id;
        let Some(signal) = signals.of(id) else {
            continue;
        };
        // Finished is Completed: work removed in the week is not throughput, and the cycle
        // histogram beside it counts Completed alone.
        let completed = category_of(&data.states, &ticket.work_item_type, &ticket.state)
            == StateCategory::Completed;
        if let Some(finished) = signal.finished_at.filter(|_| completed) {
            let week = monday_of(finished.local_date()).to_string();
            if let Some(slot) = weeks.iter_mut().find(|slot| slot.start == week) {
                slot.finished += 1;
                slot.finished_ids.push(id);
            }
        }
        if let Some(started) = started_on.get(&id) {
            let week = monday_of(*started).to_string();
            if let Some(slot) = weeks.iter_mut().find(|slot| slot.start == week) {
                slot.started += 1;
                slot.started_ids.push(id);
            }
        }
        let week = monday_of(ticket.created_at.local_date()).to_string();
        if let Some(slot) = weeks.iter_mut().find(|slot| slot.start == week) {
            slot.created += 1;
            slot.created_ids.push(id);
        }
        if !is_open(data, ticket) {
            continue;
        }
        let started = category_of(&data.states, &ticket.work_item_type, &ticket.state)
            != StateCategory::Proposed;
        if started && signal.age.is_some() {
            out.in_progress += 1;
        }
        if signal.age.zip(p85).is_some_and(|(age, p85)| age > p85) {
            out.past_p85.push(id);
        }
        if started && signal.quiet.is_some_and(|days| days >= QUIET_DAYS) {
            out.quiet.push(id);
        }
        if calendar.bucket(&ticket.iteration_path, today) == Some(SprintBucket::Current) {
            if signal.carried >= 2 {
                out.carried_twice.push(id);
            }
            if ticket.assigned_to.is_none() {
                out.unowned.push(id);
            }
        }
    }
    for week in &mut weeks {
        week.finished_ids.sort_unstable();
        week.started_ids.sort_unstable();
        week.created_ids.sort_unstable();
    }
    out.throughput = weeks;
    out
}

/// The team's work by state category at the end of each of the last
/// [`FLOW_DAYS`] working days, read from the revisions feed.
fn flow(data: &Loaded, today: Date) -> Vec<FlowDay> {
    let days = super::timeline::last_working_days(today, FLOW_DAYS);
    let Some(first) = days.first().copied() else {
        return Vec::new();
    };
    let mut out: Vec<FlowDay> = days
        .iter()
        .map(|day| FlowDay {
            date: day.to_string(),
            todo: 0,
            doing: 0,
            done: 0,
        })
        .collect();
    for timeline in super::timeline::timelines(data, today).values() {
        for (slot, day) in out.iter_mut().zip(&days) {
            let Some(stand) = timeline.at(*day) else {
                continue;
            };
            match stand.category {
                StateCategory::Proposed | StateCategory::Unknown => slot.todo += 1,
                StateCategory::InProgress | StateCategory::Resolved => slot.doing += 1,
                StateCategory::Completed if stand.since >= first => slot.done += 1,
                StateCategory::Completed | StateCategory::Removed => {}
            }
        }
    }
    out
}

/// The cycle-time histogram over what the percentiles are taken over.
fn cycle(signals: &SignalSet) -> Vec<CycleBucket> {
    let mut out: Vec<CycleBucket> = (0..=CYCLE_CAP)
        .map(|days| CycleBucket {
            days,
            count: 0,
            ids: Vec::new(),
        })
        .collect();
    for (id, days) in &signals.cycle_times {
        let slot = &mut out[usize::try_from((*days).min(CYCLE_CAP)).unwrap_or_default()];
        slot.count += 1;
        slot.ids.push(*id);
    }
    out
}

/// One person's day short of what it required, for the digest.
#[derive(Clone, Debug)]
pub struct ShortDay {
    pub person: String,
    pub date: String,
    pub logged: f64,
    pub required: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Digest {
    pub since: String,
    pub until: String,
    pub markdown: String,
}

/// The week from Monday to Friday holding `day`.
#[must_use]
pub fn week_of(day: Date) -> (Date, Date) {
    let monday = monday_of(day);
    (monday, monday + time::Duration::days(4))
}

fn line(data: &Loaded, id: i64) -> String {
    data.tickets
        .iter()
        .find(|ticket| ticket.key.id == id)
        .map_or_else(
            || format!("- {id}"),
            |ticket| match &ticket.assigned_to {
                Some(who) => format!("- {id} {} ({who})", ticket.title),
                None => format!("- {id} {} (unassigned)", ticket.title),
            },
        )
}

fn section(out: &mut String, data: &Loaded, title: &str, ids: &[i64]) {
    let _ = writeln!(out, "\n## {title} ({})\n", ids.len());
    if ids.is_empty() {
        out.push_str("None.\n");
    }
    for id in ids {
        out.push_str(&line(data, *id));
        out.push('\n');
    }
}

/// The work items whose state first moved into progress between `since` and
/// `until`, from the revisions feed.
fn started_between(data: &Loaded, since: Date, until: Date) -> Vec<i64> {
    let mut ids: Vec<i64> = first_started(data)
        .into_iter()
        .filter(|(_, day)| *day >= since && *day <= until)
        .map(|(id, _)| id)
        .collect();
    ids.sort_unstable();
    ids
}

/// The day each work item's state first moved into progress, from the
/// revisions feed (Epics, Features and Initiatives aside).
fn first_started(data: &Loaded) -> HashMap<i64, Date> {
    let types: HashMap<i64, &crate::model::Ticket> = data
        .tickets
        .iter()
        .map(|ticket| (ticket.key.id, ticket))
        .collect();
    let mut first: HashMap<i64, Date> = HashMap::new();
    let mut revisions: Vec<&crate::model::Revision> = data.revisions.iter().collect();
    revisions.sort_by_key(|revision| (revision.work_item, revision.revision));
    for revision in revisions {
        let Some(ticket) = types.get(&revision.work_item) else {
            continue;
        };
        if signals::is_portfolio(&ticket.work_item_type) || first.contains_key(&revision.work_item)
        {
            continue;
        }
        let state = revision.state.as_deref().unwrap_or_default();
        // Started as the signals read it, Resolved included, so an item that went straight
        // to Resolved is in a week's Started as it is in the cycle histogram.
        if signals::started(category_of(&data.states, &ticket.work_item_type, state)) {
            first.insert(revision.work_item, revision.changed_at.local_date());
        }
    }
    first
}

/// The work items moved into the current sprint between `since` and `until`,
/// after its first day, and in it still: a revision whose sprint differs from
/// the one before it.
fn moved_in(
    data: &Loaded,
    since: Date,
    until: Date,
    sprint_start: Option<Date>,
    calendar: &crate::classification::SprintCalendar,
    today: Date,
) -> Vec<i64> {
    let Some(start) = sprint_start else {
        return Vec::new();
    };
    let current = |path: &str| calendar.bucket(path, today) == Some(SprintBucket::Current);
    let mut by_item: HashMap<i64, Vec<&crate::model::Revision>> = HashMap::new();
    for revision in &data.revisions {
        by_item
            .entry(revision.work_item)
            .or_default()
            .push(revision);
    }
    let mut ids: Vec<i64> = by_item
        .into_iter()
        .filter(|(id, revisions)| {
            let still = data
                .tickets
                .iter()
                .any(|ticket| ticket.key.id == *id && current(&ticket.iteration_path));
            let mut revisions = revisions.clone();
            revisions.sort_by_key(|revision| revision.revision);
            still
                && revisions.windows(2).any(|pair| {
                    let day = pair[1].changed_at.local_date();
                    pair[0].iteration != pair[1].iteration
                        && pair[1].iteration.as_deref().is_some_and(current)
                        && day > start
                        && (since..=until).contains(&day)
                })
        })
        .map(|(id, _)| id)
        .collect();
    ids.sort_unstable();
    ids
}

/// The digest of the week holding `day`.
#[must_use]
pub fn digest(data: &Loaded, signals: &SignalSet, day: Date, short_days: &[ShortDay]) -> Digest {
    let (since, until) = week_of(day);
    let today = Timestamp::now().local_date();
    let calendar = calendar_of(data);
    let mut finished: Vec<i64> = data
        .tickets
        .iter()
        .filter(|ticket| !signals::is_portfolio(&ticket.work_item_type))
        .filter(|ticket| {
            signals
                .of(ticket.key.id)
                .and_then(|signal| signal.finished_at)
                .is_some_and(|at| (since..=until).contains(&at.local_date()))
        })
        .map(|ticket| ticket.key.id)
        .collect();
    finished.sort_unstable();
    let started = started_between(data, since, until);
    let panel = insights(data, signals, Timestamp::now());
    let sprint_start = calendar
        .current()
        .first()
        .and_then(|path| {
            data.nodes
                .iter()
                .find(|node| node.path.eq_ignore_ascii_case(path))
        })
        .and_then(|node| node.start_date)
        .map(Timestamp::local_date);
    let added = moved_in(data, since, until, sprint_start, &calendar, today);

    let mut out = format!("# The week of {since} to {until}\n");
    section(&mut out, data, "Finished", &finished);
    section(&mut out, data, "Started", &started);
    section(&mut out, data, "Added to the sprint after it began", &added);
    section(
        &mut out,
        data,
        "Open past the 85th percentile of cycle time",
        &panel.past_p85,
    );
    section(
        &mut out,
        data,
        "Carried two sprints or more",
        &panel.carried_twice,
    );
    if !short_days.is_empty() {
        let _ = writeln!(out, "\n## Short days of hours ({})\n", short_days.len());
        for day in short_days {
            let _ = writeln!(
                out,
                "- {}: {} ({} of {})",
                day.person,
                day.date,
                crate::timelog::format_hours(day.logged),
                crate::timelog::format_hours(day.required)
            );
        }
    }
    Digest {
        since: since.to_string(),
        until: until.to_string(),
        markdown: out,
    }
}
