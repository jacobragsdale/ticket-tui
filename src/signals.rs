//! The signals the web board decorates every card with and the query language
//! filters on, worked out once, here: how long a work item has been in
//! progress, how long since its state moved, how long since anything that
//! matters happened to it, whether its assignee has touched it, how many past
//! sprints it has sat in, whether it is stuck, blocked, and how far its code
//! has got. Everything is counted in working days, Monday to Friday.
//!
//! The history behind them is the reporting-revisions feed
//! (`work_item_revisions`): a work item with no revisions on file falls back
//! to its own planning dates, and says nothing it cannot know.

use std::collections::{BTreeSet, HashMap};

use time::{Date, Weekday};

use crate::classification::{SprintBucket, SprintCalendar};
use crate::model::{
    ArtifactKind, PrStatus, PullRequest, Revision, StateCatalog, StateCategory, Ticket, TicketGraph,
};
use crate::timestamp::Timestamp;

/// Below this many finished items the age bands are fixed thresholds rather
/// than percentiles of finished work.
pub const MIN_HISTORY: usize = 10;
/// The fixed thresholds: amber at 3 working days, red at 5.
const FIXED_AMBER: u32 = 3;
const FIXED_RED: u32 = 5;
/// Quiet, in working days, from which a card fades and the attention list
/// asks about it.
pub const QUIET_DAYS: u32 = 5;
/// The work item types that hold other work rather than being worked, which
/// have no age or quiet of their own.
const PORTFOLIO_TYPES: [&str; 3] = ["Epic", "Feature", "Initiative"];

/// Whether a work item type holds other work rather than being worked: an
/// Epic, a Feature or an Initiative.
#[must_use]
pub fn is_portfolio(work_item_type: &str) -> bool {
    PORTFOLIO_TYPES
        .iter()
        .any(|name| name.eq_ignore_ascii_case(work_item_type))
}
/// How far back finished work counts toward the percentiles, in days.
const HISTORY_DAYS: i64 = 183;

/// One work item's signals.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Signals {
    /// The work item it hangs under, by id.
    pub parent: Option<i64>,
    /// How many work items hang under it.
    pub children: usize,
    /// Working days since it first entered an in-progress state, while it is
    /// in progress; `None` otherwise.
    pub age: Option<u32>,
    /// 0 to 3: under the 50th percentile, to the 70th, to the 85th, past it
    /// (or, with thin history: under 3, 3 or 4, and 5 or more).
    pub age_band: u8,
    /// Working days since its state last changed.
    pub moved: Option<u32>,
    /// Working days since the last meaningful event, for open work.
    pub quiet: Option<u32>,
    /// Assigned, open, and nothing done by the assignee since the assignment.
    pub untouched: bool,
    /// Working days since it was assigned to the person who holds it.
    pub assigned_days: Option<u32>,
    /// Past sprints it has sat in while open.
    pub carried: u32,
    /// In progress for longer than the 85th percentile of finished work (or
    /// than 5 working days with thin history).
    pub stuck: bool,
    /// Carries the blocked tag.
    pub blocked: bool,
    /// The code chip: none, branch, draft, open, approved, merged or failing.
    pub code: &'static str,
    /// The pull requests linked to it.
    pub pull_requests: Vec<i64>,
    /// When it was finished, for finished work, to measure Done's recency by.
    pub finished_at: Option<Timestamp>,
}

/// Every work item's signals, and the percentiles of finished work's age.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct SignalSet {
    pub by_id: HashMap<i64, Signals>,
    /// The 50th, 70th and 85th percentiles of finished work's age, in working
    /// days, when there is enough history; `None` with less than
    /// [`MIN_HISTORY`] finished items.
    pub percentiles: Option<[u32; 3]>,
    /// How many finished items the percentiles were taken over.
    pub history: usize,
    /// Those finished items and their cycle times in working days, shortest
    /// first: what the percentiles were taken over.
    pub cycle_times: Vec<(i64, u32)>,
}

impl SignalSet {
    #[must_use]
    pub fn of(&self, id: i64) -> Option<&Signals> {
        self.by_id.get(&id)
    }

    /// The age `pNN` stands for: 50, 70 or 85 read from the percentiles, or
    /// the fixed threshold that stands in for one with thin history.
    #[must_use]
    pub fn percentile(&self, nn: u32) -> Option<u32> {
        let fixed = || match nn {
            85 => Some(FIXED_RED),
            70 | 50 => Some(FIXED_AMBER),
            _ => None,
        };
        match (self.percentiles, nn) {
            (Some([p50, _, _]), 50) => Some(p50),
            (Some([_, p70, _]), 70) => Some(p70),
            (Some([_, _, p85]), 85) => Some(p85),
            (None, _) => fixed(),
            _ => None,
        }
    }
}

