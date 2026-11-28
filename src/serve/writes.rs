//! The board's writes: one field of one work item, the same field of many, a
//! comment, and a new work item. Each goes the way the TUI's does: a field
//! edit lands on the board at once and goes to Azure DevOps behind that, with
//! a revision test; a refusal puts the field back and says what was put back.
//! A comment and a creation are not optimistic, as in the TUI: they appear
//! when Azure DevOps has answered.
//!
//! Every edit answers with what undoes it — the field and the value it held —
//! so the page's undo is one more edit, refused like any other if somebody
//! moved the work item since.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::board::{RowJson, key_of};
use super::{Command, Shared};
use crate::edit::{self, FieldEdit};
use crate::markdown;
use crate::model::Ticket;

/// The fields the board edits, as the page names them.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Field {
    State,
    Title,
    Assignee,
    Priority,
    Tags,
    Iteration,
    Area,
    Description,
    AcceptanceCriteria,
}

#[derive(Clone, Debug, Deserialize)]
pub struct EditBody {
    pub field: Field,
    /// The new value as text: a priority as its number, tags as `a; b`, a
    /// description as Markdown. `null` clears a field that can be empty.
    pub value: Option<String>,
    /// The revision the page's copy carried, for the revision test.
    pub rev: i64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct BulkBody {
    pub ids: Vec<i64>,
    pub field: Field,
    pub value: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Undo {
    pub id: i64,
    pub field: Field,
    pub value: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct EditResult {
    pub rows: Vec<RowJson>,
    pub undo: Vec<Undo>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct CommentBody {
    pub text: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateBody {
    #[serde(rename = "type")]
    pub work_item_type: String,
    pub title: String,
    pub assignee: Option<String>,
    pub iteration: Option<String>,
    pub area: Option<String>,
    pub priority: Option<i64>,
    pub tags: Option<String>,
    pub parent: Option<i64>,
}

/// Why a write was refused before it was sent.
#[derive(Debug)]
pub struct Refused {
    pub status: u16,
    pub kind: &'static str,
    pub title: &'static str,
    pub detail: String,
}

fn refused(
    status: u16,
    kind: &'static str,
    title: &'static str,
    detail: impl Into<String>,
) -> Refused {
    Refused {
        status,
        kind,
        title,
        detail: detail.into(),
    }
}

/// The value a field holds on a ticket, as the page writes it.
#[must_use]
pub fn value_of(ticket: &Ticket, field: Field) -> Option<String> {
    match field {
        Field::State => Some(ticket.state.clone()),
        Field::Title => Some(ticket.title.clone()),
        Field::Assignee => ticket.assigned_to.clone(),
        Field::Priority => ticket.priority.map(|p| p.to_string()),
        Field::Tags => (!ticket.tags.is_empty()).then(|| ticket.tags.join("; ")),
        Field::Iteration => Some(ticket.iteration_path.clone()),
        Field::Area => Some(ticket.area_path.clone()),
        Field::Description => Some(markdown::html_to_markdown(&ticket.description_html)),
        Field::AcceptanceCriteria => {
            Some(markdown::html_to_markdown(&ticket.acceptance_criteria_html))
        }
    }
}

/// The edit a field and value ask for, or why it cannot be made.
fn field_edit(shared: &Shared, field: Field, value: Option<&str>) -> Result<FieldEdit, Refused> {
    let value = value.map(str::trim);
    let needed = |name: &str| {
        value.filter(|v| !v.is_empty()).ok_or_else(|| {
            refused(
                422,
                "invalid-request",
                "The value is required",
                format!("{name} cannot be empty"),
            )
        })
    };
    Ok(match field {
        Field::State => FieldEdit::state(needed("State")?),
        Field::Title => FieldEdit::title(needed("Title")?),
        Field::Iteration => FieldEdit::iteration(needed("Iteration")?),
        Field::Area => FieldEdit::area(needed("Area")?),
        Field::Tags => FieldEdit::tags(&edit::normalize_tags(value.unwrap_or_default())),
        Field::Priority => match value.filter(|v| !v.is_empty()) {
            None => FieldEdit::clear_priority(),
            Some(text) => FieldEdit::priority(text.parse().map_err(|_| {
                refused(
                    422,
                    "invalid-request",
                    "A priority is a number",
                    format!("{text:?} is not one"),
                )
            })?),
        },
        Field::Assignee => match value.filter(|v| !v.is_empty()) {
            None => FieldEdit::unassign(),
            Some(name) => {
                let board = shared.board.read().expect("board");
                let unique = board
                    .data
                    .identity_addresses
                    .iter()
                    .find(|(display, _)| display.eq_ignore_ascii_case(name))
                    .map(|(_, address)| address.clone());
                FieldEdit::assignee(name, unique.as_deref())
            }
        },
        Field::Description => {
            FieldEdit::description(&markdown::markdown_to_html(value.unwrap_or_default()))
        }
        Field::AcceptanceCriteria => {
            FieldEdit::acceptance_criteria(&markdown::markdown_to_html(value.unwrap_or_default()))
        }
    })
}

/// Edits one work item: on the board at once, to Azure DevOps behind it.
pub fn edit_one(shared: &Shared, id: i64, body: &EditBody) -> Result<EditResult, Refused> {
    if !shared.online {
        return Err(offline());
    }
    let edit = field_edit(shared, body.field, body.value.as_deref())?;
    let (row, undo) = apply(shared, id, body.field, &edit, Some(body.rev))?;
    Ok(EditResult {
        rows: row.into_iter().collect(),
        undo: undo.into_iter().collect(),
    })
}

/// Makes the same edit to many work items, each against the revision the
/// board holds for it.
pub fn edit_many(shared: &Shared, body: &BulkBody) -> Result<EditResult, Refused> {
    if !shared.online {
        return Err(offline());
    }
    let edit = field_edit(shared, body.field, body.value.as_deref())?;
    let mut result = EditResult {
        rows: Vec::new(),
        undo: Vec::new(),
    };
    for id in &body.ids {
        let (row, undo) = apply(shared, *id, body.field, &edit, None)?;
        result.rows.extend(row);
        result.undo.extend(undo);
    }
    Ok(result)
}

fn offline() -> Refused {
    refused(
        409,
        "offline",
        "This board is offline",
        "the server has no Azure DevOps project to write to; start it with one, or with --demo",
    )
}

/// Applies an edit to the board and hands it to the coordinator. A work item
/// already carrying the value is passed over, as in the TUI.
fn apply(
    shared: &Shared,
    id: i64,
    field: Field,
    edit: &FieldEdit,
    rev: Option<i64>,
) -> Result<(Option<RowJson>, Option<Undo>), Refused> {
    let mut board = shared.board.write().expect("board");
    let ticket = board.ticket(id).cloned().ok_or_else(|| {
        refused(
            404,
            "not-found",
            "No such work item",
            format!("#{id} is not in this database"),
        )
    })?;
    let mut after = ticket.clone();
    edit.apply(&mut after);
    if after == ticket {
        return Ok((None, None));
    }
    let expected = rev.unwrap_or(ticket.revision);
    let before = value_of(&ticket, field);
    board.update(|data| {
        if let Some(stored) = data.tickets.iter_mut().find(|t| t.key.id == id) {
            *stored = after.clone();
        }
    });
    let row = board.row(id).cloned();
    let key = key_of(&board.data, id);
    drop(board);
    shared.send(Command::Edit {
        key,
        expected_revision: expected,
        edit: edit.clone(),
        before: Box::new(ticket),
        then: Vec::new(),
    });
    Ok((
        row,
        Some(Undo {
            id,
            field,
            value: before,
        }),
    ))
}

#[derive(Clone, Debug, Serialize)]
pub struct StartResult {
    pub rows: Vec<RowJson>,
    pub undo: Vec<Undo>,
    /// The branch the work goes on, as the TUI names it: `{id}-{slug}`.
    pub branch: String,
}

/// Starts work on one item: assigns it to me and, while it is still to do,
/// moves it to its type's first in-progress state, both on the board at once.
/// The two go to Azure DevOps one after the other, the second tested against
/// the revision the first left. Answers with the branch name to copy.
pub fn start(shared: &Shared, id: i64) -> Result<StartResult, Refused> {
    if !shared.online {
        return Err(offline());
    }
    let (me, ticket, doing) = {
        let board = shared.board.read().expect("board");
        let ticket = board.ticket(id).cloned().ok_or_else(|| {
            refused(
                404,
                "not-found",
                "No such work item",
                format!("#{id} is not in this database"),
            )
        })?;
        let to_do =
            super::board::category_of(&board.data.states, &ticket.work_item_type, &ticket.state)
                == crate::model::StateCategory::Proposed;
        let doing = board
            .data
            .states
            .states_for(&ticket.work_item_type)
            .iter()
            .find(|option| option.category == crate::model::StateCategory::InProgress)
            .map(|option| option.name.clone())
            .filter(|_| to_do);
        (board.data.me.clone(), ticket, doing)
    };
    let me = me.ok_or_else(|| {
        refused(
            409,
            "no-identity",
            "Nobody is signed in",
            "the board does not know who you are to assign it to",
        )
    })?;
    let mut edits: Vec<(Field, FieldEdit)> = Vec::new();
    if !ticket
        .assigned_to
        .as_deref()
        .is_some_and(|held| held.eq_ignore_ascii_case(&me))
    {
        edits.push((
            Field::Assignee,
            field_edit(shared, Field::Assignee, Some(&me))?,
        ));
    }
    if let Some(state) = doing {
        edits.push((Field::State, FieldEdit::state(&state)));
    }
    let branch = crate::app::work_items::branch_name(id, &ticket.title);
    if edits.is_empty() {
        return Ok(StartResult {
            rows: Vec::new(),
            undo: Vec::new(),
            branch,
        });
    }
    let mut after = ticket.clone();
    for (_, edit) in &edits {
        edit.apply(&mut after);
    }
    let undo: Vec<Undo> = edits
        .iter()
        .map(|(field, _)| Undo {
            id,
            field: *field,
            value: value_of(&ticket, *field),
        })
        .collect();
    let mut board = shared.board.write().expect("board");
    board.update(|data| {
        if let Some(stored) = data.tickets.iter_mut().find(|t| t.key.id == id) {
            *stored = after.clone();
        }
    });
    let row = board.row(id).cloned();
    let key = key_of(&board.data, id);
    drop(board);
    let mut chain = edits.into_iter().map(|(_, edit)| edit);
    let first = chain.next().expect("one edit at least");
    shared.send(Command::Edit {
        key,
        expected_revision: ticket.revision,
        edit: first,
        before: Box::new(ticket),
        then: chain.collect(),
    });
    Ok(StartResult {
        rows: row.into_iter().collect(),
        undo,
        branch,
    })
}

/// Queues a comment.
pub fn comment(shared: &Shared, id: i64, body: &CommentBody) -> Result<(), Refused> {
    if !shared.online {
        return Err(offline());
    }
    if body.text.trim().is_empty() {
        return Err(refused(
            422,
            "invalid-request",
            "A comment needs text",
            "the comment is empty",
        ));
    }
    let key = {
        let board = shared.board.read().expect("board");
        if board.ticket(id).is_none() {
            return Err(refused(
                404,
                "not-found",
                "No such work item",
                format!("#{id}"),
            ));
        }
        key_of(&board.data, id)
    };
    shared.send(Command::Comment {
        key,
        text: body.text.clone(),
    });
    Ok(())
}

/// Queues a new work item.
pub fn create(shared: &Shared, body: &CreateBody) -> Result<(), Refused> {
    if !shared.online {
        return Err(offline());
    }
    let title = body.title.trim();
    if title.is_empty() {
        return Err(refused(
            422,
            "invalid-request",
            "A work item needs a title",
            "the title is empty",
        ));
    }
    let mut patch = vec![edit::set_field(edit::TITLE_FIELD, title)];
    let text = |value: &Option<String>| {
        value
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_owned)
    };
    if let Some(name) = text(&body.assignee) {
        let board = shared.board.read().expect("board");
        let address = board
            .data
            .identity_addresses
            .iter()
            .find(|(display, _)| display.eq_ignore_ascii_case(&name))
            .map_or(name.clone(), |(_, address)| address.clone());
        patch.push(edit::set_field("System.AssignedTo", address));
    }
    if let Some(path) = text(&body.iteration) {
        patch.push(edit::set_field("System.IterationPath", path));
    }
    if let Some(path) = text(&body.area) {
        patch.push(edit::set_field("System.AreaPath", path));
    }
    if let Some(priority) = body.priority {
        patch.push(edit::set_field("Microsoft.VSTS.Common.Priority", priority));
    }
    if let Some(tags) = text(&body.tags) {
        patch.push(edit::set_field("System.Tags", edit::normalize_tags(&tags)));
    }
    shared.send(Command::Create {
        work_item_type: body.work_item_type.clone(),
        patch,
        parent: body.parent,
    });
    Ok(())
}

/// What a write's answer carries when it is not refused: nothing for a queued
/// comment or creation.
#[must_use]
pub fn accepted() -> Value {
    Value::Null
}
