use std::cmp::Ordering;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fmt;
use std::ops::{Deref, Range};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use crate::timestamp::Timestamp;

#[derive(Clone, Debug, Eq, Hash, PartialEq, Serialize, Deserialize)]
pub struct TicketKey {
    pub organization: String,
    pub id: i64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Ticket {
    pub key: TicketKey,
    pub project: String,
    pub revision: i64,
    pub work_item_type: String,
    pub title: String,
    pub state: String,
    pub reason: Option<String>,
    pub assigned_to: Option<String>,
    pub priority: Option<i64>,
    pub area_path: String,
    pub iteration_path: String,
    pub tags: Vec<String>,
    /// `System.Description` rendered as plain text: what the details pane
    /// draws and what an export carries.
    pub description: String,
    /// The same field as Azure DevOps stores it. The description is written in
    /// a rich-text editor, so an edit has to hand back HTML rather than the
    /// flattened reading of it.
    pub description_html: String,
    /// `Microsoft.VSTS.Common.AcceptanceCriteria` rendered as plain text, the
    /// way `description` is.
    pub acceptance_criteria: String,
    /// The same field as Azure DevOps stores it, for the same reason
    /// `description_html` is kept.
    pub acceptance_criteria_html: String,
    pub created_at: Timestamp,
    pub changed_at: Timestamp,
    pub web_url: String,
    /// The revision whose comments and history are stored for this work item,
    /// or `0` when none have ever been read. Anything below `revision` means
    /// the details on file are behind the work item and are fetched again.
    pub details_rev: i64,
    /// The dates and figures the web board's signals and sprint page read,
    /// which nothing else in the TUI draws.
    pub planning: Planning,
}

/// A mark only this machine keeps, on a work item (`subject` its id) or a
/// person (`person:NAME`): `ack` with the attention `reason` it acknowledges,
/// `snooze` until a date or new activity, `seen` for work new to me, `mute`.
/// Times are RFC 3339.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    pub subject: String,
    pub kind: String,
    pub reason: String,
    pub until: Option<String>,
    pub created_at: String,
}

/// One revision of a work item as the reporting-revisions feed reads it: the
/// fields the web board's signals follow, as they stood after that revision.
/// A field the revision left empty is `None`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Revision {
    pub work_item: i64,
    pub revision: i64,
    pub changed_at: Timestamp,
    pub changed_by: Option<String>,
    pub state: Option<String>,
    pub assigned_to: Option<String>,
    pub iteration: Option<String>,
    pub comment_count: Option<i64>,
}

/// One team member's capacity in one sprint, as the team's capacity settings
/// hold it: hours a day over every activity, and the days they are off.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct MemberCapacity {
    pub person: String,
    pub per_day: f64,
    /// Days off, each `[start, end]` as `YYYY-MM-DD`, both included.
    #[serde(default)]
    pub days_off: Vec<[String; 2]>,
}

/// One sprint's capacity: its path, dates, the team's days off, and each
/// member's capacity. Stored as JSON under `sync_meta`'s `team_capacity`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SprintCapacity {
    pub iteration: String,
    #[serde(default)]
    pub start: Option<String>,
    #[serde(default)]
    pub finish: Option<String>,
    #[serde(default)]
    pub team_days_off: Vec<[String; 2]>,
    #[serde(default)]
    pub members: Vec<MemberCapacity>,
}

/// One page of the reporting-revisions feed, and where the next starts.
#[derive(Clone, Debug, Default)]
pub struct RevisionsPage {
    pub revisions: Vec<Revision>,
    /// The continuation token to ask from next, which is also the feed's
    /// watermark: asked from the last page's, the feed answers only what is new.
    pub token: Option<String>,
    /// Whether this was the last page there is for now.
    pub last: bool,
}

/// The fields a work item carries for planning: when its state last moved and
/// when it was activated, resolved and closed, its hours, and its place in the
/// backlog. Every one is optional: a process template that has no such field
/// leaves it empty. Stored as one JSON column, `work_items.planning`.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub struct Planning {
    /// `Microsoft.VSTS.Common.StateChangeDate`, RFC 3339.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state_changed_at: Option<String>,
    /// `Microsoft.VSTS.Common.ActivatedDate`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activated_at: Option<String>,
    /// `Microsoft.VSTS.Common.ResolvedDate`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_at: Option<String>,
    /// `Microsoft.VSTS.Common.ClosedDate`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub closed_at: Option<String>,
    /// `Microsoft.VSTS.Scheduling.RemainingWork`, in hundredths of an hour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remaining_work: Option<i64>,
    /// `Microsoft.VSTS.Scheduling.CompletedWork`, in hundredths of an hour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_work: Option<i64>,
    /// `Microsoft.VSTS.Scheduling.OriginalEstimate`, in hundredths of an hour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_estimate: Option<i64>,
    /// `Microsoft.VSTS.Common.StackRank` or `BacklogPriority`, as the text
    /// Azure DevOps sent, which orders as a number.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stack_rank: Option<String>,
}

impl Planning {
    /// Hours, from the hundredths they are kept in.
    #[must_use]
    pub fn hours(hundredths: Option<i64>) -> Option<f64> {
        #[allow(clippy::cast_precision_loss)]
        hundredths.map(|value| value as f64 / 100.0)
    }
}

impl Ticket {
    /// A work item with the fields tests usually share already filled in.
    #[must_use]
    pub fn fixture(id: i64, title: impl Into<String>) -> Self {
        Self {
            key: TicketKey {
                organization: "demo".into(),
                id,
            },
            project: "atlas".into(),
            revision: 1,
            work_item_type: "Task".into(),
            title: title.into(),
            state: "Active".into(),
            reason: None,
            assigned_to: None,
            priority: None,
            area_path: "Atlas".into(),
            iteration_path: "Atlas\\Sprint 1".into(),
            tags: Vec::new(),
            description: String::new(),
            description_html: String::new(),
            acceptance_criteria: String::new(),
            acceptance_criteria_html: String::new(),
            created_at: Timestamp::parse("2026-01-01T00:00:00Z").expect("fixture timestamp"),
            changed_at: Timestamp::parse("2026-01-01T00:00:00Z").expect("fixture timestamp"),
            web_url: format!("https://dev.azure.com/demo/atlas/_workitems/edit/{id}"),
            details_rev: 0,
            planning: Planning::default(),
        }
    }

    #[must_use]
    pub fn searchable_text(&self) -> String {
        format!(
            "{} {} {} {} {} {} {} {}",
            self.key.id,
            self.title,
            self.assigned_to.as_deref().unwrap_or_default(),
            self.state,
            self.work_item_type,
            self.area_path,
            self.iteration_path,
            self.tags.join(" ")
        )
    }
}

/// The last segment of an area or iteration path: `demo\Sprint 1` -> `Sprint 1`.
///
/// Azure DevOps writes these paths with backslashes, but hand-written filters
/// and imported data use forward slashes, so both separate segments.
#[must_use]
pub fn path_leaf(path: &str) -> &str {
    path.rsplit(['\\', '/']).next().unwrap_or(path)
}

/// Azure DevOps echoes names and paths back with inconsistent casing and
/// spacing, so two of them are the same when they are the same after both.
#[must_use]
pub fn same_text(left: &str, right: &str) -> bool {
    left.trim()
        .chars()
        .flat_map(char::to_lowercase)
        .eq(right.trim().chars().flat_map(char::to_lowercase))
}

/// Where a work item state sits in the Azure DevOps state-category model.
///
/// Every process template (Agile, Basic, Scrum, CMMI) names its states
/// differently, so the raw string is mapped onto a shared category before it is
/// used for colouring or done/not-done decisions.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum StateCategory {
    Proposed,
    InProgress,
    Resolved,
    Completed,
    Removed,
    Unknown,
}

impl StateCategory {
    /// Classify a work item state name, ignoring case and surrounding space.
    #[must_use]
    pub fn of(state: &str) -> Self {
        match state.trim().to_ascii_lowercase().as_str() {
            "new" | "to do" | "proposed" | "approved" | "open" => Self::Proposed,
            "active" | "doing" | "in progress" | "committed" | "in review" => Self::InProgress,
            "resolved" | "ready for test" => Self::Resolved,
            "done" | "closed" | "completed" => Self::Completed,
            "removed" | "cut" | "rejected" => Self::Removed,
            _ => Self::Unknown,
        }
    }

    /// The category names Azure DevOps itself uses, in
    /// `/_apis/wit/workitemtypes/{type}/states` and in the database.
    #[must_use]
    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "proposed" => Self::Proposed,
            "inprogress" | "in progress" => Self::InProgress,
            "resolved" => Self::Resolved,
            "completed" => Self::Completed,
            "removed" => Self::Removed,
            _ => Self::Unknown,
        }
    }

    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Proposed => "Proposed",
            Self::InProgress => "InProgress",
            Self::Resolved => "Resolved",
            Self::Completed => "Completed",
            Self::Removed => "Removed",
            Self::Unknown => "Unknown",
        }
    }

    /// Whether work in this category is off the board. Azure DevOps counts a
    /// removed work item as finished the same way it counts a completed one:
    /// neither is outstanding, so both close out a parent's progress.
    #[must_use]
    pub const fn is_done(self) -> bool {
        matches!(self, Self::Completed | Self::Removed)
    }

    /// Where the category sits in the order a workflow runs, which is the
    /// order the state picker falls back to when nothing is cached.
    #[must_use]
    pub const fn rank(self) -> u8 {
        match self {
            Self::Proposed => 0,
            Self::InProgress => 1,
            Self::Resolved => 2,
            Self::Completed => 3,
            Self::Removed => 4,
            Self::Unknown => 5,
        }
    }
}