/// What the signals are computed from.
pub struct Inputs<'a> {
    pub tickets: &'a [Ticket],
    pub revisions: &'a [Revision],
    pub graph: &'a TicketGraph,
    pub pull_requests: &'a [PullRequest],
    pub states: &'a StateCatalog,
    pub sprints: &'a SprintCalendar,
    pub blocked_tag: &'a str,
    pub now: Timestamp,
}

/// Working days, Monday to Friday, after `from` up to and including `to`; 0
/// when `to` is not after `from`.
#[must_use]
pub fn working_days(from: Date, to: Date) -> u32 {
    if to <= from {
        return 0;
    }
    let days = (to - from).whole_days();
    let weeks = days / 7;
    let mut count = weeks * 5;
    let mut day = from + time::Duration::days(weeks * 7);
    while day < to {
        day = day.next_day().unwrap_or(day);
        if !matches!(day.weekday(), Weekday::Saturday | Weekday::Sunday) {
            count += 1;
        }
    }
    u32::try_from(count).unwrap_or(u32::MAX)
}

fn days_between(from: Timestamp, to: Timestamp) -> u32 {
    working_days(from.local_date(), to.local_date())
}

fn category(states: &StateCatalog, work_item_type: &str, state: &str) -> StateCategory {
    states
        .states_for(work_item_type)
        .iter()
        .find(|option| option.name.eq_ignore_ascii_case(state))
        .map_or_else(|| StateCategory::of(state), |option| option.category)
}

pub(crate) fn started(category: StateCategory) -> bool {
    matches!(
        category,
        StateCategory::InProgress | StateCategory::Resolved
    )
}

/// A revision written by a person rather than by a service account.
fn human(revision: &Revision) -> bool {
    revision.changed_by.as_deref().is_some_and(|who| {
        let who = who.to_ascii_lowercase();
        !who.contains("build service") && !who.contains("azure devops") && !who.contains("bot")
    })
}

/// Whether `revision` is a meaningful event on its work item, the kind quiet
/// counts from: its state moved, a comment was added, or a person (not a
/// service account) changed who holds it. The first revision on file is the
/// work item's creation, which is none of these unless a person assigned it.
#[must_use]
pub fn meaningful(previous: Option<&Revision>, revision: &Revision) -> bool {
    let state_changed = previous.is_some_and(|before| before.state != revision.state);
    let assignee_changed = previous
        .is_some_and(|before| before.assigned_to != revision.assigned_to)
        || (previous.is_none() && revision.assigned_to.is_some());
    let commented = previous.is_some_and(|before| {
        revision.comment_count.unwrap_or_default() > before.comment_count.unwrap_or_default()
    });
    state_changed || commented || (assignee_changed && human(revision))
}

fn parse(raw: Option<&String>) -> Option<Timestamp> {
    raw.and_then(|raw| Timestamp::parse(raw).ok())
}

/// What one work item's revisions say, read in order.
#[derive(Default)]
struct History {
    started_at: Option<Timestamp>,
    finished_at: Option<Timestamp>,
    state_moved_at: Option<Timestamp>,
    meaningful_at: Option<Timestamp>,
    assigned_at: Option<Timestamp>,
    touched_by_assignee: bool,
    past_sprints: BTreeSet<String>,
}

fn read_history(ticket: &Ticket, revisions: &[&Revision], inputs: &Inputs<'_>) -> History {
    let mut history = History::default();
    let mut previous: Option<&Revision> = None;
    let today = inputs.now.local_date();
    for revision in revisions {
        let state = revision.state.as_deref().unwrap_or(&ticket.state);
        let class = category(inputs.states, &ticket.work_item_type, state);
        let state_changed = previous.is_none_or(|before| before.state != revision.state);
        let assignee_changed = previous
            .is_some_and(|before| before.assigned_to != revision.assigned_to)
            || (previous.is_none() && revision.assigned_to.is_some());
        if state_changed {
            history.state_moved_at = Some(revision.changed_at);
            if started(class) && history.started_at.is_none() {
                history.started_at = Some(revision.changed_at);
            }
            if class.is_done() {
                history.finished_at = Some(revision.changed_at);
            }
        }
        if meaningful(previous, revision) {
            history.meaningful_at = Some(revision.changed_at);
        }
        if assignee_changed {
            history.assigned_at = Some(revision.changed_at);
            history.touched_by_assignee = false;
        } else if revision.changed_by.is_some()
            && revision.changed_by.as_deref().map(str::to_lowercase)
                == revision.assigned_to.as_deref().map(str::to_lowercase)
        {
            history.touched_by_assignee = true;
        }
        if !class.is_done()
            && let Some(path) = &revision.iteration
            && inputs.sprints.bucket(path, today) == Some(SprintBucket::Past)
        {
            history.past_sprints.insert(path.clone());
        }
        previous = Some(revision);
    }
    history
}

