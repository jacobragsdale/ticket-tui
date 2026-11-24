//! What needs a conversation, and what is new to me: the Attention list and the
//! two queues at the top of Today, worked out from the rows, their signals and
//! this machine's marks.
//!
//! Each rule is a reason a work item or a person is on the list, and each one
//! is a line of the query language too, so the page can show the rows behind
//! it. A queue must clear itself: an acknowledgement hides a reason until the
//! review interval passes (3 working days) and it still holds; a snooze hides it
//! until its date or until something happens on the item, whichever comes
//! first; and acting on an item from the board acknowledges every reason it is
//! on the list for, as if `A` had been pressed.

use std::collections::{HashMap, HashSet};

use serde::Serialize;

use super::board::{Loaded, category_of};
use crate::classification::SprintBucket;
use crate::model::{Mark, PrStatus, StateCategory};
use crate::signals::{self, QUIET_DAYS, SignalSet};
use crate::timestamp::Timestamp;

/// Working days an acknowledgement hides a reason for.
pub const REVIEW_INTERVAL: u32 = 3;
/// Working days an assignment may go untouched before it is on the list.
const UNTOUCHED_AFTER: u32 = 3;
/// Sprints carried through before an open item is on the list.
const CARRIED_FROM: u32 = 2;
/// Days a pull request may wait for its votes.
const REVIEW_WAIT_DAYS: u32 = 2;

/// One reason a work item or a person is on the Attention list.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// What a mark names: the item's id, or `person:NAME`.
    pub subject: String,
    pub item: Option<i64>,
    /// Whose group it is listed under: the assignee, or `Unassigned`.
    pub person: String,
    /// `stuck`, `quiet`, `untouched`, `carried`, `unplanned`, `unowned`,
    /// `blocked`, `review`, `overLimit` or `idle`.
    pub reason: &'static str,
    /// The reason in words, with its figure: `Stuck 14d (past the 85th
    /// percentile)`.
    pub label: String,
    /// The query that lists the rows this rule found.
    pub rule: &'static str,
    /// `open`, `acked` or `snoozed`.
    pub status: &'static str,
    /// When an acknowledgement or a snooze ends.
    pub until: Option<String>,
}

/// One item assigned to me that I have not marked seen.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewToMe {
    pub id: i64,
    pub assigned_at: String,
    pub assigned_by: Option<String>,
}

/// A pull request waiting on me.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeedsMe {
    /// `review` (a vote I owe), `changes` (mine, with changes asked for) or
    /// `failing` (mine, its build failed).
    pub kind: &'static str,
    pub pull_request: i64,
    pub title: String,
    pub url: String,
    pub since: Option<String>,
    pub items: Vec<i64>,
}

/// What a mark says about one subject.
#[derive(Default)]
struct Marked<'a> {
    acks: HashMap<&'a str, &'a Mark>,
    snooze: Option<&'a Mark>,
}

fn by_subject(marks: &[Mark]) -> HashMap<&str, Marked<'_>> {
    let mut out: HashMap<&str, Marked<'_>> = HashMap::new();
    for mark in marks {
        let entry = out.entry(mark.subject.as_str()).or_default();
        match mark.kind.as_str() {
            "ack" => {
                entry.acks.insert(mark.reason.as_str(), mark);
            }
            "snooze" => entry.snooze = Some(mark),
            _ => {}
        }
    }
    out
}

fn parse(raw: &str) -> Option<Timestamp> {
    Timestamp::parse(raw).ok()
}

/// Whether a reason is hidden, and until when: acknowledged within the review
/// interval, or snoozed until a date that has not come with nothing happening
/// on the item since.
fn status_of(
    marked: Option<&Marked<'_>>,
    reason: &str,
    changed_at: Option<Timestamp>,
    now: Timestamp,
) -> (&'static str, Option<String>) {
    let Some(marked) = marked else {
        return ("open", None);
    };
    if let Some(snooze) = marked.snooze {
        let since = parse(&snooze.created_at);
        let until = snooze.until.as_deref().and_then(parse);
        let active = changed_at.is_none_or(|changed| since.is_some_and(|since| changed <= since));
        if active && until.is_none_or(|until| now < until) {
            return ("snoozed", snooze.until.clone());
        }
    }
    if let Some(ack) = marked.acks.get(reason)
        && let Some(at) = parse(&ack.created_at)
        && signals::working_days(at.local_date(), now.local_date()) < REVIEW_INTERVAL
    {
        return ("acked", None);
    }
    ("open", None)
}

/// The settings the rules read.
pub struct Rules<'a> {
    pub wip_limit: u32,
    pub roster: &'a [String],
    pub now: Timestamp,
}

