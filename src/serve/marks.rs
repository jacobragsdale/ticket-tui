//! `POST /api/marks` and the board's own marks: acknowledging a reason a work
//! item or a person is on the Attention list, snoozing one, and marking work
//! new to me as seen. Marks are this machine's, kept in `local_marks`, which no
//! pull and no schema rebuild clears, and never sent to Azure DevOps.

use serde::Deserialize;

use super::Shared;
use super::attention::{self, Rules};
use crate::db::SqliteTicketRepository;
use crate::model::Mark;
use crate::timestamp::Timestamp;

#[derive(Clone, Debug, Deserialize)]
pub struct MarkBody {
    /// A work item's id, or `person:NAME`.
    pub subject: String,
    /// `ack`, `snooze`, `seen` or `mute`.
    pub kind: String,
    /// The attention reason an `ack` is for.
    #[serde(default)]
    pub reason: Option<String>,
    /// When a snooze ends, RFC 3339; none snoozes until something happens.
    #[serde(default)]
    pub until: Option<String>,
    /// Take the mark off instead.
    #[serde(default)]
    pub clear: bool,
}

/// Why a mark was refused.
pub type Refusal = (u16, &'static str, String);

/// Sets or clears one mark, on disk and on the board.
pub fn apply(shared: &Shared, body: &MarkBody) -> Result<(), Refusal> {
    if !matches!(body.kind.as_str(), "ack" | "snooze" | "seen" | "mute") {
        return Err((
            422,
            "The mark is not one the board keeps",
            format!("kind {:?}", body.kind),
        ));
    }
    if body.kind == "ack" && body.reason.is_none() {
        return Err((
            422,
            "An acknowledgement names its reason",
            "give reason".into(),
        ));
    }
    let mark = Mark {
        subject: body.subject.clone(),
        kind: body.kind.clone(),
        reason: body.reason.clone().unwrap_or_default(),
        until: body.until.clone(),
        created_at: Timestamp::now().to_rfc3339(),
    };
    store(shared, &[mark], body.clear)
        .map_err(|error| (500, "The mark was not saved", format!("{error:#}")))
}

pub(super) fn store(shared: &Shared, marks: &[Mark], clear: bool) -> anyhow::Result<()> {
    let mut repository = SqliteTicketRepository::open_existing(&shared.database)?;
    for mark in marks {
        if clear {
            let reason = (!mark.reason.is_empty()).then_some(mark.reason.as_str());
            repository.clear_marks(&mark.subject, &mark.kind, reason)?;
        } else {
            repository.set_mark(mark)?;
        }
    }
    let marks = marks.to_vec();
    shared.board.write().expect("board").update(|data| {
        for mark in marks {
            data.marks.retain(|held| {
                !(held.subject == mark.subject
                    && held.kind == mark.kind
                    && held.reason == mark.reason)
            });
            if !clear {
                data.marks.push(mark);
            }
        }
    });
    Ok(())
}

/// Acting on a work item from the board — an edit, a comment — acknowledges
/// every reason it is on the Attention list for and marks it seen, so a queue
/// clears itself without a second step.
pub fn acted(shared: &Shared, id: i64) {
    let now = Timestamp::now();
    let reasons = {
        let board = shared.board.read().expect("board");
        let roster = super::http::roster(shared, &board.data);
        let entries = attention::attention(
            &board.data,
            &board.signals,
            &Rules {
                wip_limit: shared.settings.wip_limit,
                roster: &roster,
                now,
            },
        );
        attention::open_reasons(&entries, id)
    };
    let subject = id.to_string();
    let mut marks: Vec<Mark> = reasons
        .into_iter()
        .map(|reason| Mark {
            subject: subject.clone(),
            kind: "ack".into(),
            reason: reason.into(),
            until: None,
            created_at: now.to_rfc3339(),
        })
        .collect();
    marks.push(Mark {
        subject,
        kind: "seen".into(),
        reason: String::new(),
        until: None,
        created_at: now.to_rfc3339(),
    });
    if let Err(error) = store(shared, &marks, false) {
        shared.notify(
            "error",
            format!("#{id} not marked as handled: {error:#}"),
            Some(id),
        );
    }
}