/// One state a work item type can be moved to, and the category that colours
/// it. The order the picker shows is the order Azure DevOps listed them in.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StateOption {
    pub name: String,
    pub category: StateCategory,
}

impl StateOption {
    /// A state named without a category from Azure DevOps, classified the same
    /// way the table classifies the state it already holds.
    #[must_use]
    pub fn of(name: impl Into<String>) -> Self {
        let name = name.into();
        let category = StateCategory::of(&name);
        Self { name, category }
    }

    #[must_use]
    pub fn new(name: impl Into<String>, category: StateCategory) -> Self {
        Self {
            name: name.into(),
            category,
        }
    }
}

/// One person Azure DevOps can assign work to: the name a work item shows, and
/// the sign-in address behind it. Both resolve on a write, so the unique name
/// is used when it is known and the display name stands in when it is not.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Identity {
    pub display_name: String,
    /// `None` for somebody only ever seen in an `assigned_to` cell, which
    /// carries no address.
    pub unique_name: Option<String>,
}

impl Identity {
    #[must_use]
    pub fn new(display_name: impl Into<String>, unique_name: Option<String>) -> Self {
        Self {
            display_name: display_name.into(),
            unique_name,
        }
    }
}

/// The states each work item type allows, as Azure DevOps lists them. Empty
/// until a sync has fetched them, which is why the picker also has a fallback.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct StateCatalog {
    by_type: HashMap<String, Vec<StateOption>>,
}

impl StateCatalog {
    pub fn insert(&mut self, work_item_type: impl Into<String>, states: Vec<StateOption>) {
        self.by_type.insert(work_item_type.into(), states);
    }

    /// The cached states for one work item type, or nothing when none were
    /// stored for it.
    #[must_use]
    pub fn states_for(&self, work_item_type: &str) -> &[StateOption] {
        self.by_type
            .get(work_item_type)
            .map_or(&[][..], Vec::as_slice)
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.by_type.is_empty()
    }
}

/// One Git repository in the project, as the Repos tab lists it and as every
/// other tab names it: a pull request, a pipeline run and an artifact link all
/// carry the repository's GUID rather than its name.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Repo {
    /// The GUID Azure DevOps knows it by.
    pub id: String,
    pub name: String,
    pub project: String,
    /// The full ref, as stored — `refs/heads/main` — because that is what the
    /// pull request and pipeline APIs compare against.
    pub default_branch: Option<String>,
    pub remote_url: String,
    pub ssh_url: String,
    pub web_url: String,
    /// A repository the project has switched off. It stays on file so a link
    /// naming it still resolves, and the Repos tab greys it.
    pub is_disabled: bool,
    /// Bytes, as the API reports them, and `None` for a repository with no
    /// commits yet.
    pub size: Option<i64>,
}

/// One build definition — a pipeline — as the Pipelines tab lists it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pipeline {
    pub id: i64,
    pub name: String,
    /// The folder it is filed under, `\\` for the root, as Azure DevOps spells it.
    pub folder: String,
    /// The repository it builds, by GUID, and `None` for one that names no
    /// repository this project holds.
    pub repo_id: Option<String>,
    pub default_branch: Option<String>,
    pub url: String,
    /// `enabled`, `paused` or `disabled`, as the queue reports it.
    pub queue_status: String,
}

/// Where a run has got to. Azure DevOps spells these in camelCase; they are
/// stored as it spells them so an unknown one still round-trips.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum RunStatus {
    #[default]
    NotStarted,
    InProgress,
    Completed,
    Cancelling,
    Postponed,
}

impl RunStatus {
    #[must_use]
    pub fn parse(raw: &str) -> Self {
        match raw.to_ascii_lowercase().as_str() {
            "inprogress" => Self::InProgress,
            "completed" => Self::Completed,
            "cancelling" => Self::Cancelling,
            "postponed" => Self::Postponed,
            _ => Self::NotStarted,
        }
    }

    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::NotStarted => "notStarted",
            Self::InProgress => "inProgress",
            Self::Completed => "completed",
            Self::Cancelling => "cancelling",
            Self::Postponed => "postponed",
        }
    }

    /// Whether the run is still going, which is what the watcher polls and
    /// what the tab bar counts.
    #[must_use]
    pub const fn is_live(self) -> bool {
        matches!(self, Self::InProgress | Self::Cancelling | Self::NotStarted)
    }
}

/// How a finished run turned out.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RunResult {
    Succeeded,
    PartiallySucceeded,
    Failed,
    Canceled,
}

impl RunResult {
    #[must_use]
    pub fn parse(raw: &str) -> Option<Self> {
        Some(match raw.to_ascii_lowercase().as_str() {
            "succeeded" => Self::Succeeded,
            "partiallysucceeded" => Self::PartiallySucceeded,
            "failed" => Self::Failed,
            "canceled" | "cancelled" => Self::Canceled,
            _ => return None,
        })
    }

    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Succeeded => "succeeded",
            Self::PartiallySucceeded => "partiallySucceeded",
            Self::Failed => "failed",
            Self::Canceled => "canceled",
        }
    }
}

/// One run of a pipeline.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Run {
    pub id: i64,
    pub pipeline_id: i64,
    /// `20260829.4`, which is what the run is called everywhere.
    pub build_number: String,
    pub status: RunStatus,
    pub result: Option<RunResult>,
    /// The full ref, `refs/heads/main`, as stored.
    pub source_branch: String,
    pub source_version: String,
    pub requested_for: Option<String>,
    /// `manual`, `individualCI`, `pullRequest`, and the rest, as reported.
    pub reason: String,
    /// The pull request a `pullRequest` run was raised for.
    pub pr_id: Option<i64>,
    pub queue_time: Option<Timestamp>,
    pub start_time: Option<Timestamp>,
    pub finish_time: Option<Timestamp>,
    pub url: String,
}

/// What a run is made of: its stages, the jobs in them, and the tasks in
/// those. Azure DevOps also reports a phase between a stage and its jobs; it
/// says nothing a stage does not, so it is flattened out.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TimelineKind {
    Stage,
    Job,
    Task,
    /// A checkpoint or approval, which the API reports alongside the rest.
    Checkpoint,
}

impl TimelineKind {
    #[must_use]
    pub fn parse(raw: &str) -> Option<Self> {
        Some(match raw.to_ascii_lowercase().as_str() {
            "stage" => Self::Stage,
            "job" => Self::Job,
            "task" => Self::Task,
            "checkpoint" | "checkpoint.approval" => Self::Checkpoint,
            // A phase says nothing its stage does not.
            _ => return None,
        })
    }
}

/// One error or warning a task reported.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Issue {
    /// `error` or `warning`, as reported.
    pub kind: String,
    pub message: String,
}

/// One node of a run's timeline.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TimelineRecord {
    pub id: String,
    /// The node above it, once the phases have been flattened out.
    pub parent_id: Option<String>,
    pub kind: TimelineKind,
    pub name: String,
    pub state: RunStatus,
    pub result: Option<RunResult>,
    pub start: Option<Timestamp>,
    pub finish: Option<Timestamp>,
    /// How far a running task says it has got, when it says.
    pub percent_complete: Option<i64>,
    /// The log this node wrote, for the tail to follow.
    pub log_id: Option<i64>,
    /// Where it sits among its siblings.
    pub order: i64,
    pub issues: Vec<Issue>,
}

impl TimelineRecord {
    /// How long the node took, or has been going, measured against `now`.
    #[must_use]
    pub fn duration_seconds(&self, now: Timestamp) -> Option<i64> {
        let start = self.start?;
        let end = self.finish.unwrap_or(now);
        Some(start.seconds_until(end).max(0))
    }

    /// How many errors it reported, which is what the tree paints in red.
    #[must_use]
    pub fn error_count(&self) -> usize {
        self.issues
            .iter()
            .filter(|issue| issue.kind.eq_ignore_ascii_case("error"))
            .count()
    }
}

/// One approval a stage is waiting on.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Approval {
    pub id: String,
    /// The pipeline and run it is holding up, when the API says which.
    pub pipeline: String,
    pub run_id: Option<i64>,
    pub build_number: String,
    /// The stage the approval gates.
    pub stage: String,
    /// What whoever set it up asked approvers to check.
    pub instructions: String,
    pub requested_at: Option<Timestamp>,
}

/// Where a pull request has got to.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum PrStatus {
    #[default]
    Active,
    Completed,
    Abandoned,
}

impl PrStatus {
    #[must_use]
    pub fn parse(raw: &str) -> Self {
        match raw.to_ascii_lowercase().as_str() {
            "completed" => Self::Completed,
            "abandoned" => Self::Abandoned,
            _ => Self::Active,
        }
    }

    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Completed => "completed",
            Self::Abandoned => "abandoned",
        }
    }

    /// Whether the workflow has finished with it, which is what the table
    /// hides by default the way it hides finished work items.
    #[must_use]
    pub const fn is_closed(self) -> bool {
        matches!(self, Self::Completed | Self::Abandoned)
    }
}

