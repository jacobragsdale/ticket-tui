//! `GET`, `PUT` and `DELETE /api/views`: the saved views, which the TUI reads
//! from the same table (`local_views`). A body is the TUI's view — query, sort,
//! columns, density — with the board's own choices under `web`: layout,
//! grouping, order, fields, density, how long finished work stays, highlight
//! rules, and whether the view is pinned in the sidebar. Writing a view keeps
//! whatever the other side stored in it.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Shared;
use super::query::{self, QueryRequest};
use crate::db::SqliteTicketRepository;

#[derive(Clone, Debug, Serialize)]
pub struct ViewJson {
    pub name: String,
    pub query: String,
    /// The board's choices, or `null` for a view only the TUI has saved.
    pub web: Value,
    pub pinned: bool,
    /// How many open work items the view lists now, for the sidebar.
    pub count: usize,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ViewBody {
    pub query: String,
    #[serde(default)]
    pub web: Value,
}

/// Every view with what it lists now.
#[must_use]
pub fn list(shared: &Shared) -> Vec<ViewJson> {
    let board = shared.board.read().expect("board");
    let context = board.match_context();
    board
        .data
        .views
        .iter()
        .map(|(name, body)| {
            let query_text = body["query"].as_str().unwrap_or_default().to_owned();
            let count = query::run(
                &board.data.tickets,
                &board.documents,
                &board.data.states,
                &QueryRequest {
                    query: query_text.clone(),
                    show_finished: false,
                    highlights: Vec::new(),
                },
                &context,
            )
            .ids
            .len();
            ViewJson {
                name: name.clone(),
                query: query_text,
                pinned: body["web"]["pinned"].as_bool().unwrap_or(false),
                web: listed_web(body.get("web")),
                count,
            }
        })
        .collect()
}

/// A view's `web` part as the list answers it: as stored, with `columns`
/// and `summary` null when the board never set them, or `null` for a view
/// only the TUI has saved.
fn listed_web(web: Option<&Value>) -> Value {
    match web {
        Some(Value::Object(fields)) => {
            let mut fields = fields.clone();
            for key in ["columns", "summary"] {
                fields.entry(key).or_insert(Value::Null);
            }
            Value::Object(fields)
        }
        Some(other) => other.clone(),
        None => Value::Null,
    }
}

/// Saves one view, over whatever its body held.
pub fn put(shared: &Shared, name: &str, view: &ViewBody) -> anyhow::Result<()> {
    let name = name.trim();
    anyhow::ensure!(!name.is_empty(), "a view needs a name");
    let repository = SqliteTicketRepository::open_existing(&shared.database)?;
    let existing = repository
        .load_views()?
        .into_iter()
        .find(|(stored, _)| stored == name)
        .map(|(_, body)| body);
    let mut body = existing
        .and_then(|body| body.as_object().cloned())
        .unwrap_or_default();
    body.insert("name".into(), Value::String(name.to_owned()));
    body.insert("query".into(), Value::String(view.query.clone()));
    if !view.web.is_null() {
        body.insert("web".into(), view.web.clone());
    }
    repository.upsert_view(name, &Value::Object(body))?;
    let views = repository.load_views()?;
    shared
        .board
        .write()
        .expect("board")
        .update(|data| data.views = views);
    Ok(())
}

pub fn delete(shared: &Shared, name: &str) -> anyhow::Result<()> {
    let repository = SqliteTicketRepository::open_existing(&shared.database)?;
    repository.delete_view(name)?;
    let views = repository.load_views()?;
    shared
        .board
        .write()
        .expect("board")
        .update(|data| data.views = views);
    Ok(())
}