/// Every Attention entry, open or hidden.
#[must_use]
pub fn attention(data: &Loaded, signals: &SignalSet, rules: &Rules<'_>) -> Vec<Entry> {
    let marks = by_subject(&data.marks);
    let sprints = super::board::calendar_of(data);
    let today = rules.now.local_date();
    let pr_by_id: HashMap<i64, &crate::model::PullRequest> = data
        .pull_requests
        .iter()
        .map(|request| (request.id, request))
        .collect();
    let mut entries = Vec::new();
    let mut in_progress: HashMap<String, u32> = HashMap::new();
    let roster: HashSet<String> = rules
        .roster
        .iter()
        .map(|name| name.to_lowercase())
        .collect();
    for ticket in &data.tickets {
        let class = category_of(&data.states, &ticket.work_item_type, &ticket.state);
        if class.is_done() {
            continue;
        }
        let Some(signal) = signals.of(ticket.key.id) else {
            continue;
        };
        let person = ticket
            .assigned_to
            .clone()
            .unwrap_or_else(|| "Unassigned".into());
        if signal.age.is_some() {
            *in_progress.entry(person.to_lowercase()).or_default() += 1;
        }
        let bucket = sprints.bucket(&ticket.iteration_path, today);
        let mut found: Vec<(&'static str, String, &'static str)> = Vec::new();
        if signal.stuck {
            let past = signals.percentiles.map_or_else(
                || "over 5 working days".to_owned(),
                |[_, _, p85]| format!("past the 85th percentile, {p85}d"),
            );
            found.push((
                "stuck",
                format!("Stuck {}d ({past})", signal.age.unwrap_or_default()),
                "is:stuck",
            ));
        }
        if signal.age.is_some() && signal.quiet.is_some_and(|quiet| quiet >= QUIET_DAYS) {
            found.push((
                "quiet",
                format!("Quiet {} working days", signal.quiet.unwrap_or_default()),
                "state:@open quiet:>=5 is:started",
            ));
        }
        if signal.untouched
            && signal
                .assigned_days
                .is_some_and(|days| days > UNTOUCHED_AFTER)
        {
            found.push((
                "untouched",
                format!(
                    "Assigned {}d ago, never touched",
                    signal.assigned_days.unwrap_or_default()
                ),
                "is:untouched",
            ));
        }
        if signal.carried >= CARRIED_FROM {
            found.push((
                "carried",
                format!("Carried {} sprints", signal.carried),
                "state:@open carried:>=2",
            ));
        }
        if ticket
            .assigned_to
            .as_deref()
            .is_some_and(|who| roster.contains(&who.to_lowercase()))
            && matches!(bucket, Some(SprintBucket::Backlog) | None)
            && ticket.work_item_type != "Epic"
        {
            found.push((
                "unplanned",
                "Assigned, in no sprint".into(),
                "state:@open has:assignee no:sprint",
            ));
        }
        if ticket.assigned_to.is_none() && sprints.is_current(&ticket.iteration_path) {
            found.push((
                "unowned",
                "In the sprint, nobody on it".into(),
                "iteration:@current assignee:@none state:@open",
            ));
        }
        if signal.blocked {
            found.push(("blocked", "Blocked".into(), "is:blocked state:@open"));
        }
        let waiting = signal
            .pull_requests
            .iter()
            .filter_map(|id| pr_by_id.get(id))
            .find(|request| {
                request.status == PrStatus::Active
                    && (signals::failing(request)
                        || (!signals::approved(request)
                            && request.created_at.is_some_and(|at| {
                                signals::working_days(at.local_date(), today) > REVIEW_WAIT_DAYS
                            })))
            });
        if let Some(request) = waiting {
            let days = request
                .created_at
                .map_or(0, |at| signals::working_days(at.local_date(), today));
            let votes = request
                .reviewers
                .iter()
                .filter(|reviewer| reviewer.vote >= 5)
                .count();
            let label = if signals::failing(request) {
                format!("PR !{} failing", request.id)
            } else {
                format!(
                    "In review {days}d, {votes} of {} votes",
                    request.reviewers.len().max(1)
                )
            };
            found.push(("review", label, "has:pr code:open,failing"));
        }
        let subject = ticket.key.id.to_string();
        for (reason, label, rule) in found {
            let (status, until) = status_of(
                marks.get(subject.as_str()),
                reason,
                Some(ticket.changed_at),
                rules.now,
            );
            entries.push(Entry {
                subject: subject.clone(),
                item: Some(ticket.key.id),
                person: person.clone(),
                reason,
                label,
                rule,
                status,
                until,
            });
        }
    }
    for name in rules.roster {
        let count = in_progress
            .get(&name.to_lowercase())
            .copied()
            .unwrap_or_default();
        let subject = format!("person:{name}");
        let person_level = if count > rules.wip_limit {
            Some((
                "overLimit",
                format!("{count} in progress, past the limit of {}", rules.wip_limit),
            ))
        } else if count == 0 {
            Some(("idle", "Nothing in progress".into()))
        } else {
            None
        };
        if let Some((reason, label)) = person_level {
            let (status, until) = status_of(marks.get(subject.as_str()), reason, None, rules.now);
            entries.push(Entry {
                subject,
                item: None,
                person: name.clone(),
                reason,
                label,
                rule: "",
                status,
                until,
            });
        }
    }
    entries
}