/// One reviewer's standing on a pull request. Azure DevOps votes in tens:
/// 10 approved, 5 approved with suggestions, 0 no vote, -5 waiting for the
/// author, -10 rejected.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PrReviewer {
    pub id: String,
    pub display_name: String,
    pub unique_name: Option<String>,
    pub vote: i8,
    pub is_required: bool,
}

impl PrReviewer {
    /// The glyph the conventions give a vote.
    #[must_use]
    pub const fn glyph(&self) -> &'static str {
        match self.vote {
            10 => "\u{2713}",
            5 => "\u{25d1}",
            -5 => "\u{25c7}",
            -10 => "\u{2717}",
            _ => "\u{00b7}",
        }
    }

    /// How the vote reads in the details pane.
    #[must_use]
    pub const fn word(&self) -> &'static str {
        match self.vote {
            10 => "approved",
            5 => "approved with suggestions",
            -5 => "waiting for the author",
            -10 => "rejected",
            _ => "no vote",
        }
    }
}

/// What the branch policy's build says about a pull request.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PrBuild {
    /// `approved`, `queued`, `running`, `rejected`, as the policy reports it.
    pub status: String,
    /// The run it is talking about, when the evaluation names one.
    pub run_id: Option<i64>,
}

/// How a pull request is asked to land.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum MergeStrategy {
    /// One commit on the target, which is the default here as it is in the
    /// web UI's dropdown.
    #[default]
    Squash,
    /// A merge commit, which the API calls `noFastForward`.
    Merge,
    Rebase,
}

impl MergeStrategy {
    /// What the completion options call it.
    #[must_use]
    pub const fn as_api(self) -> &'static str {
        match self {
            Self::Squash => "squash",
            Self::Merge => "noFastForward",
            Self::Rebase => "rebase",
        }
    }

    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Squash => "Squash",
            Self::Merge => "Merge commit",
            Self::Rebase => "Rebase",
        }
    }

    pub const ALL: [Self; 3] = [Self::Squash, Self::Merge, Self::Rebase];
}

/// What completing a pull request should do besides merging it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CompletionOptions {
    pub strategy: MergeStrategy,
    pub delete_source: bool,
    pub transition_work_items: bool,
    /// The head the copy being completed was read at. Azure DevOps refuses the
    /// merge when the source branch has moved since, which is the point.
    pub last_merge_source_commit: String,
}

impl Default for CompletionOptions {
    fn default() -> Self {
        Self {
            last_merge_source_commit: String::new(),
            strategy: MergeStrategy::default(),
            delete_source: true,
            transition_work_items: true,
        }
    }
}

/// One comment thread on a pull request, as the Discussion section lists it:
/// its first comment, and nothing else. Replies and line comments are `o`.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PrThread {
    pub id: i64,
    pub author: String,
    pub text: String,
    pub published_at: Option<Timestamp>,
    /// `active`, `fixed`, `closed`, as reported, and empty for a thread with
    /// no status of its own.
    pub status: String,
}

/// One pull request, with everything the tab draws about it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PullRequest {
    pub repo_id: String,
    pub id: i64,
    pub title: String,
    pub description: String,
    pub status: PrStatus,
    pub is_draft: bool,
    pub created_by: Identity,
    pub created_at: Option<Timestamp>,
    pub closed_at: Option<Timestamp>,
    /// Full refs, as stored: `refs/heads/feature/x`.
    pub source_ref: String,
    pub target_ref: String,
    /// `succeeded`, `conflicts`, `queued`, as the merge reports it.
    pub merge_status: String,
    /// The head commit the stored copy was read at. A pull request whose head
    /// has moved is one worth reading again.
    pub last_merge_source_commit: String,
    /// Who turned auto-complete on, when somebody has.
    pub auto_complete_set_by: Option<String>,
    pub url: String,
    pub reviewers: Vec<PrReviewer>,
    /// The work items it says it closes.
    pub work_items: Vec<i64>,
    pub build: Option<PrBuild>,
    /// The first comment of each thread, newest last.
    pub threads: Vec<PrThread>,
}

impl PullRequest {
    /// Whether the merge is blocked on a conflict, which the Build column says
    /// in red.
    #[must_use]
    pub fn has_conflicts(&self) -> bool {
        self.merge_status.eq_ignore_ascii_case("conflicts")
    }

    /// The reviewer set as a string, for telling one read from the next
    /// without comparing every field.
    #[must_use]
    pub fn reviewer_signature(&self) -> String {
        self.reviewers
            .iter()
            .map(|reviewer| format!("{}:{}", reviewer.id, reviewer.vote))
            .collect::<Vec<_>>()
            .join(",")
    }
}

/// The vote a rejection carries, as Azure DevOps numbers votes.
const REJECTED_VOTE: i8 = -10;

/// How many open pull requests are waiting on one person's vote — the number
/// the Pull requests tab badges and `ticket-tui status` calls `review`. Both
/// read it here so the two cannot drift.
#[must_use]
pub fn awaiting_review<'a>(
    requests: impl IntoIterator<Item = &'a PullRequest>,
    me: Option<&str>,
) -> usize {
    let Some(me) = me else {
        return 0;
    };
    requests
        .into_iter()
        .filter(|request| !request.status.is_closed())
        .filter(|request| {
            request
                .reviewers
                .iter()
                .any(|reviewer| same_text(&reviewer.display_name, me) && reviewer.vote == 0)
        })
        .count()
}

/// How many open pull requests one person raised have been rejected by
/// somebody — work that is waiting on the author rather than on a reviewer.
#[must_use]
pub fn rejected_of_mine(requests: &[PullRequest], me: Option<&str>) -> usize {
    let Some(me) = me else {
        return 0;
    };
    requests
        .iter()
        .filter(|request| !request.status.is_closed())
        .filter(|request| same_text(&request.created_by.display_name, me))
        .filter(|request| {
            request
                .reviewers
                .iter()
                .any(|reviewer| reviewer.vote == REJECTED_VOTE)
        })
        .count()
}

/// How many runs are going, which is what the Pipelines tab badges `◐ N` and
/// `ticket-tui status` prints as `◐ N`.
#[must_use]
pub fn live_runs<'a>(runs: impl IntoIterator<Item = &'a Run>) -> usize {
    runs.into_iter().filter(|run| run.status.is_live()).count()
}

/// How many runs finished failed on or after `since` — the recent breakage a
/// status line is worth interrupting a prompt for.
#[must_use]
pub fn runs_failed_since(runs: &[Run], since: Timestamp) -> usize {
    runs.iter()
        .filter(|run| run.result == Some(RunResult::Failed))
        .filter(|run| run.finish_time.is_some_and(|finished| finished >= since))
        .count()
}

/// What one repository looks like on this machine.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct LocalRepo {
    /// Where the clone is.
    pub path: std::path::PathBuf,
    /// What its `origin` points at, which is not always the Azure DevOps
    /// repository it was matched to: a mirrored project is claimed by name.
    pub origin: String,
    /// The branch it is on, or the detached head's short id.
    pub branch: String,
    /// Whether anything is uncommitted.
    pub dirty: bool,
    pub ahead: u32,
    pub behind: u32,
    /// What a git command is doing to it right now, which the Local column
    /// says in place of the status.
    pub busy: Option<GitJob>,
    /// Whether `origin` is this repository — the clone was claimed by its
    /// remote — rather than a directory of the same name whose origin points
    /// somewhere else. Only a verified clone puts its pull requests and
    /// pipelines on their tabs.
    pub verified: bool,
}

/// What the local-repos thread is doing to one clone.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum GitJob {
    Cloning,
    Fetching,
    Pulling,
}

impl GitJob {
    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Cloning => "cloning\u{2026}",
            Self::Fetching => "fetching\u{2026}",
            Self::Pulling => "pulling\u{2026}",
        }
    }
}

/// Somewhere worth going, wherever it lives. The shell resolves one by
/// switching to the tab that holds it and asking that screen to select it, so
/// a work item's pull request and a run's branch are one keystroke apart.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "at", rename_all = "kebab-case")]
pub enum Jump {
    /// One work item, by key.
    WorkItem(TicketKey),
    /// Several at once, which the work items tab shows as `id:613 id:614`.
    WorkItems(Vec<i64>),
    Repo(String),
    PullRequest {
        repo: String,
        id: i64,
    },
    Pipeline(i64),
    Run(i64),
}

impl Jump {
    /// How the notification names a target that is not on file.
    #[must_use]
    pub fn describe(&self) -> String {
        match self {
            Self::WorkItem(key) => format!("Work item #{}", key.id),
            Self::WorkItems(ids) => match ids.as_slice() {
                [id] => format!("Work item #{id}"),
                ids => format!("{} work items", ids.len()),
            },
            Self::Repo(name) => format!("Repository {name}"),
            Self::PullRequest { repo, id } => format!("Pull request !{id} in {repo}"),
            Self::Pipeline(id) => format!("Pipeline #{id}"),
            Self::Run(id) => format!("Run #{id}"),
        }
    }

