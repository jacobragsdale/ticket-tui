//! `serve --demo`: a sync worker whose Azure DevOps is the database itself.
//!
//! The synthetic team database (`scripts/seed_team_db.py`) has no project
//! behind it, so without this every edit on the board would be refused as
//! offline. Here every write is taken as Azure DevOps would take it — the
//! revision test checked, the revision moved on, the changed date set — and
//! answered with the stored copy, which the worker writes back exactly as it
//! writes Azure DevOps's answer. Nothing leaves the machine. A demo never
//! pulls: there is nothing to pull from.

use std::path::PathBuf;

use anyhow::{Result, anyhow, bail};
use serde_json::Value;

use crate::azure::{RequestRejected, SyncBatch};
use crate::db::{self, SqliteTicketRepository};
use crate::model::{
    ArtifactLink, CommentRecord, RelationKind, RelationRecord, StateOption, StoredWorkItem, Ticket,
    TicketKey, WorkItemDetails,
};
use crate::sync::{SourceConnector, WorkItemSource};
use crate::timestamp::Timestamp;

/// Connects to the database at `path` as if it were the project.
#[derive(Debug)]
pub struct DemoConnector {
    path: PathBuf,
}

impl DemoConnector {
    #[must_use]
    pub const fn new(path: PathBuf) -> Self {
        Self { path }
    }
}

impl SourceConnector for DemoConnector {
    fn connect(&mut self) -> Result<Box<dyn WorkItemSource>> {
        Ok(Box::new(DemoSource {
            repository: SqliteTicketRepository::open_existing(&self.path)?,
        }))
    }
}

struct DemoSource {
    repository: SqliteTicketRepository,
}

impl DemoSource {
    fn stored(&self, id: i64) -> Result<StoredWorkItem> {
        let ticket = self
            .repository
            .load_all()?
            .into_iter()
            .find(|ticket| ticket.key.id == id)
            .ok_or_else(|| anyhow!("TF401232: work item {id} does not exist"))?;
        let graph = self.repository.load_graph()?;
        let relations: Vec<RelationRecord> = graph
            .relations
            .iter()
            .filter(|relation| relation.from.id == id)
            .cloned()
            .collect();
        let artifacts: Vec<ArtifactLink> = graph
            .artifacts
            .iter()
            .filter(|link| link.work_item.id == id)
            .cloned()
            .collect();
        Ok((ticket, relations, artifacts))
    }

    fn organization(&self) -> String {
        self.repository
            .meta(db::ORGANIZATION_KEY)
            .ok()
            .flatten()
            .unwrap_or_else(|| "demo".into())
    }
}

/// Applies one JSON Patch operation on `/fields/...` to a ticket.
fn apply_field(ticket: &mut Ticket, field: &str, value: Option<&Value>) {
    let text = value
        .and_then(Value::as_str)
        .map(str::to_owned)
        .or_else(|| value.filter(|v| !v.is_null()).map(Value::to_string));
    match field {
        "System.Title" => ticket.title = text.unwrap_or_default(),
        "System.State" => ticket.state = text.unwrap_or_default(),
        "System.AssignedTo" => {
            // An address is written as the name it belongs to, as Azure DevOps
            // answers with the display name.
            ticket.assigned_to = text.map(|name| display_name_of(&name));
        }
        "Microsoft.VSTS.Common.Priority" => {
            ticket.priority = value
                .and_then(Value::as_i64)
                .or_else(|| text.and_then(|t| t.parse().ok()));
        }
        "System.Tags" => {
            ticket.tags = text
                .unwrap_or_default()
                .split(';')
                .map(str::trim)
                .filter(|tag| !tag.is_empty())
                .map(str::to_owned)
                .collect();
        }
        "System.IterationPath" => ticket.iteration_path = text.unwrap_or_default(),
        "System.AreaPath" => ticket.area_path = text.unwrap_or_default(),
        "System.Description" => {
            let html = text.unwrap_or_default();
            ticket.description = crate::html::html_to_text(&html);
            ticket.description_html = html;
        }
        "Microsoft.VSTS.Common.AcceptanceCriteria" => {
            let html = text.unwrap_or_default();
            ticket.acceptance_criteria = crate::html::html_to_text(&html);
            ticket.acceptance_criteria_html = html;
        }
        _ => {}
    }
}

