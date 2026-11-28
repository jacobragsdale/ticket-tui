//! `GET /api/sprint`: one sprint on one page. Its scope — what was planned at
//! the start, added after it, carried in from earlier sprints (and carried two
//! or more times), and taken out since — read from the revisions feed; its
//! work by state; each person's share against the capacity the team's
//! settings hold for the days left; and two lists, the sprint's work with no
//! activity and the open leftovers of earlier sprints. Every figure is a list
//! of ids, so the page's numbers are counts of lists it can show.

use std::collections::{BTreeMap, HashMap};

use serde::Serialize;
use time::Date;

use super::Shared;
use super::board::{Loaded, calendar_of, category_of, iterations_of};
use crate::classification::SprintBucket;
use crate::model::{SprintCapacity, StateCategory, Ticket};
use crate::signals::{self, QUIET_DAYS, SignalSet};
use crate::timestamp::Timestamp;

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SprintJson {
    pub path: String,
    pub name: String,
    pub start: Option<String>,
    pub finish: Option<String>,
    pub bucket: Option<&'static str>,
    pub previous: Option<String>,
    pub next: Option<String>,
    /// Working days from today to the finish, today included; the whole
    /// sprint's for one not started, none for one over.
    pub days_left: u32,
    pub working_days: u32,
    /// How many more should be done by now, at an even pace over the working
    /// days, than are: none when the sprint is level or ahead.
    pub trailing: u32,
    pub scope: Scope,
    pub states: States,
    pub people: Vec<PersonLoad>,
    /// Open work in the sprint with nothing done to it for the quiet days.
    pub no_activity: Vec<i64>,
    /// Open work still in sprints that are over.
    pub leftovers: Vec<i64>,
    /// Whether the team's capacity for this sprint was read.
    pub capacity_known: bool,
    /// The sprints the page's arrows move between.
    pub sprints: Vec<SprintLink>,
    /// One point a working day from the start through the earlier of today
    /// and the finish: how many work items were in the sprint at the end of
    /// that day and how many of those were done. Empty without dates.
    pub burnup: Vec<BurnupDay>,
}

