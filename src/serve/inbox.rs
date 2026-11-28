//! What changed, read from the revisions feed and the pull requests the
//! mirror holds, which the sync fills whether or not a browser is open: state
//! moves, assignments, sprint moves, comments, pull requests opened and closed.
//!
//! `GET /api/inbox` lists one row per work item changed by somebody other than
//! me since I last marked it done, newest first; a row is unread while it
//! carries a change newer than when I last read it, so a new change makes it
//! unread again. `POST /api/inbox` reads, finishes, snoozes or mutes one. A
//! muted item stays off the list until a change assigns it to me (the mirror
//! holds no comment text, so a mention cannot be seen). The marks are
//! `local_marks` of kinds `inbox-read`, `inbox-done`, `inbox-snooze` and
//! `inbox-mute`, whose `until` holds when.
//!
//! `GET /api/person` is one person's page: the rows they hold, their entries on
//! the Attention list, and what changed on their work since the start of the
//! working day before.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::Shared;
use super::attention::Entry;
use super::board::Loaded;
use crate::model::{Mark, PrStatus, Revision};
use crate::timestamp::Timestamp;

/// How far back the list reaches before anything is marked: two weeks.
const WINDOW_SECONDS: i64 = 14 * 86_400;

/// One change on one work item.
#[derive(Clone, Debug, Serialize)]
pub struct Change {
    pub item: i64,
    pub at: String,
    /// Who made it, when the feed says.
    pub by: Option<String>,
    /// `state`, `assigned`, `sprint`, `comments`, `prOpened`, `prClosed`.
    pub kind: &'static str,
    /// The change in words: `To Do → Doing`, `Avery Chen`, `Sprint 19`, `2`,
    /// a pull request's title.
    pub text: String,
}

/// Every change the mirror can tell of after `since`, oldest first.
#[must_use]
pub fn changes(data: &Loaded, since: Timestamp) -> Vec<Change> {
    let mut by_item: HashMap<i64, Vec<&Revision>> = HashMap::new();
    for revision in &data.revisions {
        by_item
            .entry(revision.work_item)
            .or_default()
            .push(revision);
    }
    let mut out = Vec::new();
    for (item, mut revisions) in by_item {
        revisions.sort_by_key(|revision| revision.revision);
        for pair in revisions.windows(2) {
            let (before, after) = (pair[0], pair[1]);
            if after.changed_at <= since {
                continue;
            }
            let mut push = |kind: &'static str, text: String| {
                out.push(Change {
                    item,
                    at: after.changed_at.to_rfc3339(),
                    by: after.changed_by.clone(),
                    kind,
                    text,
                });
            };
            if before.state != after.state
                && let (Some(from), Some(to)) = (&before.state, &after.state)
            {
                push("state", format!("{from} → {to}"));
            }
            if before.assigned_to != after.assigned_to {
                push(
                    "assigned",
                    after.assigned_to.clone().unwrap_or_else(|| "nobody".into()),
                );
            }
            if before.iteration != after.iteration
                && let Some(path) = &after.iteration
            {
                push("sprint", crate::model::path_leaf(path).to_owned());
            }
            let added = after.comment_count.unwrap_or(0) - before.comment_count.unwrap_or(0);
            if added > 0 {
                push("comments", added.to_string());
            }
        }
    }
    for request in &data.pull_requests {
        for item in &request.work_items {
            if let Some(at) = request.created_at.filter(|at| *at > since) {
                out.push(Change {
                    item: *item,
                    at: at.to_rfc3339(),
                    by: Some(request.created_by.display_name.clone()),
                    kind: "prOpened",
                    text: request.title.clone(),
                });
            }
            if let Some(at) = request.closed_at.filter(|at| *at > since)
                && request.status != PrStatus::Active
            {
                out.push(Change {
                    item: *item,
                    at: at.to_rfc3339(),
                    by: None,
                    kind: "prClosed",
                    text: if request.status == PrStatus::Completed {
                        format!("merged: {}", request.title)
                    } else {
                        format!("abandoned: {}", request.title)
                    },
                });
            }
        }
    }
    out.sort_by(|left, right| left.at.cmp(&right.at));
    out
}