/// Every open item assigned to me since I last marked it seen, with who
/// assigned it and when: from the revisions feed when it has the assignment,
/// and from the item's own dates when it does not. Nothing assigned before
/// `baseline` — the first time the board ran — counts as new.
#[must_use]
pub fn new_to_me(data: &Loaded, baseline: Option<Timestamp>) -> Vec<NewToMe> {
    let Some(me) = data.me.as_deref() else {
        return Vec::new();
    };
    let seen: HashMap<&str, Timestamp> = data
        .marks
        .iter()
        .filter(|mark| mark.kind == "seen")
        .filter_map(|mark| Some((mark.subject.as_str(), parse(&mark.created_at)?)))
        .collect();
    let mut assignments: HashMap<i64, (Timestamp, Option<String>)> = HashMap::new();
    let mut previous: HashMap<i64, Option<&str>> = HashMap::new();
    let mut revisions: Vec<&crate::model::Revision> = data.revisions.iter().collect();
    revisions.sort_by_key(|revision| (revision.work_item, revision.revision));
    for revision in revisions {
        let before = previous
            .insert(revision.work_item, revision.assigned_to.as_deref())
            .flatten();
        let now_mine = revision
            .assigned_to
            .as_deref()
            .is_some_and(|who| who.eq_ignore_ascii_case(me));
        let was_mine = before.is_some_and(|who| who.eq_ignore_ascii_case(me));
        if now_mine && !was_mine {
            assignments.insert(
                revision.work_item,
                (revision.changed_at, revision.changed_by.clone()),
            );
        }
    }
    let mut out: Vec<NewToMe> = data
        .tickets
        .iter()
        .filter(|ticket| {
            ticket
                .assigned_to
                .as_deref()
                .is_some_and(|who| who.eq_ignore_ascii_case(me))
        })
        .filter(|ticket| {
            !category_of(&data.states, &ticket.work_item_type, &ticket.state).is_done()
        })
        .filter_map(|ticket| {
            let (at, by) = assignments
                .get(&ticket.key.id)
                .cloned()
                .unwrap_or((ticket.created_at, None));
            let subject = ticket.key.id.to_string();
            let fresh = baseline.is_none_or(|baseline| at > baseline);
            let unseen = seen
                .get(subject.as_str())
                .is_none_or(|seen_at| *seen_at < at);
            (fresh && unseen).then(|| NewToMe {
                id: ticket.key.id,
                assigned_at: at.to_rfc3339(),
                assigned_by: by.filter(|who| !who.eq_ignore_ascii_case(me)),
            })
        })
        .collect();
    out.sort_by(|left, right| right.assigned_at.cmp(&left.assigned_at));
    out
}

/// The pull requests waiting on me: reviews I owe, and mine with changes asked
/// for or a failed build.
#[must_use]
pub fn needs_me(data: &Loaded) -> Vec<NeedsMe> {
    let Some(me) = data.me.as_deref() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for request in data
        .pull_requests
        .iter()
        .filter(|request| request.status == PrStatus::Active)
    {
        let mine = request.created_by.display_name.eq_ignore_ascii_case(me);
        let owed = request
            .reviewers
            .iter()
            .any(|reviewer| reviewer.display_name.eq_ignore_ascii_case(me) && reviewer.vote == 0);
        let kind = if !mine && owed && !request.is_draft {
            Some("review")
        } else if mine
            && signals::failing(request)
            && request.reviewers.iter().all(|r| r.vote > -10)
        {
            Some("failing")
        } else if mine && request.reviewers.iter().any(|reviewer| reviewer.vote < 0) {
            Some("changes")
        } else {
            None
        };
        if let Some(kind) = kind {
            out.push(NeedsMe {
                kind,
                pull_request: request.id,
                title: request.title.clone(),
                url: request.url.clone(),
                since: request.created_at.map(Timestamp::to_rfc3339),
                items: request.work_items.clone(),
            });
        }
    }
    out
}

/// The attention reasons an item is listed for now, which acting on it
/// acknowledges.
#[must_use]
pub fn open_reasons(entries: &[Entry], id: i64) -> Vec<&'static str> {
    entries
        .iter()
        .filter(|entry| entry.item == Some(id) && entry.status == "open")
        .map(|entry| entry.reason)
        .collect()
}

/// Whether a state counts as finished, for the page's sake.
#[must_use]
pub fn finished(category: StateCategory) -> bool {
    category.is_done()
}
