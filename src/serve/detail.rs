//! `GET /api/items/{id}`: one work item as the detail panel reads it.
//!
//! Comments and history are read lazily, as the TUI reads them when its
//! selection settles: a work item whose stored details are behind its
//! revision answers with what is stored, says `detailsLoading`, and asks the
//! sync worker for the rest. The row's `detailsRev` moves when they land, so
//! the page knows to ask again.

use serde::Serialize;

use super::board::{RowJson, category_of, key_of};
use super::{Command, Shared};
use crate::model::{ArtifactKind, TicketKey};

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
    let pull_requests = row
        .pull_requests
        .iter()
        .filter_map(|pr| data.pull_requests.iter().find(|request| request.id == *pr))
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
        row,
    };
    drop(board);
    if details_loading {
        shared.send(Command::Details(id));
    }
    Some(detail)
}
