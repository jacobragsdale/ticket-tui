//! `GET /api/items/{id}`: one work item as the detail panel reads it.
//!
//! Comments and history are read lazily, as the TUI reads them when its
//! selection settles: a work item whose stored details are behind its
//! revision answers with what is stored, says `detailsLoading`, and asks the
//! sync worker for the rest. The row's `detailsRev` moves when they land, so
//! the page knows to ask again.

use std::collections::BTreeMap;

use serde::Serialize;

use super::board::{RowJson, category_of, key_of};
use super::{Command, Shared};
use crate::model::{ArtifactKind, Revision, TicketKey};
use crate::timestamp::Timestamp;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemDetail {
    pub row: RowJson,
    pub description: String,
    pub acceptance_criteria: String,
    /// Both as the Markdown an edit starts from, which goes back as HTML.
    pub description_markdown: String,
    pub acceptance_criteria_markdown: String,
    pub details_loading: bool,
    pub comments: Vec<CommentJson>,
    pub history: Vec<ChangeJson>,
    pub ancestors: Vec<ItemRef>,
    pub children: Vec<ItemRef>,
    pub pull_requests: Vec<PullRequestRef>,
    pub branches: Vec<BranchRef>,
    /// Every state it has been in, oldest first, from the revisions feed.
    pub transitions: Vec<Transition>,
    /// The days of the last sixty with a meaningful event on it, oldest
    /// first; days with none are left out.
    pub activity: Vec<ActivityDay>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Transition {
    pub state: String,
    pub category: &'static str,
    pub from: String,
    /// None for the state it is in now.
    pub to: Option<String>,
    /// Working days in the state, to `to` or to now.
    pub days: u32,
}

#[derive(Clone, Debug, Serialize)]
pub struct ActivityDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    pub events: usize,
}

/// Calendar days of activity the detail carries.
const ACTIVITY_DAYS: i64 = 60;

/// The states `ticket` has been in, from its revisions in order: a new entry
/// wherever the state differs from the one before, the last running to now.
/// A state the rows hold that the feed has not caught up with yet is the
/// last entry, from when the work item last changed; with no revision read
/// at all, its state is the one entry, from when it was created. A revision
/// that names no state keeps the one before it.
fn transitions(
    states: &crate::model::StateCatalog,
    ticket: &crate::model::Ticket,
    revisions: &[&Revision],
    now: Timestamp,
) -> Vec<Transition> {
    let mut entered: Vec<(String, Timestamp)> = Vec::new();
    for revision in revisions {
        let state = revision
            .state
            .as_deref()
            .or_else(|| entered.last().map(|(last, _)| last.as_str()))
            .unwrap_or(&ticket.state)
            .to_owned();
        let state = state.as_str();
        if entered
            .last()
            .is_none_or(|(last, _)| !last.eq_ignore_ascii_case(state))
        {
            entered.push((state.to_owned(), revision.changed_at));
        }
    }
    match entered.last() {
        None => entered.push((ticket.state.clone(), ticket.created_at)),
        Some((last, at)) if !last.eq_ignore_ascii_case(&ticket.state) => {
            let at = (*at).max(ticket.changed_at);
            entered.push((ticket.state.clone(), at));
        }
        Some(_) => {}
    }
    let mut out = Vec::with_capacity(entered.len());
    for (index, (state, from)) in entered.iter().enumerate() {
        let to = entered.get(index + 1).map(|(_, at)| *at);
        out.push(Transition {
            category: category_of(states, &ticket.work_item_type, state).as_str(),
            state: state.clone(),
            from: from.to_rfc3339(),
            to: to.map(Timestamp::to_rfc3339),
            days: crate::signals::working_days(from.local_date(), to.unwrap_or(now).local_date()),
        });
    }
    out
}

