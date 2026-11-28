//! Each work item's past, read from the revisions feed: which sprint it was
//! in and which state category it stood in at the end of any day. The sprint's
//! burn-up and the team's flow are counts over these; a work item with no
//! revisions on file stands where its planning dates put it, from the day it
//! was created. Every timeline ends on today with the work item as it is now,
//! so a figure for today agrees with what the rows say even when the feed is
//! behind an edit.

use std::collections::HashMap;

use time::{Date, Weekday};

use super::board::{Loaded, category_of};
use crate::model::{Revision, StateCategory, Ticket};
use crate::timestamp::Timestamp;

/// Where a work item stood from one day on.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Point {
    day: Date,
    iteration: String,
    category: StateCategory,
}

/// Where a work item stood at the end of one day, and since when it had been
/// in that category.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stand<'a> {
    pub iteration: &'a str,
    pub category: StateCategory,
    pub since: Date,
}

#[derive(Clone, Debug, Default)]
pub struct Timeline {
    points: Vec<Point>,
}

impl Timeline {
    /// Where it stood at the end of `day`; none before it was on file.
    #[must_use]
    pub fn at(&self, day: Date) -> Option<Stand<'_>> {
        let index = self.points.iter().rposition(|point| point.day <= day)?;
        let point = &self.points[index];
        let mut since = point.day;
        for earlier in self.points[..index].iter().rev() {
            if earlier.category != point.category {
                break;
            }
            since = earlier.day;
        }
        Some(Stand {
            iteration: &point.iteration,
            category: point.category,
            since,
        })
    }
}

fn parse(raw: Option<&String>) -> Option<Date> {
    raw.and_then(|raw| Timestamp::parse(raw).ok())
        .map(Timestamp::local_date)
}

/// One work item's timeline, from its revisions in order (or none), ending
/// on `today` as it is now.
fn timeline_of(data: &Loaded, ticket: &Ticket, revisions: &[&Revision], today: Date) -> Timeline {
    let category = |state: &str| category_of(&data.states, &ticket.work_item_type, state);
    let now = category(&ticket.state);
    let mut points = Vec::new();
    if revisions.is_empty() {
        let created = ticket.created_at.local_date();
        let path = ticket.iteration_path.clone();
        let point = |day: Date, category: StateCategory| Point {
            day,
            iteration: path.clone(),
            category,
        };
        points.push(point(created, StateCategory::Proposed));
        let planning = &ticket.planning;
        if now != StateCategory::Proposed {
            if let Some(day) = parse(planning.activated_at.as_ref()) {
                points.push(point(day.max(created), StateCategory::InProgress));
            }
            let moved = parse(planning.closed_at.as_ref())
                .or_else(|| parse(planning.state_changed_at.as_ref()))
                .unwrap_or_else(|| ticket.changed_at.local_date());
            points.push(point(moved.max(created), now));
        }
    } else {
        // A revision that names no sprint or state keeps the one before it.
        let mut iteration = ticket.iteration_path.clone();
        let mut state: Option<&str> = None;
        for revision in revisions {
            if let Some(path) = &revision.iteration {
                iteration.clone_from(path);
            }
            state = revision.state.as_deref().or(state);
            points.push(Point {
                day: revision.changed_at.local_date(),
                iteration: iteration.clone(),
                category: category(state.unwrap_or(&ticket.state)),
            });
        }
    }
    points.push(Point {
        day: today,
        iteration: ticket.iteration_path.clone(),
        category: now,
    });
    Timeline { points }
}