/// `avery.chen@example.com` as `Avery Chen`, the way the seeded identities
/// spell an address; anything else as it is.
fn display_name_of(name: &str) -> String {
    let Some((local, _)) = name.split_once('@') else {
        return name.to_owned();
    };
    local
        .split('.')
        .map(|part| {
            let mut chars = part.chars();
            chars
                .next()
                .map(|first| first.to_uppercase().collect::<String>() + chars.as_str())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

impl WorkItemSource for DemoSource {
    fn pull(&self) -> Result<SyncBatch> {
        bail!("a demo pulls from nothing")
    }

    fn pull_changed_since(&self, _watermark: Timestamp) -> Result<SyncBatch> {
        bail!("a demo pulls from nothing")
    }

    fn list_ids(&self) -> Result<Vec<i64>> {
        Ok(self.repository.stored_ids()?.into_iter().collect())
    }

    fn display_name(&self) -> Result<Option<String>> {
        self.repository.meta(db::ME_DISPLAY_NAME_KEY)
    }

    fn patch_work_item(&self, id: i64, patch: &[Value]) -> Result<StoredWorkItem> {
        let (mut ticket, relations, artifacts) = self.stored(id)?;
        for operation in patch {
            let path = operation["path"].as_str().unwrap_or_default();
            let op = operation["op"].as_str().unwrap_or_default();
            if path == "/rev" && op == "test" {
                let expected = operation["value"].as_i64().unwrap_or_default();
                if expected != ticket.revision {
                    return Err(RequestRejected::new(
                        412,
                        format!("demo/_apis/wit/workitems/{id}"),
                        format!(
                            "VS403351: Test Operation for path /rev failed, value {} was not equal to test value {expected}.",
                            ticket.revision
                        ),
                    )
                    .into());
                }
            } else if let Some(field) = path.strip_prefix("/fields/") {
                apply_field(
                    &mut ticket,
                    field,
                    (op != "remove").then(|| &operation["value"]),
                );
            }
        }
        ticket.revision += 1;
        ticket.changed_at = Timestamp::now();
        Ok((ticket, relations, artifacts))
    }

    fn create_work_item(
        &self,
        work_item_type: &str,
        fields: &[Value],
        parent: Option<i64>,
    ) -> Result<StoredWorkItem> {
        let organization = self.organization();
        let tickets = self.repository.load_all()?;
        let id = tickets.iter().map(|t| t.key.id).max().unwrap_or(1000) + 1;
        let project = tickets
            .first()
            .map_or_else(|| "Demo".into(), |t| t.project.clone());
        let now = Timestamp::now();
        let mut ticket = Ticket {
            key: TicketKey {
                organization: organization.clone(),
                id,
            },
            project: project.clone(),
            revision: 1,
            work_item_type: work_item_type.to_owned(),
            title: String::new(),
            state: "To Do".into(),
            reason: None,
            assigned_to: None,
            priority: Some(2),
            area_path: project.clone(),
            iteration_path: project.clone(),
            tags: Vec::new(),
            description: String::new(),
            description_html: String::new(),
            acceptance_criteria: String::new(),
            acceptance_criteria_html: String::new(),
            created_at: now,
            changed_at: now,
            web_url: format!("https://dev.azure.com/{organization}/{project}/_workitems/edit/{id}"),
            details_rev: 1,
            planning: crate::model::Planning::default(),
        };
        for operation in fields {
            if let Some(field) = operation["path"]
                .as_str()
                .and_then(|p| p.strip_prefix("/fields/"))
            {
                apply_field(&mut ticket, field, Some(&operation["value"]));
            }
        }
        let relations = parent
            .map(|parent| {
                vec![RelationRecord {
                    from: ticket.key.clone(),
                    to: TicketKey {
                        organization: organization.clone(),
                        id: parent,
                    },
                    kind: RelationKind::Parent,
                }]
            })
            .unwrap_or_default();
        Ok((ticket, relations, Vec::new()))
    }

    fn work_item_type_states(&self, work_item_type: &str) -> Result<Vec<StateOption>> {
        Ok(self
            .repository
            .load_type_states()?
            .states_for(work_item_type)
            .to_vec())
    }

    fn fetch_details(&self, id: i64) -> Result<WorkItemDetails> {
        let graph = self.repository.load_graph()?;
        Ok(WorkItemDetails {
            comments: graph
                .comments
                .iter()
                .filter(|comment| comment.ticket.id == id)
                .cloned()
                .collect(),
            history: graph
                .history
                .iter()
                .filter(|change| change.ticket.id == id)
                .cloned()
                .collect(),
        })
    }

    fn post_comment(&self, id: i64, html: &str) -> Result<CommentRecord> {
        let graph = self.repository.load_graph()?;
        let next = graph
            .comments
            .iter()
            .map(|c| c.comment_id)
            .max()
            .unwrap_or(0)
            + 1;
        Ok(CommentRecord {
            ticket: TicketKey {
                organization: self.organization(),
                id,
            },
            comment_id: next,
            created_at: Timestamp::now(),
            author: self.display_name().ok().flatten(),
            text: crate::html::html_to_text(html),
            html: html.to_owned(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_reads_as_the_name_it_belongs_to() {
        assert_eq!(display_name_of("avery.chen@example.com"), "Avery Chen");
        assert_eq!(display_name_of("Blake Okoro"), "Blake Okoro");
    }
}