#[derive(Clone, Debug, Serialize)]
pub struct BurnupDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    pub scope: usize,
    pub done: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct SprintLink {
    pub path: String,
    pub name: String,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Scope {
    pub planned: Vec<i64>,
    pub added: Vec<i64>,
    pub carried: Vec<i64>,
    #[serde(rename = "carriedTwice")]
    pub carried_twice: Vec<i64>,
    pub removed: Vec<i64>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct States {
    pub todo: Vec<i64>,
    pub doing: Vec<i64>,
    pub review: Vec<i64>,
    pub done: Vec<i64>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonLoad {
    /// The assignee, or none for unassigned work.
    pub person: Option<String>,
    pub todo: usize,
    pub doing: usize,
    pub review: usize,
    pub done: usize,
    /// Remaining Work over the person's open work, in hours.
    pub remaining: f64,
    /// Capacity a day times the working days left, less days off; none when
    /// the team's settings hold no capacity for them.
    pub capacity: Option<f64>,
    /// Days off left in the sprint.
    pub days_off: u32,
}

/// The state a work item in a sprint counts under.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Column {
    Todo,
    Doing,
    Review,
    Done,
}

fn parse_day(raw: &str) -> Option<Date> {
    Date::parse(
        raw.get(..10)?,
        time::macros::format_description!("[year]-[month]-[day]"),
    )
    .ok()
}

fn column_of(data: &Loaded, signals: &SignalSet, ticket: &Ticket) -> Option<Column> {
    let in_review = signals.of(ticket.key.id).is_some_and(|signal| {
        signal.pull_requests.iter().any(|id| {
            data.pull_requests.iter().any(|request| {
                request.id == *id && request.status == crate::model::PrStatus::Active
            })
        })
    });
    match category_of(&data.states, &ticket.work_item_type, &ticket.state) {
        StateCategory::Proposed => Some(Column::Todo),
        StateCategory::InProgress if in_review => Some(Column::Review),
        StateCategory::InProgress => Some(Column::Doing),
        StateCategory::Resolved => Some(Column::Review),
        StateCategory::Completed => Some(Column::Done),
        // A state no category names counts as work to do.
        StateCategory::Unknown => Some(Column::Todo),
        StateCategory::Removed => None,
    }
}

/// Each work item's sprint over time: (when, path), in order.
fn sprint_history(data: &Loaded) -> HashMap<i64, Vec<(Timestamp, String)>> {
    let mut out: HashMap<i64, Vec<(i64, Timestamp, String)>> = HashMap::new();
    for revision in &data.revisions {
        if let Some(path) = &revision.iteration {
            out.entry(revision.work_item).or_default().push((
                revision.revision,
                revision.changed_at,
                path.clone(),
            ));
        }
    }
    out.into_iter()
        .map(|(id, mut list)| {
            list.sort_by_key(|(revision, _, _)| *revision);
            (
                id,
                list.into_iter().map(|(_, at, path)| (at, path)).collect(),
            )
        })
        .collect()
}

/// Working days the person is off between `from` and `to`, both included.
fn days_off(capacity: Option<&SprintCapacity>, person: Option<&str>, from: Date, to: Date) -> u32 {
    let Some(capacity) = capacity else { return 0 };
    let ranges = capacity.team_days_off.iter().chain(
        capacity
            .members
            .iter()
            .filter(|member| {
                person.is_some_and(|person| member.person.eq_ignore_ascii_case(person))
            })
            .flat_map(|member| member.days_off.iter()),
    );
    let mut off: Vec<Date> = Vec::new();
    for [start, end] in ranges {
        let (Some(mut day), Some(end)) = (parse_day(start), parse_day(end)) else {
            continue;
        };
        while day <= end {
            let weekday = !matches!(
                day.weekday(),
                time::Weekday::Saturday | time::Weekday::Sunday
            );
            if weekday && day >= from && day <= to && !off.contains(&day) {
                off.push(day);
            }
            let Some(next) = day.next_day() else { break };
            day = next;
        }
    }
    u32::try_from(off.len()).unwrap_or(u32::MAX)
}

/// Working days from `from` to `to`, both included.
fn inclusive_working_days(from: Date, to: Date) -> u32 {
    from.previous_day()
        .map_or(0, |before| signals::working_days(before, to))
}

/// The sprint's burn-up from `start` to `until`: each working day, the work
/// items in the sprint at its end (Epics, Features and Initiatives aside, and
/// removed work aside, as the state counts leave it out) and how many of them
/// stood in a Completed state.
///
/// Each day is read from the same population and the same rule the state
/// counts use, and a timeline ends on today as the work item is now, so a
/// sprint still running ends on `scope` = the state counts' total and `done`
/// = their done. A sprint that is over ends on its finish, read from the
/// revisions feed: work moved out of it or finished after that day is counted
/// as it stood then, so its last point can differ from today's counts.
fn burnup(data: &Loaded, path: &str, start: Date, until: Date, today: Date) -> Vec<BurnupDay> {
    let days = super::timeline::working_days_from(start, until);
    if days.is_empty() {
        return Vec::new();
    }
    let mut out: Vec<BurnupDay> = days
        .iter()
        .map(|day| BurnupDay {
            date: day.to_string(),
            scope: 0,
            done: 0,
        })
        .collect();
    for timeline in super::timeline::timelines(data, today).values() {
        for (slot, day) in out.iter_mut().zip(&days) {
            let Some(stand) = timeline.at(*day) else {
                continue;
            };
            if !stand.iteration.eq_ignore_ascii_case(path)
                || stand.category == StateCategory::Removed
            {
                continue;
            }
            slot.scope += 1;
            if stand.category == StateCategory::Completed {
                slot.done += 1;
            }
        }
    }
    out
}

/// The sprint at `path`, or the current one. The burn-up reads every work
/// item's timeline, so a caller that wants only the people's loads, as a
/// person's page does, leaves it out with `with_burnup: false`.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn sprint(shared: &Shared, path: Option<&str>, with_burnup: bool) -> Option<SprintJson> {
    let board = shared.board.read().expect("board");
    let data = &board.data;
    let signals = &board.signals;
    let calendar = calendar_of(data);
    let today = Timestamp::now().local_date();
    let mut sprints: Vec<_> = iterations_of(data, &calendar)
        .into_iter()
        .filter(|iteration| iteration.start.is_some() && iteration.finish.is_some())
        .collect();
    sprints.sort_by(|left, right| left.start.cmp(&right.start));
    let path = path
        .map(str::to_owned)
        .or_else(|| calendar.current().first().cloned())?;
    let position = sprints
        .iter()
        .position(|iteration| iteration.path.eq_ignore_ascii_case(&path));
    let node = position.map(|index| sprints[index].clone());
    let start = node
        .as_ref()
        .and_then(|node| node.start.as_deref())
        .and_then(parse_day);
    let finish = node
        .as_ref()
        .and_then(|node| node.finish.as_deref())
        .and_then(parse_day);
    let capacity = data
        .capacity
        .iter()
        .find(|capacity| capacity.iteration.eq_ignore_ascii_case(&path));

    let history = sprint_history(data);
    let same = |other: &str| other.eq_ignore_ascii_case(&path);
    let mut json = SprintJson {
        path: path.clone(),
        name: crate::model::path_leaf(&path).to_owned(),
        start: node.as_ref().and_then(|node| node.start.clone()),
        finish: node.as_ref().and_then(|node| node.finish.clone()),
        bucket: calendar.bucket(&path, today).map(|bucket| match bucket {
            SprintBucket::Past => "past",
            SprintBucket::Current => "current",
            SprintBucket::Future => "future",
            SprintBucket::Backlog => "backlog",
        }),
        previous: position
            .and_then(|index| index.checked_sub(1))
            .map(|index| sprints[index].path.clone()),
        next: position
            .and_then(|index| sprints.get(index + 1))
            .map(|iteration| iteration.path.clone()),
        capacity_known: capacity.is_some(),
        sprints: sprints
            .iter()
            .map(|iteration| SprintLink {
                path: iteration.path.clone(),
                name: iteration.name.clone(),
            })
            .collect(),
        ..SprintJson::default()
    };
    if let (Some(start), Some(finish)) = (start, finish) {
        json.working_days = inclusive_working_days(start, finish);
        json.days_left = if today > finish {
            0
        } else {
            inclusive_working_days(today.max(start), finish)
        };
    }

    let mut people: BTreeMap<Option<String>, PersonLoad> = BTreeMap::new();
    for ticket in &data.tickets {
        if signals::is_portfolio(&ticket.work_item_type) {
            continue;
        }
        let id = ticket.key.id;
        let now_in = same(&ticket.iteration_path);
        let past = history.get(&id);
        // Where it stood at the end of the first day, by the local clock as the
        // burn-up reads its days: the last sprint recorded by then, or, with
        // nothing recorded, where it is now if it existed.
        let by_start = |when: &Timestamp, start: Date| when.local_date() <= start;
        let at_start = match (past, start) {
            (Some(list), Some(start)) => list
                .iter()
                .rev()
                .find(|(when, _)| by_start(when, start))
                .map(|(_, path)| same(path))
                .or_else(|| list.first().map(|_| false))
                .unwrap_or(false),
            (None, Some(start)) => now_in && by_start(&ticket.created_at, start),
            _ => now_in,
        };
        let ever_in_after = past.is_some_and(|list| {
            list.iter()
                .any(|(when, path)| same(path) && start.is_none_or(|start| !by_start(when, start)))
        });
        if now_in && at_start {
            json.scope.planned.push(id);
        } else if now_in {
            json.scope.added.push(id);
        } else if at_start || ever_in_after {
            json.scope.removed.push(id);
        }
        let signal = signals.of(id);
        if now_in {
            let carried = signal.map_or(0, |signal| signal.carried);
            if carried >= 1 {
                json.scope.carried.push(id);
            }
            if carried >= 2 {
                json.scope.carried_twice.push(id);
            }
            let Some(column) = column_of(data, signals, ticket) else {
                continue;
            };
            let load = people.entry(ticket.assigned_to.clone()).or_default();
            match column {
                Column::Todo => {
                    json.states.todo.push(id);
                    load.todo += 1;
                }
                Column::Doing => {
                    json.states.doing.push(id);
                    load.doing += 1;
                }
                Column::Review => {
                    json.states.review.push(id);
                    load.review += 1;
                }
                Column::Done => {
                    json.states.done.push(id);
                    load.done += 1;
                }
            }
            if column != Column::Done {
                load.remaining +=
                    crate::model::Planning::hours(ticket.planning.remaining_work).unwrap_or(0.0);
                let quiet = signal.is_some_and(|signal| {
                    signal.untouched || signal.quiet.is_some_and(|days| days >= QUIET_DAYS)
                });
                if quiet {
                    json.no_activity.push(id);
                }
            }
        } else {
            let open = !matches!(
                category_of(&data.states, &ticket.work_item_type, &ticket.state),
                StateCategory::Completed | StateCategory::Removed
            );
            if open && calendar.bucket(&ticket.iteration_path, today) == Some(SprintBucket::Past) {
                json.leftovers.push(id);
            }
        }
    }

    let total = json.states.todo.len()
        + json.states.doing.len()
        + json.states.review.len()
        + json.states.done.len();
    if json.working_days > 0 && json.bucket == Some("current") {
        let elapsed = json.working_days.saturating_sub(json.days_left);
        #[allow(
            clippy::cast_precision_loss,
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss
        )]
        let expected =
            (total as f64 * f64::from(elapsed) / f64::from(json.working_days)).round() as usize;
        json.trailing = u32::try_from(expected.saturating_sub(json.states.done.len())).unwrap_or(0);
    }

    if let (true, Some(start), Some(finish)) = (with_burnup, start, finish) {
        json.burnup = burnup(data, &path, start, finish.min(today), today);
    }

    // Everyone with capacity is a row, whether or not they hold work.
    if let Some(capacity) = capacity {
        for member in &capacity.members {
            let known = people.keys().any(|person| {
                person
                    .as_deref()
                    .is_some_and(|name| name.eq_ignore_ascii_case(&member.person))
            });
            if !known {
                people.entry(Some(member.person.clone())).or_default();
            }
        }
    }
    let (from, to) = match (start, finish) {
        (Some(start), Some(finish)) => (today.max(start), finish),
        _ => (today, today),
    };
    json.people = people
        .into_iter()
        .map(|(person, mut load)| {
            load.person.clone_from(&person);
            if let Some(name) = person.as_deref() {
                load.days_off = days_off(capacity, Some(name), from, to);
                load.capacity = capacity
                    .and_then(|capacity| {
                        capacity
                            .members
                            .iter()
                            .find(|member| member.person.eq_ignore_ascii_case(name))
                    })
                    .map(|member| {
                        member.per_day * f64::from(json.days_left.saturating_sub(load.days_off))
                    });
            }
            load
        })
        .collect();
    // People first by name, unassigned work last.
    json.people
        .sort_by(|left, right| match (&left.person, &right.person) {
            (None, None) => std::cmp::Ordering::Equal,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (Some(_), None) => std::cmp::Ordering::Less,
            (Some(left), Some(right)) => left.to_lowercase().cmp(&right.to_lowercase()),
        });
    Some(json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn days_off_count_working_days_inside_the_range_once() {
        let capacity = SprintCapacity {
            iteration: "P\\S".into(),
            team_days_off: vec![["2026-11-26".into(), "2026-11-27".into()]],
            members: vec![crate::model::MemberCapacity {
                person: "Avery".into(),
                per_day: 6.0,
                days_off: vec![["2026-11-27".into(), "2026-12-01".into()]],
            }],
            ..SprintCapacity::default()
        };
        let from = parse_day("2026-11-24").unwrap();
        let to = parse_day("2026-12-04").unwrap();
        // 26, 27 for the team; 30 Nov and 1 Dec for Avery (28, 29 a weekend).
        assert_eq!(days_off(Some(&capacity), Some("avery"), from, to), 4);
        assert_eq!(days_off(Some(&capacity), Some("Blake"), from, to), 2);
        assert_eq!(inclusive_working_days(from, to), 9);
    }
}