    /// What the shell says when a jump lands nowhere: what was looked for,
    /// and where it was looked for.
    #[must_use]
    pub fn missing_message(&self) -> String {
        format!("{} is not in this database", self.describe())
    }
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SortField {
    #[default]
    Changed,
    Priority,
    Id,
    Title,
    State,
    Type,
    Assignee,
    Area,
    Iteration,
    Created,
    Tags,
    /// The repository the work item is linked to — its branch's, else its
    /// pull request's or commit's. Like progress it comes from the graph, so
    /// the table orders it and [`compare_tickets`] breaks the ties.
    Repo,
    /// Done out of total over a work item's direct children. Unlike every
    /// other field this one is not on the work item: it comes from the graph,
    /// which is why [`compare_tickets`] cannot order it on its own.
    Progress,
}

impl SortField {
    pub const ALL: [Self; 13] = [
        Self::Changed,
        Self::Priority,
        Self::Id,
        Self::Title,
        Self::State,
        Self::Type,
        Self::Assignee,
        Self::Area,
        Self::Iteration,
        Self::Created,
        Self::Tags,
        Self::Repo,
        Self::Progress,
    ];

    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Changed => "Changed",
            Self::Priority => "Priority",
            Self::Id => "ID",
            Self::Title => "Title",
            Self::State => "State",
            Self::Type => "Type",
            Self::Assignee => "Assignee",
            Self::Area => "Area",
            Self::Iteration => "Iteration",
            Self::Created => "Created",
            Self::Tags => "Tags",
            Self::Repo => "Repo",
            Self::Progress => "Progress",
        }
    }

    #[must_use]
    pub const fn is_numeric(self) -> bool {
        matches!(self, Self::Priority)
    }
}

impl crate::columns::ColumnId for SortField {
    /// The order the table opens in, which is not the order the sort popup
    /// offers: a table leads with the id and the title.
    fn all() -> &'static [Self] {
        &[
            Self::Id,
            Self::Title,
            Self::State,
            Self::Type,
            Self::Priority,
            Self::Assignee,
            Self::Area,
            Self::Iteration,
            Self::Created,
            Self::Tags,
            Self::Repo,
            Self::Progress,
        ]
    }

    fn key(self) -> &'static str {
        match self {
            Self::Changed => "changed",
            Self::Priority => "priority",
            Self::Id => "id",
            Self::Title => "title",
            Self::State => "state",
            Self::Type => "type",
            Self::Assignee => "assignee",
            Self::Area => "area",
            Self::Iteration => "iteration",
            Self::Created => "created",
            Self::Tags => "tags",
            Self::Repo => "repo",
            Self::Progress => "progress",
        }
    }

    /// The header labels, which are the sort popup's names shortened where a
    /// column is narrower than its name. Iteration is headed Sprint because
    /// that is what the cell says: where the row sits against the sprint the
    /// team is in, then the iteration's name.
    fn label(self) -> &'static str {
        match self {
            Self::Priority => "Pri",
            Self::Iteration => "Sprint",
            other => other.label(),
        }
    }

    fn default_width(self) -> u16 {
        match self {
            Self::Title => 0,
            Self::Priority => 4,
            Self::Id => 7,
            Self::Progress => 9,
            Self::Changed | Self::Created | Self::State => 10,
            // Wide enough for the longest type Azure DevOps ships, `User Story`.
            Self::Type => 10,
            Self::Assignee => 14,
            Self::Area | Self::Iteration | Self::Tags | Self::Repo => 16,
        }
    }

    fn default_visible(self) -> bool {
        matches!(
            self,
            Self::Id
                | Self::Title
                | Self::State
                | Self::Type
                | Self::Priority
                | Self::Assignee
                | Self::Iteration
        )
    }

    fn right_aligned(self) -> bool {
        self.is_numeric()
    }

    fn pinned(self) -> bool {
        matches!(self, Self::Id | Self::Title)
    }

    fn flexible(self) -> bool {
        matches!(self, Self::Title)
    }
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum RelationKind {
    Parent,
    Child,
    Related,
    Predecessor,
    Successor,
    Duplicate,
}

impl RelationKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Parent => "parent",
            Self::Child => "child",
            Self::Related => "related",
            Self::Predecessor => "predecessor",
            Self::Successor => "successor",
            Self::Duplicate => "duplicate",
        }
    }

    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        Some(match value.trim().to_ascii_lowercase().as_str() {
            "parent" => Self::Parent,
            "child" => Self::Child,
            "related" | "relates" => Self::Related,
            "predecessor" | "predecessorof" => Self::Predecessor,
            "successor" | "successorof" => Self::Successor,
            "duplicate" | "duplicateof" => Self::Duplicate,
            _ => return None,
        })
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RelationRecord {
    pub from: TicketKey,
    pub to: TicketKey,
    pub kind: RelationKind,
}

/// One work item as Azure DevOps answered with it: the row, the links leading
/// out of it, and what it was worked on with. Every write that stores a work
/// item hands back all three, because storing the row replaces all three.
pub type StoredWorkItem = (Ticket, Vec<RelationRecord>, Vec<ArtifactLink>);

/// A link from one work item to something that is not a work item: the pull
/// request that carried it, a commit that named it, a build it went out in.
/// Azure DevOps stores these as `ArtifactLink` relations with a `vstfs:///`
/// URL, which is what [`ArtifactKind`] is parsed from.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ArtifactLink {
    pub work_item: TicketKey,
    pub kind: ArtifactKind,
    /// What Azure DevOps calls the link — "Pull Request", "Fixed in Commit",
    /// "Integrated in build" — which is the only clue to why it is there.
    pub name: String,
}

/// What the far end of an [`ArtifactLink`] is. Repositories are named by the
/// GUID the repos table holds, so a link resolves to a name without a request.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ArtifactKind {
    PullRequest {
        repo_id: String,
        id: i64,
    },
    Commit {
        repo_id: String,
        sha: String,
    },
    Build(i64),
    /// A branch, named without its `refs/heads/` prefix. It is what pins a work
    /// item to a repository before any pull request exists.
    Branch {
        repo_id: String,
        name: String,
    },
}