/// The meaningful events on the work item in the last sixty days, a day at
/// a time: what quiet counts from (a state move, a comment, a person's
/// reassignment), and its pull requests opening and closing.
fn activity(
    revisions: &[&Revision],
    pull_requests: &[&crate::model::PullRequest],
    now: Timestamp,
) -> Vec<ActivityDay> {
    let today = now.local_date();
    let first = today - time::Duration::days(ACTIVITY_DAYS - 1);
    let mut days: BTreeMap<time::Date, usize> = BTreeMap::new();
    let mut note = |at: Timestamp| {
        let day = at.local_date();
        if day >= first && day <= today {
            *days.entry(day).or_default() += 1;
        }
    };
    let mut previous: Option<&Revision> = None;
    for revision in revisions {
        if crate::signals::meaningful(previous, revision) {
            note(revision.changed_at);
        }
        previous = Some(revision);
    }
    for request in pull_requests {
        for at in [request.created_at, request.closed_at]
            .into_iter()
            .flatten()
        {
            note(at);
        }
    }
    days.into_iter()
        .map(|(day, events)| ActivityDay {
            date: day.to_string(),
            events,
        })
        .collect()
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentJson {
    pub id: i64,
    pub author: Option<String>,
    pub created_at: String,
    pub text: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeJson {
    pub revision: i64,
    pub changed_at: String,
    pub changed_by: Option<String>,
    pub field: String,
    pub old_value: Option<String>,
    pub new_value: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ItemRef {
    pub id: i64,
    pub title: String,
    #[serde(rename = "type")]
    pub work_item_type: String,
    pub state: String,
    pub category: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestRef {
    pub id: i64,
    pub repo: String,
    pub title: String,
    pub status: &'static str,
    pub draft: bool,
    pub url: String,
    pub created_by: String,
    pub votes: Vec<VoteJson>,
    pub build: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct VoteJson {
    pub name: String,
    pub vote: i8,
    pub required: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct BranchRef {
    pub repo: String,
    pub name: String,
}

#[must_use]
pub fn item_detail(shared: &Shared, id: i64) -> Option<ItemDetail> {
    let board = shared.board.read().expect("board");
    let row = board.row(id)?.clone();
    let ticket = board.ticket(id)?;
    let data = &board.data;
    let key = key_of(data, id);
    let details_loading = shared.online && ticket.details_rev < ticket.revision;
    let reference = |key: &TicketKey| {
        board.ticket(key.id).map(|other| ItemRef {
            id: other.key.id,
            title: other.title.clone(),
            work_item_type: other.work_item_type.clone(),
            state: other.state.clone(),
            category: category_of(&data.states, &other.work_item_type, &other.state).as_str(),
        })
    };
    let family = data.graph.family(&key);
    let repo_name = |repo_id: &str| {
        data.repos
            .iter()
            .find(|repo| repo.id == repo_id)
            .map_or_else(|| repo_id.to_owned(), |repo| repo.name.clone())
    };
    let linked: Vec<&crate::model::PullRequest> = row
        .pull_requests
        .iter()
        .filter_map(|pr| data.pull_requests.iter().find(|request| request.id == *pr))
        .collect();
    let mut revisions: Vec<&Revision> = data
        .revisions
        .iter()
        .filter(|revision| revision.work_item == id)
        .collect();
    revisions.sort_by_key(|revision| revision.revision);
    let now = Timestamp::now();
    let pull_requests = linked
        .iter()
        .map(|request| PullRequestRef {
            id: request.id,
            repo: repo_name(&request.repo_id),
            title: request.title.clone(),
            status: request.status.as_str(),
            draft: request.is_draft,
            url: request.url.clone(),
            created_by: request.created_by.display_name.clone(),
            votes: request
                .reviewers
                .iter()
                .map(|reviewer| VoteJson {
                    name: reviewer.display_name.clone(),
                    vote: reviewer.vote,
                    required: reviewer.is_required,
                })
                .collect(),
            build: request.build.as_ref().map(|build| build.status.clone()),
        })
        .collect();
    let branches = data
        .graph
        .artifacts_for(&key)
        .into_iter()
        .filter_map(|link| match &link.kind {
            ArtifactKind::Branch { repo_id, name } => Some(BranchRef {
                repo: repo_name(repo_id),
                name: name.clone(),
            }),
            _ => None,
        })
        .collect();
    let detail = ItemDetail {
        description: ticket.description.clone(),
        acceptance_criteria: ticket.acceptance_criteria.clone(),
        description_markdown: crate::markdown::html_to_markdown(&ticket.description_html),
        acceptance_criteria_markdown: crate::markdown::html_to_markdown(
            &ticket.acceptance_criteria_html,
        ),
        details_loading,
        comments: data
            .graph
            .comments_for(&key)
            .into_iter()
            .map(|comment| CommentJson {
                id: comment.comment_id,
                author: comment.author.clone(),
                created_at: comment.created_at.to_rfc3339(),
                text: comment.text.clone(),
            })
            .collect(),
        history: data
            .graph
            .history_for(&key)
            .into_iter()
            .map(|change| ChangeJson {
                revision: change.revision,
                changed_at: change.changed_at.to_rfc3339(),
                changed_by: change.changed_by.clone(),
                field: change.field_name.clone(),
                old_value: change.old_value.clone(),
                new_value: change.new_value.clone(),
            })
            .collect(),
        ancestors: family.ancestors.iter().filter_map(reference).collect(),
        children: family.children.iter().filter_map(reference).collect(),
        pull_requests,
        branches,
        transitions: transitions(&data.states, ticket, &revisions, now),
        activity: activity(&revisions, &linked, now),
        row,
    };
    drop(board);
    if details_loading {
        shared.send(Command::Details(id));
    }
    Some(detail)
}