/// The code chip and pull requests of every work item, as `serve` draws them.
fn code_states(inputs: &Inputs<'_>) -> HashMap<i64, (u8, BTreeSet<i64>, Option<Timestamp>)> {
    let by_pr: HashMap<i64, &PullRequest> = inputs
        .pull_requests
        .iter()
        .map(|request| (request.id, request))
        .collect();
    let mut linked: HashMap<i64, (u8, BTreeSet<i64>, Option<Timestamp>)> = HashMap::new();
    let mut note = |item: i64, rank: u8, pr: Option<&PullRequest>, id: Option<i64>| {
        let entry = linked.entry(item).or_insert((0, BTreeSet::new(), None));
        entry.0 = entry.0.max(rank);
        if let Some(id) = id {
            entry.1.insert(id);
        }
        let latest = pr.and_then(|request| request.closed_at.or(request.created_at));
        entry.2 = entry.2.max(latest);
    };
    for link in &inputs.graph.artifacts {
        match &link.kind {
            ArtifactKind::Branch { .. } => note(link.work_item.id, 1, None, None),
            ArtifactKind::PullRequest { id, .. } => {
                let request = by_pr.get(id).copied();
                note(
                    link.work_item.id,
                    request.map_or(3, pr_rank),
                    request,
                    Some(*id),
                );
            }
            ArtifactKind::Commit { .. } | ArtifactKind::Build(_) => {}
        }
    }
    for request in inputs.pull_requests {
        for item in &request.work_items {
            note(*item, pr_rank(request), Some(request), Some(request.id));
        }
    }
    linked
}

const CODE_CHIPS: [&str; 7] = [
    "none", "branch", "draft", "open", "approved", "merged", "failing",
];

fn pr_rank(request: &PullRequest) -> u8 {
    match request.status {
        PrStatus::Completed => 5,
        PrStatus::Abandoned => 0,
        PrStatus::Active if failing(request) => 6,
        PrStatus::Active if request.is_draft => 2,
        PrStatus::Active if approved(request) => 4,
        PrStatus::Active => 3,
    }
}

/// An open pull request whose build policy or a reviewer rejected it.
#[must_use]
pub fn failing(request: &PullRequest) -> bool {
    request
        .build
        .as_ref()
        .is_some_and(|build| build.status.eq_ignore_ascii_case("rejected"))
        || request
            .reviewers
            .iter()
            .any(|reviewer| reviewer.vote == -10)
}

/// An open pull request every required reviewer approved, with one approval
/// at least.
#[must_use]
pub fn approved(request: &PullRequest) -> bool {
    request.reviewers.iter().any(|reviewer| reviewer.vote >= 5)
        && request
            .reviewers
            .iter()
            .filter(|reviewer| reviewer.is_required)
            .all(|reviewer| reviewer.vote >= 5)
}

fn percentile(sorted: &[u32], fraction: f64) -> u32 {
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        clippy::cast_precision_loss
    )]
    let index = ((sorted.len() as f64 - 1.0) * fraction).round() as usize;
    sorted.get(index).copied().unwrap_or_default()
}