impl ArtifactKind {
    /// The word the details pane puts in front of the link.
    #[must_use]
    pub const fn label(&self) -> &'static str {
        match self {
            Self::PullRequest { .. } => "Pull request",
            Self::Commit { .. } => "Commit",
            Self::Build(_) => "Build",
            Self::Branch { .. } => "Branch",
        }
    }

    /// How the row is stored, which is also how a stored row is read back.
    #[must_use]
    pub const fn as_str(&self) -> &'static str {
        match self {
            Self::PullRequest { .. } => "pull_request",
            Self::Commit { .. } => "commit",
            Self::Build(_) => "build",
            Self::Branch { .. } => "branch",
        }
    }

    /// The repository it belongs to, for the kinds that have one.
    #[must_use]
    pub fn repo_id(&self) -> Option<&str> {
        match self {
            Self::PullRequest { repo_id, .. }
            | Self::Commit { repo_id, .. }
            | Self::Branch { repo_id, .. } => Some(repo_id),
            Self::Build(_) => None,
        }
    }

    /// A commit is named by its sha, a branch by its name and the other two by
    /// a number, so one column stores any of them.
    #[must_use]
    pub fn target(&self) -> String {
        match self {
            Self::PullRequest { id, .. } | Self::Build(id) => id.to_string(),
            Self::Commit { sha, .. } => sha.clone(),
            Self::Branch { name, .. } => name.clone(),
        }
    }

    /// Reads back what [`ArtifactKind::as_str`] and [`ArtifactKind::target`]
    /// stored. An unknown kind, or a target that will not parse, is dropped.
    #[must_use]
    pub fn from_parts(kind: &str, repo_id: &str, target: &str) -> Option<Self> {
        match kind {
            "pull_request" => Some(Self::PullRequest {
                repo_id: repo_id.to_owned(),
                id: target.parse().ok()?,
            }),
            "commit" => Some(Self::Commit {
                repo_id: repo_id.to_owned(),
                sha: target.to_owned(),
            }),
            "build" => Some(Self::Build(target.parse().ok()?)),
            "branch" => Some(Self::Branch {
                repo_id: repo_id.to_owned(),
                name: target.to_owned(),
            }),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CommentRecord {
    pub ticket: TicketKey,
    pub comment_id: i64,
    pub created_at: Timestamp,
    pub author: Option<String>,
    /// The body flattened to text, which is what the details pane draws.
    pub text: String,
    /// The body as Azure DevOps stores it, which is what an edit is opened on.
    pub html: String,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HistoryRecord {
    pub ticket: TicketKey,
    pub revision: i64,
    pub changed_at: Timestamp,
    pub changed_by: Option<String>,
    pub field_name: String,
    pub old_value: Option<String>,
    pub new_value: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct TicketGraph {
    pub relations: Vec<RelationRecord>,
    /// What each work item was worked on with: its pull requests, the commits
    /// that named it, and the builds it went out in.
    pub artifacts: Vec<ArtifactLink>,
    pub comments: Vec<CommentRecord>,
    pub history: Vec<HistoryRecord>,
    /// Lookups built from the four vectors above the first time the graph is
    /// asked anything, so a family or a comment list costs a hash rather than a
    /// scan of every relation in the project.
    ///
    /// The vectors are for construction only. Once a graph has been queried,
    /// change it through the methods on it — every one of them drops this — or
    /// the answers go stale.
    pub(crate) index: OnceLock<GraphIndex>,
}

/// Two graphs are the same when they hold the same rows; whether either has
/// been asked a question yet is not part of it.
impl PartialEq for TicketGraph {
    fn eq(&self, other: &Self) -> bool {
        self.relations == other.relations
            && self.artifacts == other.artifacts
            && self.comments == other.comments
            && self.history == other.history
    }
}

impl Eq for TicketGraph {}

/// Where each work item's rows are, by work item. The family maps hold keys
/// deduplicated and sorted as the family reads them; the rest hold positions
/// into the graph's vectors, in vector order.
#[derive(Clone, Debug, Default)]
pub(crate) struct GraphIndex {
    children: HashMap<TicketKey, Vec<TicketKey>>,
    parents: HashMap<TicketKey, Vec<TicketKey>>,
    artifacts: HashMap<TicketKey, Vec<usize>>,
    comments: HashMap<TicketKey, Vec<usize>>,
    history: HashMap<TicketKey, Vec<usize>>,
}

/// One work item's discussion and revision history, as a single fetch reads
/// them. Empty vectors are a real answer: plenty of work items have neither.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct WorkItemDetails {
    pub comments: Vec<CommentRecord>,
    pub history: Vec<HistoryRecord>,
}

/// Details read for one work item, and the revision they were read at. That
/// revision is what `work_items.details_rev` records, so a work item edited
/// afterwards is known to need reading again.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DetailsUpdate {
    pub key: TicketKey,
    pub revision: i64,
    pub details: WorkItemDetails,
}

const MAX_ANCESTOR_DEPTH: usize = 16;

/// One work item's place in its family: the chain above it, the rows beside it,
/// and the rows under it. The tree the details pane draws is
/// [`TicketGraph::visible_family_tree`]; this is what the breadcrumb and the
/// pane's section heading read.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FamilySnapshot {
    pub ancestors: Vec<TicketKey>,
    pub extra_parents: Vec<TicketKey>,
    pub current: TicketKey,
    pub siblings: Vec<TicketKey>,
    pub children: Vec<TicketKey>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FamilyTreeEntry {
    pub key: TicketKey,
    pub prefix: String,
    pub is_current: bool,
}

/// How many siblings are drawn either side of the current one before the rest
/// become a `… N more siblings` line.
const SIBLING_WINDOW: usize = 3;

/// How many of the current work item's children are drawn before the rest
/// become a `… N more children` line.
const CHILD_CAP: usize = 20;

/// What the details pane draws for one work item's family: the chain above it,
/// the siblings beside it, and its own children under it, with the counts of
/// what the window and the cap left out.
///
/// It derefs to its rows, so everything that walks the tree — the cursor, the
/// hit targets — sees a plain slice and knows nothing about the two summary
/// lines, which are drawn but never landed on.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct FamilyTree {
    pub entries: Vec<FamilyTreeEntry>,
    pub more_siblings: usize,
    pub more_children: usize,
}

impl Deref for FamilyTree {
    type Target = [FamilyTreeEntry];

    fn deref(&self) -> &Self::Target {
        &self.entries
    }
}

impl TicketGraph {
    /// Where everything is, built once and kept until something moves.
    fn index(&self) -> &GraphIndex {
        self.index.get_or_init(|| {
            let mut index = GraphIndex::default();
            for relation in &self.relations {
                let (parent, child) = match relation.kind {
                    RelationKind::Parent => (&relation.to, &relation.from),
                    RelationKind::Child => (&relation.from, &relation.to),
                    _ => continue,
                };
                // A work item listed as its own parent is nobody's relative.
                if parent == child {
                    continue;
                }
                index
                    .children
                    .entry(parent.clone())
                    .or_default()
                    .push(child.clone());
                index
                    .parents
                    .entry(child.clone())
                    .or_default()
                    .push(parent.clone());
            }
            for keys in index
                .children
                .values_mut()
                .chain(index.parents.values_mut())
            {
                sort_keys(keys);
                keys.dedup();
            }
            for (at, artifact) in self.artifacts.iter().enumerate() {
                index
                    .artifacts
                    .entry(artifact.work_item.clone())
                    .or_default()
                    .push(at);
            }
            for (at, comment) in self.comments.iter().enumerate() {
                index
                    .comments
                    .entry(comment.ticket.clone())
                    .or_default()
                    .push(at);
            }
            for (at, entry) in self.history.iter().enumerate() {
                index
                    .history
                    .entry(entry.ticket.clone())
                    .or_default()
                    .push(at);
            }
            index
        })
    }

    #[must_use]
    pub fn relations_from(&self, key: &TicketKey) -> Vec<&RelationRecord> {
        self.relations
            .iter()
            .filter(|relation| relation.from == *key)
            .collect()
    }

    /// Swaps one work item's outgoing links for the set a write brought back,
    /// leaving links from every other work item alone.
    pub fn replace_relations_from(&mut self, key: &TicketKey, relations: Vec<RelationRecord>) {
        self.index.take();
        self.relations.retain(|relation| relation.from != *key);
        self.relations.extend(relations);
    }

    /// Drops every trace of one work item: the links leading out of it, the
    /// links leading to it, and its discussion and history. What it was a
    /// parent of is left where it is — a delete takes the one work item, and
    /// its children become work items nobody has broken down from — so only
    /// the link is forgotten, never the work item at the other end of it.
    pub fn forget(&mut self, key: &TicketKey) {
        self.index.take();
        self.relations
            .retain(|relation| relation.from != *key && relation.to != *key);
        self.comments.retain(|comment| comment.ticket != *key);
        self.history.retain(|entry| entry.ticket != *key);
    }

    /// Swaps one work item's comments and history for the set a fetch brought
    /// back, leaving every other work item's alone. This is what keeps a
    /// details fetch from costing a full reload of the graph.
    pub fn replace_details(&mut self, key: &TicketKey, details: WorkItemDetails) {
        self.index.take();
        self.comments.retain(|comment| comment.ticket != *key);
        self.history.retain(|entry| entry.ticket != *key);
        self.comments.extend(details.comments);
        self.history.extend(details.history);
    }

    /// What one work item was worked on with, in the order Azure DevOps
    /// listed the links.
    #[must_use]
    pub fn artifacts_for(&self, key: &TicketKey) -> Vec<&ArtifactLink> {
        self.index()
            .artifacts
            .get(key)
            .map(|at| at.iter().map(|at| &self.artifacts[*at]).collect())
            .unwrap_or_default()
    }

    #[must_use]
    pub fn family(&self, key: &TicketKey) -> FamilySnapshot {
        FamilySnapshot::from_graph(self, key)
    }

    #[must_use]
    pub fn parents_of(&self, key: &TicketKey) -> Vec<TicketKey> {
        self.index().parents.get(key).cloned().unwrap_or_default()
    }

    #[must_use]
    pub fn children_of(&self, key: &TicketKey) -> Vec<TicketKey> {
        self.index().children.get(key).cloned().unwrap_or_default()
    }

    /// Every work item under one, however deep: its children, their children,
    /// and so on. A graph that already holds a cycle — two work items each
    /// listed as the other's parent, which a half-applied write elsewhere could
    /// leave behind — is walked once and no further, so this always ends.
    #[must_use]
    pub fn descendants_of(&self, key: &TicketKey) -> Vec<TicketKey> {
        let mut found = Vec::new();
        let mut seen = HashSet::from([key.clone()]);
        let mut queue = VecDeque::from([key.clone()]);
        while let Some(next) = queue.pop_front() {
            for child in self.children_of(&next) {
                if seen.insert(child.clone()) {
                    queue.push_back(child.clone());
                    found.push(child);
                }
            }
        }
        found
    }

    /// Moves one work item under a different parent, or out from under the one
    /// it had when `parent` is `None`.
    ///
    /// A hierarchy link is held twice — the child names its parent, and the
    /// parent names its child — because that is how Azure DevOps reports it on
    /// each of the two work items. Both sides are rewritten here, so the family
    /// tree, the child progress, and everything else read from the graph agree
    /// the moment a reparent is made optimistically, and again if it is put
    /// back.
    pub fn reparent(&mut self, child: &TicketKey, parent: Option<&TicketKey>) {
        self.index.take();
        self.relations.retain(|relation| {
            !(relation.from == *child && relation.kind == RelationKind::Parent)
                && !(relation.to == *child && relation.kind == RelationKind::Child)
        });
        let Some(parent) = parent else {
            return;
        };
        self.relations.push(RelationRecord {
            from: child.clone(),
            to: parent.clone(),
            kind: RelationKind::Parent,
        });
        self.relations.push(RelationRecord {
            from: parent.clone(),
            to: child.clone(),
            kind: RelationKind::Child,
        });
    }

    /// The family the details pane draws: the chain above the current work
    /// item, the siblings beside it, and its own children under it.
    ///
    /// Deliberately not the whole hierarchy. A real Epic has thousands of
    /// descendants, and drawing them all buried the description under a
    /// section nobody could read and cost more than everything else on the
    /// screen put together. Sibling subtrees are gone and so are
    /// grandchildren — each child already says how far its own children have
    /// got, and selecting one re-roots the pane on it, which is how you get
    /// further down.
    #[must_use]
    pub fn visible_family_tree(&self, current: &TicketKey) -> FamilyTree {
        let family = FamilySnapshot::from_graph(self, current);
        let depth = family.ancestors.len();
        let mut tree = FamilyTree::default();
        for (level, ancestor) in family.ancestors.iter().enumerate() {
            tree.entries.push(FamilyTreeEntry {
                key: ancestor.clone(),
                // Each ancestor is the only child drawn of the one above it.
                prefix: if level == 0 {
                    String::from("  ")
                } else {
                    tree_prefix(&vec![false; level - 1], true)
                },
                is_current: false,
            });
        }

        // Nothing already drawn overhead is drawn again, which is what keeps a
        // graph that already holds a cycle to one pass.
        let overhead: HashSet<&TicketKey> = family.ancestors.iter().collect();
        let siblings: Vec<&TicketKey> = family
            .siblings
            .iter()
            .filter(|key| !overhead.contains(*key))
            .collect();
        let at = siblings
            .iter()
            .position(|key| **key == family.current)
            .unwrap_or(0);
        let window = sibling_window(at, siblings.len());
        tree.more_siblings = siblings.len() - window.len();

        let guides = vec![false; depth.saturating_sub(1)];
        for (offset, sibling) in siblings[window.clone()].iter().enumerate() {
            // The last row of a level closes it, unless the `… N more` line
            // below is what closes it instead.
            let is_last = offset + 1 == window.len() && tree.more_siblings == 0;
            let is_current = **sibling == family.current;
            tree.entries.push(FamilyTreeEntry {
                key: (*sibling).clone(),
                prefix: if depth == 0 {
                    String::from("  ")
                } else {
                    tree_prefix(&guides, is_last)
                },
                is_current,
            });
            if !is_current {
                continue;
            }
            let children: Vec<&TicketKey> = family
                .children
                .iter()
                .filter(|key| !overhead.contains(*key) && **key != family.current)
                .collect();
            tree.more_children = children.len().saturating_sub(CHILD_CAP);
            let shown = children.len().min(CHILD_CAP);
            let mut child_guides = guides.clone();
            if depth > 0 {
                child_guides.push(!is_last);
            }
            for (index, child) in children.into_iter().take(CHILD_CAP).enumerate() {
                tree.entries.push(FamilyTreeEntry {
                    key: child.clone(),
                    prefix: tree_prefix(
                        &child_guides,
                        index + 1 == shown && tree.more_children == 0,
                    ),
                    is_current: false,
                });
            }
        }
        tree
    }

    /// Files one comment just posted, so the details pane shows it without
    /// waiting for the next pull. It lands in `created_at` order, and a comment
    /// already held under the same id is replaced rather than doubled, which is
    /// what keeps a post that raced a details fetch from reading twice.
    pub fn add_comment(&mut self, comment: CommentRecord) {
        self.index.take();
        self.comments
            .retain(|held| held.ticket != comment.ticket || held.comment_id != comment.comment_id);
        let at = self
            .comments
            .iter()
            .position(|held| held.ticket == comment.ticket && held.created_at > comment.created_at)
            .unwrap_or(self.comments.len());
        self.comments.insert(at, comment);
    }

    /// One work item's comments, newest first: the discussion is read from the
    /// top, so the comment somebody just left is the one under the heading
    /// rather than the one at the end of a scroll.
    #[must_use]
    pub fn comments_for(&self, key: &TicketKey) -> Vec<&CommentRecord> {
        let mut comments: Vec<_> = self
            .index()
            .comments
            .get(key)
            .map(|at| at.iter().map(|at| &self.comments[*at]).collect())
            .unwrap_or_default();
        comments.sort_by(|left, right| {
            right
                .created_at
                .cmp(&left.created_at)
                .then_with(|| right.comment_id.cmp(&left.comment_id))
        });
        comments
    }

    #[must_use]
    pub fn history_for(&self, key: &TicketKey) -> Vec<&HistoryRecord> {
        let mut history: Vec<_> = self
            .index()
            .history
            .get(key)
            .map(|at| at.iter().map(|at| &self.history[*at]).collect())
            .unwrap_or_default();
        history.sort_by(|left, right| {
            left.revision
                .cmp(&right.revision)
                .then_with(|| left.changed_at.cmp(&right.changed_at))
                .then_with(|| left.field_name.cmp(&right.field_name))
        });
        history
    }
}

impl FamilySnapshot {
    #[must_use]
    pub fn from_graph(graph: &TicketGraph, key: &TicketKey) -> Self {
        let (ancestors, extra_parents) = ancestor_chain(graph, key);
        let mut siblings = ancestors
            .last()
            .map_or_else(|| vec![key.clone()], |parent| graph.children_of(parent));
        if !siblings.iter().any(|sibling| sibling == key) {
            siblings.push(key.clone());
        }
        sort_keys(&mut siblings);
        Self {
            ancestors,
            extra_parents,
            current: key.clone(),
            siblings,
            children: graph.children_of(key),
        }
    }

    #[must_use]
    pub fn has_family(&self) -> bool {
        !self.ancestors.is_empty()
            || !self.extra_parents.is_empty()
            || !self.children.is_empty()
            || self.siblings.len() > 1
    }

    #[must_use]
    pub fn parent(&self) -> Option<&TicketKey> {
        self.ancestors.last()
    }
}

fn ancestor_chain(graph: &TicketGraph, key: &TicketKey) -> (Vec<TicketKey>, Vec<TicketKey>) {
    let mut walk = key.clone();
    let mut seen = HashSet::new();
    seen.insert(key.clone());
    let mut chain = Vec::new();
    let mut extra_parents = Vec::new();
    for depth in 0..MAX_ANCESTOR_DEPTH {
        let mut parents = graph.parents_of(&walk);
        if parents.is_empty() {
            break;
        }
        let primary = parents.remove(0);
        if depth == 0 {
            extra_parents = parents;
        }
        if !seen.insert(primary.clone()) {
            break;
        }
        chain.push(primary.clone());
        walk = primary;
    }
    chain.reverse();
    (chain, extra_parents)
}

fn sort_keys(keys: &mut [TicketKey]) {
    keys.sort_by(|left, right| {
        left.id
            .cmp(&right.id)
            .then_with(|| left.organization.cmp(&right.organization))
    });
}

/// The stretch of siblings drawn around the current one: up to
/// [`SIBLING_WINDOW`] either side, with the room a short side leaves going to
/// the other, so the window is the same size wherever in the list it sits.
fn sibling_window(at: usize, len: usize) -> Range<usize> {
    if len == 0 {
        return 0..0;
    }
    let span = (SIBLING_WINDOW * 2 + 1).min(len);
    let start = at.saturating_sub(SIBLING_WINDOW).min(len - span);
    start..start + span
}

fn tree_prefix(guides: &[bool], is_last: bool) -> String {
    let mut prefix = String::from("  ");
    for continues in guides {
        prefix.push_str(if *continues { "│ " } else { "  " });
    }
    prefix.push_str(if is_last { "└─" } else { "├─" });
    prefix
}

impl fmt::Display for SortField {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.label())
    }
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SearchOrder {
    #[default]
    Relevance,
    Field,
}