#[derive(Clone, Debug, Serialize)]
pub struct InboxRow {
    pub item: i64,
    pub title: String,
    pub latest: String,
    pub unread: bool,
    pub changes: Vec<Change>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Inbox {
    pub rows: Vec<InboxRow>,
    pub unread: usize,
    /// When this was read, for the page's "2h ago".
    pub now: String,
}

fn mark_time(data: &Loaded, item: i64, kind: &str) -> Option<Timestamp> {
    let subject = item.to_string();
    data.marks
        .iter()
        .filter(|mark| mark.subject == subject && mark.kind == kind)
        .filter_map(|mark| mark.until.as_deref())
        .filter_map(|raw| Timestamp::parse(raw).ok())
        .max()
}

fn is_me(me: Option<&str>, who: Option<&str>) -> bool {
    me.zip(who)
        .is_some_and(|(me, who)| me.eq_ignore_ascii_case(who))
}

/// The Inbox, as of `now`.
#[must_use]
pub fn inbox(data: &Loaded, now: Timestamp) -> Inbox {
    let me = data.me.as_deref();
    let since = data
        .new_baseline
        .unwrap_or_else(|| now.plus_seconds(-WINDOW_SECONDS))
        .max(now.plus_seconds(-WINDOW_SECONDS));
    let titles: HashMap<i64, &str> = data
        .tickets
        .iter()
        .map(|ticket| (ticket.key.id, ticket.title.as_str()))
        .collect();
    let mut grouped: HashMap<i64, Vec<Change>> = HashMap::new();
    for change in changes(data, since) {
        if !is_me(me, change.by.as_deref()) && titles.contains_key(&change.item) {
            grouped.entry(change.item).or_default().push(change);
        }
    }
    let mut rows: Vec<InboxRow> = grouped
        .into_iter()
        .filter_map(|(item, changes)| {
            let done = mark_time(data, item, "inbox-done");
            let changes: Vec<Change> = changes
                .into_iter()
                .filter(|change| {
                    done.is_none_or(|done| Timestamp::parse(&change.at).is_ok_and(|at| at > done))
                })
                .collect();
            let latest = changes.last()?.at.clone();
            if mark_time(data, item, "inbox-snooze").is_some_and(|until| until > now) {
                return None;
            }
            if let Some(muted) = mark_time(data, item, "inbox-mute") {
                let assigned_to_me = changes.iter().any(|change| {
                    change.kind == "assigned"
                        && is_me(me, Some(&change.text))
                        && Timestamp::parse(&change.at).is_ok_and(|at| at > muted)
                });
                if !assigned_to_me {
                    return None;
                }
            }
            let read = mark_time(data, item, "inbox-read");
            let unread =
                Timestamp::parse(&latest).is_ok_and(|at| read.is_none_or(|read| at > read));
            Some(InboxRow {
                item,
                title: titles.get(&item).copied().unwrap_or_default().to_owned(),
                latest,
                unread,
                changes,
            })
        })
        .collect();
    rows.sort_by(|left, right| right.latest.cmp(&left.latest));
    let unread = rows.iter().filter(|row| row.unread).count();
    Inbox {
        rows,
        unread,
        now: now.to_rfc3339(),
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxBody {
    pub item: i64,
    /// `read`, `unread`, `done`, `snooze`, `mute` or `unmute`.
    pub action: String,
}

/// Reads, finishes, snoozes (to the next working morning) or mutes one row.
pub fn act(shared: &Shared, body: &InboxBody) -> Result<(), (u16, &'static str, String)> {
    let now = Timestamp::now();
    let (kind, until, clear) = match body.action.as_str() {
        "read" => ("inbox-read", now, false),
        "unread" => ("inbox-read", now, true),
        "done" => ("inbox-done", now, false),
        "snooze" => ("inbox-snooze", next_morning(now), false),
        "mute" => ("inbox-mute", now, false),
        "unmute" => ("inbox-mute", now, true),
        other => {
            return Err((
                422,
                "The Inbox does not do that",
                format!("action {other:?}"),
            ));
        }
    };
    let mut marks = vec![Mark {
        subject: body.item.to_string(),
        kind: kind.into(),
        reason: String::new(),
        until: Some(until.to_rfc3339()),
        created_at: now.to_rfc3339(),
    }];
    // Done is read too.
    if body.action == "done" {
        marks.push(Mark {
            kind: "inbox-read".into(),
            ..marks[0].clone()
        });
    }
    super::marks::store(shared, &marks, clear)
        .map_err(|error| (500, "The mark was not saved", format!("{error:#}")))
}

/// Eight in the morning of the next working day, on this machine's clock.
fn next_morning(now: Timestamp) -> Timestamp {
    let mut day = now.local_date();
    loop {
        day = day.next_day().unwrap_or(day);
        if !matches!(
            day.weekday(),
            time::Weekday::Saturday | time::Weekday::Sunday
        ) {
            break;
        }
    }
    let offset = time::UtcOffset::current_local_offset().unwrap_or(time::UtcOffset::UTC);
    let at = day.with_hms(8, 0, 0).map(|at| at.assume_offset(offset));
    at.ok()
        .and_then(|at| {
            Timestamp::parse(
                &at.format(&time::format_description::well_known::Rfc3339)
                    .ok()?,
            )
            .ok()
        })
        .unwrap_or_else(|| now.plus_seconds(86_400))
}

#[derive(Clone, Debug, Serialize)]
pub struct Person {
    pub person: String,
    /// The work they hold: open, or finished since the working day before.
    pub items: Vec<i64>,
    pub attention: Vec<Entry>,
    /// What changed on their work since the start of the working day before.
    pub changes: Vec<Change>,
    pub since: String,
    /// Their row of the current sprint's by-person figures; none without a
    /// current sprint or when they are not in it.
    pub load: Option<super::sprint::PersonLoad>,
}

/// One person's page.
#[must_use]
pub fn person(
    data: &Loaded,
    signals: &crate::signals::SignalSet,
    attention: Vec<Entry>,
    name: &str,
    now: Timestamp,
) -> Person {
    let mut day = now.local_date();
    loop {
        day = day.previous_day().unwrap_or(day);
        if !matches!(
            day.weekday(),
            time::Weekday::Saturday | time::Weekday::Sunday
        ) {
            break;
        }
    }
    let since = Timestamp::parse(&format!("{day}T00:00:00Z")).unwrap_or(now);
    let theirs = |who: Option<&str>| who.is_some_and(|who| who.eq_ignore_ascii_case(name));
    let items: Vec<i64> = data
        .tickets
        .iter()
        .filter(|ticket| theirs(ticket.assigned_to.as_deref()))
        .filter(|ticket| {
            let open = !matches!(
                super::board::category_of(&data.states, &ticket.work_item_type, &ticket.state),
                crate::model::StateCategory::Completed | crate::model::StateCategory::Removed
            );
            open || signals
                .of(ticket.key.id)
                .and_then(|signal| signal.finished_at)
                .is_some_and(|at| at >= since)
        })
        .map(|ticket| ticket.key.id)
        .collect();
    let changes = changes(data, since)
        .into_iter()
        .filter(|change| items.contains(&change.item) || theirs(change.by.as_deref()))
        .collect();
    Person {
        person: name.to_owned(),
        items,
        attention: attention
            .into_iter()
            .filter(|entry| entry.person.eq_ignore_ascii_case(name))
            .collect(),
        changes,
        since: since.to_rfc3339(),
        load: None,
    }
}