/// Every work item's signals.
#[must_use]
pub fn compute(inputs: &Inputs<'_>) -> SignalSet {
    let mut by_item: HashMap<i64, Vec<&Revision>> = HashMap::new();
    for revision in inputs.revisions {
        by_item
            .entry(revision.work_item)
            .or_default()
            .push(revision);
    }
    for list in by_item.values_mut() {
        list.sort_by_key(|revision| revision.revision);
    }
    let code = code_states(inputs);
    let mut parents: HashMap<i64, i64> = HashMap::new();
    let mut children: HashMap<i64, usize> = HashMap::new();
    for relation in &inputs.graph.relations {
        match relation.kind {
            crate::model::RelationKind::Parent => {
                parents.entry(relation.from.id).or_insert(relation.to.id);
            }
            crate::model::RelationKind::Child => {
                *children.entry(relation.from.id).or_default() += 1
            }
            _ => {}
        }
    }
    let horizon = inputs.now.plus_seconds(-HISTORY_DAYS * 24 * 60 * 60);
    let mut cycle_times = Vec::new();
    let mut rough: Vec<(i64, Signals)> = Vec::with_capacity(inputs.tickets.len());
    for ticket in inputs.tickets {
        let revisions = by_item
            .get(&ticket.key.id)
            .map(Vec::as_slice)
            .unwrap_or_default();
        let history = read_history(ticket, revisions, inputs);
        let class = category(inputs.states, &ticket.work_item_type, &ticket.state);
        // An Epic or a Feature is a container: it is "in progress" for as long
        // as anything under it is, which says nothing about whether it moves.
        let portfolio = PORTFOLIO_TYPES
            .iter()
            .any(|kind| kind.eq_ignore_ascii_case(&ticket.work_item_type));
        let planning = &ticket.planning;
        let started_at = history
            .started_at
            .or_else(|| parse(planning.activated_at.as_ref()))
            .or_else(|| {
                started(class)
                    .then(|| parse(planning.state_changed_at.as_ref()).unwrap_or(ticket.changed_at))
            });
        let finished_at = class.is_done().then(|| {
            history
                .finished_at
                .or_else(|| parse(planning.closed_at.as_ref()))
                .or_else(|| parse(planning.state_changed_at.as_ref()))
                .unwrap_or(ticket.changed_at)
        });
        if class == StateCategory::Completed
            && !portfolio
            && let (Some(start), Some(end)) = (started_at, finished_at)
            && end >= horizon
        {
            cycle_times.push((ticket.key.id, days_between(start, end)));
        }
        let moved_at = parse(planning.state_changed_at.as_ref()).or(history.state_moved_at);
        let (rank, prs, pr_activity) = code.get(&ticket.key.id).cloned().unwrap_or_default();
        let meaningful = [
            history.meaningful_at,
            pr_activity,
            Some(started_at.unwrap_or(ticket.created_at)),
        ]
        .into_iter()
        .flatten()
        .max();
        let open = !class.is_done();
        let mut carried = history.past_sprints.len();
        if open
            && inputs
                .sprints
                .bucket(&ticket.iteration_path, inputs.now.local_date())
                == Some(SprintBucket::Past)
            && !history.past_sprints.contains(&ticket.iteration_path)
        {
            carried += 1;
        }
        let untouched = open
            && ticket.assigned_to.is_some()
            && !revisions.is_empty()
            && history.assigned_at.is_some()
            && !history.touched_by_assignee
            && !started(class);
        rough.push((
            ticket.key.id,
            Signals {
                parent: parents.get(&ticket.key.id).copied(),
                children: children.get(&ticket.key.id).copied().unwrap_or_default(),
                age: (open && started(class) && !portfolio)
                    .then(|| started_at.map_or(0, |start| days_between(start, inputs.now))),
                age_band: 0,
                moved: moved_at.map(|at| days_between(at, inputs.now)),
                quiet: (open && !portfolio)
                    .then(|| meaningful.map_or(0, |at| days_between(at, inputs.now))),
                untouched,
                assigned_days: history.assigned_at.map(|at| days_between(at, inputs.now)),
                carried: u32::try_from(carried).unwrap_or(u32::MAX),
                stuck: false,
                blocked: ticket
                    .tags
                    .iter()
                    .any(|tag| tag.eq_ignore_ascii_case(inputs.blocked_tag)),
                code: CODE_CHIPS[usize::from(rank)],
                pull_requests: prs.into_iter().collect(),
                finished_at,
            },
        ));
    }
    cycle_times.sort_unstable_by_key(|(id, days)| (*days, *id));
    let sorted: Vec<u32> = cycle_times.iter().map(|(_, days)| *days).collect();
    let percentiles = (sorted.len() >= MIN_HISTORY).then(|| {
        [
            percentile(&sorted, 0.5),
            percentile(&sorted, 0.7),
            percentile(&sorted, 0.85),
        ]
    });
    let band = |age: u32| -> u8 {
        match percentiles {
            Some([p50, p70, p85]) => {
                u8::from(age > p50) + u8::from(age > p70) + u8::from(age > p85)
            }
            None if age >= FIXED_RED => 3,
            None if age >= FIXED_AMBER => 2,
            None => 0,
        }
    };
    let stuck_after = percentiles.map_or(FIXED_RED, |[_, _, p85]| p85);
    let by_id = rough
        .into_iter()
        .map(|(id, mut signals)| {
            if let Some(age) = signals.age {
                signals.age_band = band(age);
                signals.stuck = age > stuck_after;
            }
            (id, signals)
        })
        .collect();
    SignalSet {
        by_id,
        percentiles,
        history: cycle_times.len(),
        cycle_times,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::timestamp::ts;

    fn date(raw: &str) -> Date {
        ts(&format!("{raw}T12:00:00Z")).local_date()
    }

    #[test]
    fn working_days_leave_out_the_weekend() {
        // Friday 20 November to Tuesday 24 November 2026: Monday and Tuesday.
        assert_eq!(working_days(date("2026-11-20"), date("2026-11-24")), 2);
        assert_eq!(working_days(date("2026-11-24"), date("2026-11-24")), 0);
        assert_eq!(working_days(date("2026-11-02"), date("2026-11-16")), 10);
        assert_eq!(working_days(date("2026-11-24"), date("2026-11-20")), 0);
    }

    fn revision(
        id: i64,
        rev: i64,
        at: &str,
        by: &str,
        state: &str,
        assignee: Option<&str>,
    ) -> Revision {
        Revision {
            work_item: id,
            revision: rev,
            changed_at: ts(at),
            changed_by: Some(by.into()),
            state: Some(state.into()),
            assigned_to: assignee.map(str::to_owned),
            iteration: Some("Atlas\\Sprint 1".into()),
            comment_count: Some(0),
        }
    }

    fn signals(tickets: &[Ticket], revisions: &[Revision], now: &str) -> SignalSet {
        let graph = TicketGraph::default();
        let sprints = SprintCalendar::default();
        compute(&Inputs {
            tickets,
            revisions,
            graph: &graph,
            pull_requests: &[],
            states: &StateCatalog::default(),
            sprints: &sprints,
            blocked_tag: "Blocked",
            now: ts(now),
        })
    }

    #[test]
    fn age_and_quiet_count_working_days_from_the_history() {
        let ticket = Ticket {
            state: "Active".into(),
            assigned_to: Some("Avery".into()),
            tags: vec!["blocked".into()],
            ..Ticket::fixture(1, "Loader")
        };
        let revisions = [
            revision(1, 1, "2026-11-02T10:00:00Z", "Jordan", "New", Some("Avery")),
            revision(
                1,
                2,
                "2026-11-09T10:00:00Z",
                "Avery",
                "Active",
                Some("Avery"),
            ),
            // A tag edit by someone else is churn, not an event.
            Revision {
                changed_by: Some("Project Collection Build Service".into()),
                ..revision(1, 3, "2026-11-20T10:00:00Z", "x", "Active", Some("Avery"))
            },
        ];
        let set = signals(&[ticket], &revisions, "2026-11-24T15:00:00Z");
        let item = set.of(1).unwrap();
        assert_eq!(item.age, Some(11), "in progress since Monday 9 November");
        assert_eq!(item.quiet, Some(11), "nothing meaningful since it started");
        assert_eq!(
            item.age_band, 3,
            "past the fixed red threshold with thin history"
        );
        assert!(item.stuck);
        assert!(item.blocked);
        assert!(!item.untouched, "the assignee started it");
    }

    #[test]
    fn work_assigned_and_never_touched_by_its_assignee_is_untouched() {
        let ticket = Ticket {
            state: "New".into(),
            assigned_to: Some("Casey".into()),
            ..Ticket::fixture(2, "Audit")
        };
        let revisions = [
            revision(2, 1, "2026-11-02T10:00:00Z", "Jordan", "New", None),
            revision(2, 2, "2026-11-10T10:00:00Z", "Jordan", "New", Some("Casey")),
        ];
        let set = signals(&[ticket], &revisions, "2026-11-24T15:00:00Z");
        let item = set.of(2).unwrap();
        assert!(item.untouched);
        assert_eq!(item.assigned_days, Some(10));
        assert_eq!(item.age, None, "not started");
    }

    #[test]
    fn enough_finished_work_turns_the_bands_into_percentiles() {
        let mut tickets = Vec::new();
        let mut revisions = Vec::new();
        for id in 0..12 {
            tickets.push(Ticket {
                state: "Closed".into(),
                ..Ticket::fixture(id, "done")
            });
            revisions.push(revision(id, 1, "2026-10-01T10:00:00Z", "A", "Active", None));
            let end = format!("2026-10-{:02}T10:00:00Z", 2 + id);
            revisions.push(revision(id, 2, &end, "A", "Closed", None));
        }
        let set = signals(&tickets, &revisions, "2026-11-24T15:00:00Z");
        assert_eq!(set.history, 12);
        let [p50, p70, p85] = set.percentiles.unwrap();
        assert!(p50 <= p70 && p70 <= p85, "{p50} {p70} {p85}");
        assert_eq!(set.percentile(85), Some(p85));
    }
}