impl SearchOrder {
    #[must_use]
    pub const fn toggled(self) -> Self {
        match self {
            Self::Relevance => Self::Field,
            Self::Field => Self::Relevance,
        }
    }

    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Relevance => "Relevance",
            Self::Field => "Field",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RowDensity {
    #[default]
    Compact,
    Comfortable,
}

impl RowDensity {
    #[must_use]
    pub const fn toggled(self) -> Self {
        match self {
            Self::Compact => Self::Comfortable,
            Self::Comfortable => Self::Compact,
        }
    }

    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Compact => "Compact",
            Self::Comfortable => "Comfortable",
        }
    }

    #[must_use]
    pub const fn row_height(self) -> u16 {
        match self {
            Self::Compact => 1,
            Self::Comfortable => 2,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub enum SortDirection {
    #[serde(rename = "asc")]
    Ascending,
    #[default]
    #[serde(rename = "desc")]
    Descending,
}

impl SortDirection {
    #[must_use]
    pub const fn toggled(self) -> Self {
        match self {
            Self::Ascending => Self::Descending,
            Self::Descending => Self::Ascending,
        }
    }

    #[must_use]
    pub const fn symbol(self) -> &'static str {
        match self {
            Self::Ascending => "↑",
            Self::Descending => "↓",
        }
    }
}

#[must_use]
pub fn compare_tickets(
    left: &Ticket,
    right: &Ticket,
    field: SortField,
    direction: SortDirection,
) -> Ordering {
    let primary = match field {
        SortField::Changed => left.changed_at.cmp(&right.changed_at),
        SortField::Created => left.created_at.cmp(&right.created_at),
        SortField::Priority => compare_optional_last(left.priority, right.priority, direction),
        SortField::Id => left.key.id.cmp(&right.key.id),
        SortField::Title => compare_text(&left.title, &right.title),
        SortField::State => compare_text(&left.state, &right.state),
        SortField::Type => compare_text(&left.work_item_type, &right.work_item_type),
        SortField::Assignee => compare_optional_text_last(
            left.assigned_to.as_deref(),
            right.assigned_to.as_deref(),
            direction,
        ),
        SortField::Area => compare_text(&left.area_path, &right.area_path),
        SortField::Iteration => compare_text(&left.iteration_path, &right.iteration_path),
        SortField::Tags => compare_text(&left.tags.join(";"), &right.tags.join(";")),
        // Child progress and the repository live in the graph rather than on
        // the work item, so the table orders them before it gets here and
        // these arms only decide the two rows it could not tell apart.
        SortField::Progress | SortField::Repo => Ordering::Equal,
    };

    let directed = if matches!(field, SortField::Priority | SortField::Assignee) {
        primary
    } else {
        apply_direction(primary, direction)
    };

    directed
        .then_with(|| left.key.id.cmp(&right.key.id))
        .then_with(|| left.key.organization.cmp(&right.key.organization))
}

/// Case-insensitive, without building two lowercase copies per comparison:
/// a sort over 35k rows by title calls this half a million times.
pub(crate) fn compare_text(left: &str, right: &str) -> Ordering {
    left.chars()
        .flat_map(char::to_lowercase)
        .cmp(right.chars().flat_map(char::to_lowercase))
}

fn compare_optional_last<T: Ord>(
    left: Option<T>,
    right: Option<T>,
    direction: SortDirection,
) -> Ordering {
    match (left, right) {
        (Some(left), Some(right)) => apply_direction(left.cmp(&right), direction),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    }
}

pub fn compare_optional_text_last(
    left: Option<&str>,
    right: Option<&str>,
    direction: SortDirection,
) -> Ordering {
    match (left, right) {
        (Some(left), Some(right)) => apply_direction(compare_text(left, right), direction),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    }
}

fn apply_direction(ordering: Ordering, direction: SortDirection) -> Ordering {
    match direction {
        SortDirection::Ascending => ordering,
        SortDirection::Descending => ordering.reverse(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::timestamp::ts;

    fn ticket(id: i64, title: &str, priority: Option<i64>) -> Ticket {
        Ticket {
            key: TicketKey {
                organization: "demo-org".into(),
                id,
            },
            project: "demo".into(),
            priority,
            area_path: "demo".into(),
            iteration_path: "demo\\Sprint 1".into(),
            tags: vec!["rust".into()],
            description: "not searchable sentinel".into(),
            changed_at: Timestamp::from_offset_date_time(
                time::OffsetDateTime::UNIX_EPOCH + time::Duration::seconds(id),
            ),
            web_url: format!("https://dev.azure.com/demo/demo/_workitems/edit/{id}"),
            ..Ticket::fixture(id, title)
        }
    }

    #[test]
    fn state_categories_and_path_leaves_normalize_azure_values() {
        assert_eq!(StateCategory::of("To Do"), StateCategory::Proposed);
        assert_eq!(StateCategory::of("  doing "), StateCategory::InProgress);
        assert_eq!(StateCategory::of("Ready for Test"), StateCategory::Resolved);
        assert_eq!(StateCategory::of("DONE"), StateCategory::Completed);
        assert_eq!(StateCategory::of("Removed"), StateCategory::Removed);
        assert_eq!(StateCategory::of("Needs triage"), StateCategory::Unknown);

        assert_eq!(path_leaf("development\\Sprint 1"), "Sprint 1");
        assert_eq!(path_leaf("Atlas/Platform/Web"), "Web");
        assert_eq!(path_leaf("Sprint 1"), "Sprint 1");
        assert_eq!(path_leaf(""), "");
    }

    #[test]
    fn searchable_text_includes_core_fields_but_not_description() {
        let ticket = ticket(42, "Fix search", Some(1));
        let text = ticket.searchable_text();

        assert!(text.contains("42 Fix search"));
        assert!(text.contains("Active Task"));
        assert!(text.contains("Sprint 1"));
        assert!(text.contains("rust"));
        assert!(!text.contains("sentinel"));
    }

    #[test]
    fn priority_sorts_missing_values_last_and_title_sort_ignores_case() {
        let present = ticket(1, "Present", Some(2));
        let missing = ticket(2, "Missing", None);

        assert_eq!(
            compare_tickets(
                &present,
                &missing,
                SortField::Priority,
                SortDirection::Ascending
            ),
            Ordering::Less
        );
        assert_eq!(
            compare_tickets(
                &present,
                &missing,
                SortField::Priority,
                SortDirection::Descending
            ),
            Ordering::Less
        );

        let left = ticket(1, "alpha", Some(1));
        let right = ticket(2, "ALPHA", Some(1));
        assert_eq!(
            compare_tickets(&left, &right, SortField::Title, SortDirection::Descending),
            Ordering::Less,
            "equal titles fall back to the id"
        );
    }

    #[test]
    fn changed_sort_uses_normalized_instants() {
        let mut earlier = ticket(1, "Earlier", Some(1));
        let mut later = ticket(2, "Later", Some(1));
        earlier.changed_at = ts("2026-08-26T16:00:00Z");
        later.changed_at = ts("2026-08-26T13:00:00-05:00");

        assert_eq!(
            compare_tickets(
                &later,
                &earlier,
                SortField::Changed,
                SortDirection::Descending
            ),
            Ordering::Less
        );
    }

    fn key(id: i64) -> TicketKey {
        TicketKey {
            organization: "demo-org".into(),
            id,
        }
    }

    fn relation(from: i64, to: i64, kind: RelationKind) -> RelationRecord {
        RelationRecord {
            from: key(from),
            to: key(to),
            kind,
        }
    }

    #[test]
    fn family_reads_parent_and_child_edges_in_either_direction() {
        let parent_only = TicketGraph {
            relations: vec![
                relation(2, 1, RelationKind::Parent),
                relation(3, 2, RelationKind::Parent),
            ],
            ..TicketGraph::default()
        };
        let child_only = TicketGraph {
            relations: vec![
                relation(1, 2, RelationKind::Child),
                relation(2, 3, RelationKind::Child),
            ],
            ..TicketGraph::default()
        };
        let both = TicketGraph {
            relations: vec![
                relation(2, 1, RelationKind::Parent),
                relation(1, 2, RelationKind::Child),
                relation(3, 2, RelationKind::Parent),
                relation(2, 3, RelationKind::Child),
            ],
            ..TicketGraph::default()
        };

        for graph in [parent_only, child_only, both] {
            let family = graph.family(&key(2));
            assert_eq!(family.ancestors, vec![key(1)]);
            assert_eq!(family.children, vec![key(3)]);
            assert_eq!(graph.family(&key(1)).children, vec![key(2)]);
            assert_eq!(
                ids_of(&graph.visible_family_tree(&key(2))),
                vec![1, 2, 3],
                "either edge direction projects the same tree"
            );
        }
    }

    #[test]
    fn descendants_reach_every_level_and_stop_on_a_graph_that_already_loops() {
        let graph = TicketGraph {
            relations: vec![
                relation(2, 1, RelationKind::Parent),
                relation(1, 3, RelationKind::Child),
                relation(4, 2, RelationKind::Parent),
                relation(9, 8, RelationKind::Parent),
            ],
            ..TicketGraph::default()
        };

        let mut below = graph.descendants_of(&key(1));
        below.sort_by_key(|found| found.id);
        assert_eq!(
            below,
            vec![key(2), key(3), key(4)],
            "children reached either way, and their children under them"
        );
        assert!(
            graph.descendants_of(&key(4)).is_empty(),
            "a leaf has nothing below it"
        );

        let looping = TicketGraph {
            relations: vec![
                relation(2, 1, RelationKind::Parent),
                relation(1, 2, RelationKind::Parent),
            ],
            ..TicketGraph::default()
        };
        assert_eq!(
            looping.descendants_of(&key(1)),
            vec![key(2)],
            "a cycle already in the data is walked once and no further"
        );
    }

    #[test]
    fn reparenting_rewrites_both_halves_of_the_hierarchy_link() {
        let mut graph = TicketGraph {
            relations: vec![
                relation(3, 1, RelationKind::Parent),
                relation(1, 3, RelationKind::Child),
                relation(3, 9, RelationKind::Related),
            ],
            ..TicketGraph::default()
        };

        graph.reparent(&key(3), Some(&key(2)));

        assert_eq!(graph.parents_of(&key(3)), vec![key(2)]);
        assert!(
            graph.children_of(&key(1)).is_empty(),
            "the parent it left stops naming it, which no single-sided write would do"
        );
        assert_eq!(graph.children_of(&key(2)), vec![key(3)]);
        assert_eq!(
            graph.relations_from(&key(3)).len(),
            2,
            "the related link is not a hierarchy link and is left alone"
        );

        graph.reparent(&key(3), None);

        assert!(graph.parents_of(&key(3)).is_empty());
        assert!(graph.children_of(&key(2)).is_empty());
        assert_eq!(
            graph.relations_from(&key(3)),
            vec![&relation(3, 9, RelationKind::Related)]
        );
    }

    fn comment_at(id: i64, comment_id: i64, at: &str) -> CommentRecord {
        CommentRecord {
            ticket: key(id),
            comment_id,
            created_at: ts(at),
            author: None,
            text: format!("comment {comment_id}"),
            html: String::new(),
        }
    }

    fn transition(id: i64, revision: i64) -> HistoryRecord {
        HistoryRecord {
            ticket: key(id),
            revision,
            changed_at: ts("2026-01-01T00:00:00Z"),
            changed_by: None,
            field_name: "State".into(),
            old_value: None,
            new_value: Some("Doing".into()),
        }
    }

    /// Every answer read out of the lookups matches the same question asked of
    /// a graph built from the rows as they now stand. A mutation that forgot to
    /// drop the lookups would keep answering with the graph as it was.
    #[test]
    fn every_mutation_leaves_the_lookups_answering_for_the_rows_as_they_stand() {
        let mut graph = TicketGraph {
            relations: vec![
                relation(2, 1, RelationKind::Parent),
                relation(1, 3, RelationKind::Child),
            ],
            artifacts: vec![ArtifactLink {
                work_item: key(2),
                kind: ArtifactKind::Build(7),
                name: "Integrated in build".into(),
            }],
            comments: vec![comment_at(2, 1, "2026-01-01T00:00:00Z")],
            history: vec![transition(2, 1)],
            ..TicketGraph::default()
        };

        let check = |graph: &TicketGraph, what: &str| {
            let fresh = TicketGraph {
                relations: graph.relations.clone(),
                artifacts: graph.artifacts.clone(),
                comments: graph.comments.clone(),
                history: graph.history.clone(),
                ..TicketGraph::default()
            };
            for id in 1..=4 {
                assert_eq!(
                    graph.children_of(&key(id)),
                    fresh.children_of(&key(id)),
                    "{what}"
                );
                assert_eq!(
                    graph.parents_of(&key(id)),
                    fresh.parents_of(&key(id)),
                    "{what}"
                );
                assert_eq!(
                    graph.artifacts_for(&key(id)),
                    fresh.artifacts_for(&key(id)),
                    "{what}"
                );
                assert_eq!(
                    graph.comments_for(&key(id)),
                    fresh.comments_for(&key(id)),
                    "{what}"
                );
                assert_eq!(
                    graph.history_for(&key(id)),
                    fresh.history_for(&key(id)),
                    "{what}"
                );
            }
        };

        check(&graph, "as built");

        graph.reparent(&key(2), Some(&key(4)));
        check(&graph, "after a reparent");

        graph.replace_relations_from(&key(4), vec![relation(4, 3, RelationKind::Child)]);
        check(&graph, "after relations were replaced");

        graph.replace_details(
            &key(2),
            WorkItemDetails {
                comments: vec![comment_at(2, 5, "2026-02-01T00:00:00Z")],
                history: vec![transition(2, 2)],
            },
        );
        check(&graph, "after details were replaced");

        graph.add_comment(comment_at(2, 6, "2026-03-01T00:00:00Z"));
        check(&graph, "after a comment was posted");

        graph.forget(&key(2));
        check(&graph, "after a work item was forgotten");
    }

    fn ids_of(entries: &[FamilyTreeEntry]) -> Vec<i64> {
        entries.iter().map(|entry| entry.key.id).collect()
    }

    fn tree_view(entries: &[FamilyTreeEntry]) -> Vec<(i64, &str, bool)> {
        entries
            .iter()
            .map(|entry| (entry.key.id, entry.prefix.as_str(), entry.is_current))
            .collect()
    }

    #[test]
    fn the_tree_draws_the_chain_the_siblings_and_the_children_and_nothing_else() {
        let graph = TicketGraph {
            relations: vec![
                relation(10, 1, RelationKind::Parent),
                relation(11, 1, RelationKind::Parent),
                // What hangs off the sibling of the current work item's
                // parent, which the pane has no business drawing.
                relation(100, 10, RelationKind::Parent),
                relation(110, 11, RelationKind::Parent),
                relation(111, 11, RelationKind::Parent),
                relation(112, 11, RelationKind::Parent),
                relation(1110, 111, RelationKind::Parent),
                relation(1111, 111, RelationKind::Parent),
                relation(11100, 1110, RelationKind::Parent),
            ],
            ..TicketGraph::default()
        };
        let tree = graph.visible_family_tree(&key(111));
        assert_eq!(
            tree_view(&tree),
            vec![
                (1, "  ", false),
                (11, "  └─", false),
                (110, "    ├─", false),
                (111, "    ├─", true),
                (1110, "    │ ├─", false),
                (1111, "    │ └─", false),
                (112, "    └─", false),
            ],
            "one row per ancestor, the siblings beside, the children under"
        );
        assert_eq!((tree.more_siblings, tree.more_children), (0, 0));
        let ids = ids_of(&tree);
        assert!(
            !ids.contains(&10) && !ids.contains(&100),
            "an uncle and its subtree stay out: {ids:?}"
        );
        assert!(!ids.contains(&11100), "and so does a grandchild: {ids:?}");
    }

    #[test]
    fn a_current_at_the_root_stands_alone_over_its_children() {
        let graph = TicketGraph {
            relations: vec![
                relation(2, 1, RelationKind::Parent),
                relation(3, 1, RelationKind::Parent),
            ],
            ..TicketGraph::default()
        };
        let tree = graph.visible_family_tree(&key(1));
        assert_eq!(
            tree_view(&tree),
            vec![(1, "  ", true), (2, "  ├─", false), (3, "  └─", false)]
        );
        assert_eq!((tree.more_siblings, tree.more_children), (0, 0));
    }

    #[test]
    fn the_sibling_window_keeps_its_size_wherever_the_current_sits() {
        let graph = TicketGraph {
            relations: (100..115)
                .map(|id| relation(id, 1, RelationKind::Parent))
                .collect(),
            ..TicketGraph::default()
        };
        // The room a short side leaves goes to the other one, so the window is
        // seven rows deep at either end of the fifteen as well as in the
        // middle.
        for (current, shown) in [
            (100, (100..107).collect::<Vec<_>>()),
            (107, (104..111).collect()),
            (114, (108..115).collect()),
        ] {
            let tree = graph.visible_family_tree(&key(current));
            assert_eq!(
                ids_of(&tree),
                std::iter::once(1).chain(shown).collect::<Vec<_>>(),
                "the window around {current}"
            );
            assert_eq!(tree.more_siblings, 8, "and what it left out of {current}");
        }
        let tree = graph.visible_family_tree(&key(100));
        assert_eq!(
            tree.last().map(|entry| entry.prefix.as_str()),
            Some("  ├─"),
            "the `… more siblings` line below is what closes the level"
        );
    }

    #[test]
    fn the_children_stop_at_the_cap_and_say_how_many_are_left() {
        let graph = TicketGraph {
            relations: std::iter::once(relation(2, 1, RelationKind::Parent))
                .chain((100..125).map(|id| relation(id, 2, RelationKind::Parent)))
                .collect(),
            ..TicketGraph::default()
        };
        let tree = graph.visible_family_tree(&key(2));
        assert_eq!(
            ids_of(&tree),
            vec![1, 2].into_iter().chain(100..120).collect::<Vec<_>>()
        );
        assert_eq!(tree.more_children, 5);
        assert_eq!(
            tree.last().map(|entry| entry.prefix.as_str()),
            Some("    ├─"),
            "the `… more children` line below is what closes the level"
        );
    }

    #[test]
    fn primary_parent_stays_in_the_tree_and_extra_parents_stay_out() {
        let graph = TicketGraph {
            relations: vec![
                relation(2, 1, RelationKind::Parent),
                relation(2, 8, RelationKind::Parent),
                relation(3, 2, RelationKind::Parent),
            ],
            ..TicketGraph::default()
        };
        let family = graph.family(&key(2));
        assert_eq!(family.ancestors, vec![key(1)]);
        assert_eq!(family.extra_parents, vec![key(8)]);

        let entries = graph.visible_family_tree(&key(2));
        assert_eq!(ids_of(&entries), vec![1, 2, 3]);
        assert!(!ids_of(&entries).contains(&8));
    }

    #[test]
    fn cycles_and_the_depth_limit_bound_the_family_tree() {
        let graph = TicketGraph {
            relations: vec![
                relation(1, 2, RelationKind::Parent),
                relation(2, 1, RelationKind::Parent),
                relation(1, 9, RelationKind::Related),
            ],
            ..TicketGraph::default()
        };
        let family = graph.family(&key(1));
        let entries = graph.visible_family_tree(&key(1));

        assert_eq!(family.ancestors, vec![key(2)]);
        assert_eq!(
            ids_of(&entries),
            vec![2, 1],
            "the repeating edge is dropped"
        );
        assert!(
            !ids_of(&entries).contains(&9),
            "non-family links stay out of the tree"
        );

        let deep = TicketGraph {
            relations: (1..20)
                .map(|id| relation(id + 1, id, RelationKind::Parent))
                .collect(),
            ..TicketGraph::default()
        };
        let entries = deep.visible_family_tree(&key(20));
        assert!(entries.len() <= MAX_ANCESTOR_DEPTH + 1);
        assert_eq!(entries.last().map(|entry| entry.key.id), Some(20));
        assert!(
            entries
                .iter()
                .all(|entry| entry.prefix.chars().count() < 40)
        );
    }
}