/// The timeline of every work item that is worked (no Epic, Feature or
/// Initiative), by id, ending on `today`.
#[must_use]
pub fn timelines(data: &Loaded, today: Date) -> HashMap<i64, Timeline> {
    let mut by_item: HashMap<i64, Vec<&Revision>> = HashMap::new();
    for revision in &data.revisions {
        by_item
            .entry(revision.work_item)
            .or_default()
            .push(revision);
    }
    data.tickets
        .iter()
        .filter(|ticket| !crate::signals::is_portfolio(&ticket.work_item_type))
        .map(|ticket| {
            let mut revisions = by_item.remove(&ticket.key.id).unwrap_or_default();
            revisions.sort_by_key(|revision| revision.revision);
            (ticket.key.id, timeline_of(data, ticket, &revisions, today))
        })
        .collect()
}

/// Whether `day` is Monday to Friday.
#[must_use]
pub fn is_working_day(day: Date) -> bool {
    !matches!(day.weekday(), Weekday::Saturday | Weekday::Sunday)
}

/// The working days from `from` to `to`, both included, in order.
#[must_use]
pub fn working_days_from(from: Date, to: Date) -> Vec<Date> {
    let mut out = Vec::new();
    let mut day = from;
    while day <= to {
        if is_working_day(day) {
            out.push(day);
        }
        let Some(next) = day.next_day() else { break };
        day = next;
    }
    out
}

/// The last `count` working days up to `to`, `to` included when it is one,
/// in order.
#[must_use]
pub fn last_working_days(to: Date, count: usize) -> Vec<Date> {
    let mut out = Vec::with_capacity(count);
    let mut day = to;
    while out.len() < count {
        if is_working_day(day) {
            out.push(day);
        }
        let Some(previous) = day.previous_day() else {
            break;
        };
        day = previous;
    }
    out.reverse();
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::timestamp::ts;

    fn day(raw: &str) -> Date {
        ts(&format!("{raw}T12:00:00Z")).local_date()
    }

    fn revision(rev: i64, at: &str, state: &str, iteration: Option<&str>) -> Revision {
        Revision {
            work_item: 1,
            revision: rev,
            changed_at: ts(&format!("{at}T12:00:00Z")),
            changed_by: Some("Avery".into()),
            state: Some(state.into()),
            assigned_to: None,
            iteration: iteration.map(str::to_owned),
            comment_count: None,
        }
    }

    #[test]
    fn a_timeline_says_where_an_item_stood_and_since_when() {
        let ticket = Ticket {
            state: "Done".into(),
            iteration_path: "P\\Sprint 2".into(),
            ..Ticket::fixture(1, "Loader")
        };
        let revisions = [
            revision(1, "2026-11-02", "New", Some("P")),
            revision(2, "2026-11-09", "New", Some("P\\Sprint 2")),
            revision(3, "2026-11-10", "Active", None),
            revision(4, "2026-11-11", "Active", None),
            revision(5, "2026-11-13", "Done", None),
        ];
        let refs: Vec<&Revision> = revisions.iter().collect();
        let data = Loaded::default();
        let line = timeline_of(&data, &ticket, &refs, day("2026-11-24"));
        assert_eq!(line.at(day("2026-11-01")), None, "not yet on file");
        let monday = line.at(day("2026-11-09")).unwrap();
        assert_eq!(monday.iteration, "P\\Sprint 2");
        assert_eq!(monday.category, StateCategory::Proposed);
        assert_eq!(monday.since, day("2026-11-02"));
        let thursday = line.at(day("2026-11-12")).unwrap();
        assert_eq!(thursday.category, StateCategory::InProgress);
        assert_eq!(thursday.since, day("2026-11-10"));
        assert_eq!(line.at(day("2026-11-30")).unwrap().since, day("2026-11-13"));
    }

    #[test]
    fn working_days_skip_the_weekend() {
        let days = working_days_from(day("2026-11-20"), day("2026-11-24"));
        assert_eq!(
            days,
            vec![day("2026-11-20"), day("2026-11-23"), day("2026-11-24")]
        );
        let last = last_working_days(day("2026-11-29"), 3);
        assert_eq!(
            last,
            vec![day("2026-11-25"), day("2026-11-26"), day("2026-11-27")]
        );
    }
}
