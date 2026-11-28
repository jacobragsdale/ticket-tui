//! Background sync with Azure DevOps: a worker thread pulls work items on
//! request, writes them to SQLite, and hands the reloaded rows back to the
//! main thread, which owns the timer that decides when to ask.

use std::cell::Cell;
use std::collections::HashSet;
use std::path::PathBuf;
use std::slice;
use std::sync::mpsc::{self, Receiver, Sender, TryRecvError};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow};
use serde_json::Value;

use crate::azure::{self, AzureClient, AzureConfig, SyncBatch};
use crate::classification::ClassificationNode;
use crate::db::{self, SqliteTicketRepository};
use crate::edit::{EditApplied, EditRejection, EditRequest};
use crate::markdown;
use crate::model::{
    CommentRecord, CompletionOptions, DetailsUpdate, Identity, Pipeline, PrBuild, PrThread,
    PullRequest, RelationKind, RelationRecord, Repo, Run, StateCatalog, StateOption,
    StoredWorkItem, Ticket, TicketGraph, TicketKey, WorkItemDetails,
};
use crate::search::SearchDocuments;
use crate::timestamp::Timestamp;

/// How long the worker will wait out a throttled request the user is waiting
/// on before trying it again. A longer wait than this is not worth freezing the
/// queue for: the request is refused, and says when to try again.
const MAX_THROTTLE_WAIT: Duration = Duration::from_secs(60);

/// How far consecutive throttles may push the timer out. Ten minutes is long
/// enough to be out of a throttling window and short enough that a project that
/// came back is picked up while somebody is still looking at it.
const MAX_BACKOFF: Duration = Duration::from_secs(600);

/// What a request refused twice for throttling says. It names the wait rather
/// than the status code, because waiting is the only thing to do about it.
fn throttled_message(delay: Duration) -> String {
    format!(
        "Azure DevOps is throttling requests; try again in {}s",
        delay.as_secs()
    )
}

/// How long a timer pull may go without asking for the project's whole id
/// list. The list is the size of the project and says only what was deleted,
/// which is rare, so a work item sent to the recycle bin lingers here for at
/// most this long; `r` and a full pull always ask.
const RECONCILE_EVERY: Duration = Duration::from_secs(600);

/// The most changed work items whose comments and history an incremental pull
/// reads eagerly, two requests each. Beyond it the settle fetch reads what is
/// actually looked at.
const EAGER_DETAILS_CAP: usize = 10;

/// What asked for a pull. A timer pull is silent unless it fails; a keypress
/// reports itself either way.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PullOrigin {
    Timer,
    User,
}

/// What a write to a pull request is asking for.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PrAction {
    /// Merge it, with the options the form named.
    Complete(CompletionOptions),
    Abandon,
    /// Turn auto-complete on or off, leaving how it lands as it was.
    AutoComplete(bool),
    /// Turn auto-complete on, landing with the options the form named.
    AutoCompleteWith(CompletionOptions),
}

/// The document one pull-request action is written as. Completing carries the
/// head commit the copy being acted on was read at, so a merge that raced
/// somebody else's push is refused by Azure DevOps rather than landing over it.
#[must_use]
pub fn pull_request_patch(action: &PrAction, me: Option<&str>) -> Value {
    match action {
        PrAction::Complete(options) => serde_json::json!({
            "status": "completed",
            "lastMergeSourceCommit": { "commitId": options.last_merge_source_commit },
            "completionOptions": {
                "mergeStrategy": options.strategy.as_api(),
                "deleteSourceBranch": options.delete_source,
                "transitionWorkItems": options.transition_work_items,
            },
        }),
        PrAction::Abandon => serde_json::json!({ "status": "abandoned" }),
        PrAction::AutoComplete(true) => {
            serde_json::json!({ "autoCompleteSetBy": { "id": me.unwrap_or_default() } })
        }
        PrAction::AutoComplete(false) => serde_json::json!({ "autoCompleteSetBy": null }),
        PrAction::AutoCompleteWith(options) => serde_json::json!({
            "autoCompleteSetBy": { "id": me.unwrap_or_default() },
            "completionOptions": {
                "mergeStrategy": options.strategy.as_api(),
                "deleteSourceBranch": options.delete_source,
                "transitionWorkItems": options.transition_work_items,
            },
        }),
    }
}

/// Work for the sync thread, done in the order it arrives: an edit queued
/// before a pull is written before that pull reads.
#[derive(Clone, Debug)]
pub enum SyncRequest {
    /// Replace every local work item with a fresh copy from Azure DevOps.
    Pull(PullOrigin),
    /// Write one field of one work item back to Azure DevOps.
    Edit(EditRequest),
    /// Rewrite one comment already on one work item; `text` is Markdown, as
    /// a `Comment`'s is.
    EditComment {
        key: TicketKey,
        comment_id: i64,
        text: String,
    },
    /// Read one work item's comments and revision history, for a work item
    /// whose stored details are behind the revision on screen.
    Details(TicketKey),
    /// Read the project's team members, for the assignee picker. Asked for once
    /// a session, the first time that picker opens.
    Identities,
    /// Read one repository's branches, for the branch picker a run is started
    /// from. Asked for when the picker opens on a cache that is empty or over
    /// ten minutes old.
    Branches(String),
    /// Start one pipeline on one branch.
    TriggerRun { pipeline_id: i64, branch: String },
    /// Stop one run, or retry the jobs that failed in it.
    RunAction { run_id: i64, retry: bool },
    /// Complete, abandon, or set auto-complete on one pull request.
    PullRequestAction {
        repo_id: String,
        id: i64,
        action: PrAction,
    },
    /// Leave one comment on one pull request, as a thread of its own.
    CommentOnPullRequest {
        repo_id: String,
        id: i64,
        text: String,
    },
    /// Link one work item to one pull request. The link is written on the work
    /// item, so the next pull is what puts it on that work item's Related.
    LinkWorkItem {
        repo_id: String,
        id: i64,
        work_item: i64,
    },
    /// Link one work item to one branch, making the branch first — at the
    /// head of `create_from`, a ref as stored — when it is not there yet.
    LinkBranch {
        repo_id: String,
        branch: String,
        work_item: i64,
        create_from: Option<String>,
    },
    /// Record one vote on one pull request, as the signed-in user.
    VotePullRequest { repo_id: String, id: i64, vote: i8 },
    /// Approve or reject one approval, with an optional word about why.
    AnswerApproval {
        id: String,
        approve: bool,
        comment: String,
    },
    /// Read the project's iteration and area trees, for the two node pickers.
    /// Asked for once a session, the first time either one opens on a cache
    /// that is empty or over an hour old.
    ClassificationNodes,
    /// Leave one comment on one work item. `text` is what was typed, as plain
    /// text; the worker turns it into the rich text Azure DevOps stores.
    Comment { key: TicketKey, text: String },
    /// Read the work item types the project's process offers, for the Type
    /// field of the new-work-item form. Asked for once a session, the first
    /// time that form opens.
    WorkItemTypes,
    /// Add one work item to the project. `patch` sets its fields and nothing
    /// else: the parent travels as a link, which the client appends.
    Create {
        work_item_type: String,
        patch: Vec<Value>,
        parent: Option<i64>,
    },
    /// Move one work item under a different parent, or out from under the one
    /// it has when `new_parent` is `None`. The relation index a removal needs
    /// is only knowable from a copy read now, so the worker reads the work item
    /// itself rather than being told where the link sits.
    Reparent {
        key: TicketKey,
        new_parent: Option<i64>,
    },
    /// Move one work item to the project's recycle bin, and forget it here.
    Delete(TicketKey),
}

/// What the sync thread sends back.
#[derive(Debug)]
pub enum SyncEvent {
    /// The signed-in display name, sent once after the first connect.
    DisplayName(String),
    /// One repository's branches, as short names.
    Branches {
        repo_id: String,
        branches: Vec<String>,
    },
    /// A run this session started, stopped or retried, or why it could not be.
    RunStarted(Result<Run, String>),
    /// One approval this session answered, or why it could not be.
    ApprovalAnswered(Result<String, String>),
    /// One pull request this session wrote to, as Azure DevOps answered, or
    /// why it could not be.
    PullRequestUpdated(Result<Box<PullRequest>, String>),
    /// One comment this session left on a pull request.
    PullRequestCommented(Result<(i64, PrThread), String>),
    /// One work item this session linked to a pull request, as the pull
    /// request and the work item, or why it could not be.
    WorkItemLinked(Result<(i64, i64), String>),
    /// One work item this session linked to a branch, as the work item, the
    /// repository and the branch, or why it could not be.
    BranchLinked(Result<(i64, String, String), String>),
    /// One vote this session recorded — the pull request and the vote — or the
    /// pull request and why it could not be, so the glyph goes back.
    Voted(Result<(i64, i8), (i64, String)>),
    /// A request finished, successfully or not.
    Finished {
        origin: PullOrigin,
        outcome: SyncOutcome,
        /// How long Azure DevOps asked to be left alone before the next pull,
        /// for a pull that still landed its data: the rate-limit budget ran out
        /// on the way through, or a request inside the pull was turned away
        /// while the pull as a whole went on. `None` when nothing throttled.
        pause: Option<Duration>,
    },
    /// A read on the side of a pull failed — the repositories, the pipelines
    /// or the pull requests — while the pull itself landed. Said so a code
    /// project that will not answer is not mistaken for one with nothing in
    /// it.
    Warning(String),
    /// One edit landed — and is in SQLite, unless [`SyncEvent::CacheMissed`]
    /// follows — or was refused and changes nothing.
    Edited(Box<Result<EditApplied, EditRejection>>),
    /// One work item's comments and revision history were read, or could not
    /// be.
    Details(Box<DetailsOutcome>),
    /// The project's team members, already stored. Empty when they could not be
    /// read, which is not worth reporting: the assignee picker already offers
    /// everybody the database has seen.
    Identities(Vec<Identity>),
    /// The project's iteration and area trees, flattened and already stored.
    /// Empty when they could not be read, which is not worth reporting: both
    /// pickers already offer every path the database has seen.
    ClassificationNodes(Vec<ClassificationNode>),
    /// One comment landed and is already written to SQLite — unless
    /// [`SyncEvent::CacheMissed`] follows — or was refused and nothing was
    /// written at all.
    Commented(Box<Result<CommentRecord, CommentRejection>>),
    /// The work item types the project's process offers, already stored. Empty
    /// when they could not be read, which is not worth reporting: the type
    /// picker already offers every type the database has seen.
    WorkItemTypes(Vec<String>),
    /// One work item was created and is already written to SQLite — unless
    /// [`SyncEvent::CacheMissed`] follows — or was refused and nothing was
    /// written at all.
    Created(Box<Result<CreatedWorkItem, CreateRejection>>),
    /// One work item was moved under a different parent and is already written
    /// to SQLite — unless [`SyncEvent::CacheMissed`] follows — or was refused
    /// and the graph has to go back the way it was.
    Reparented(Box<Result<ReparentApplied, ReparentRejection>>),
    /// One work item went to the recycle bin and is already out of SQLite —
    /// unless [`SyncEvent::CacheMissed`] follows — or was refused and is still
    /// exactly where it was.
    Deleted(Box<Result<TicketKey, DeleteRejection>>),
    /// A write Azure DevOps took whose copy SQLite would not: the answer
    /// before this one carries what Azure DevOps kept, and the file is behind
    /// it until the next pull. Sent after that answer, so the row on screen
    /// settles first and the message that follows is not mistaken for a
    /// refusal to try again.
    CacheMissed(String),
    /// The worker thread is gone and no further events will arrive.
    Stopped,
}

/// A work item Azure DevOps moved, as the answer to a reparent came back: the
/// row, the links it now carries, and the parent those links name — all three
/// already written to SQLite.
#[derive(Clone, Debug)]
pub struct ReparentApplied {
    pub ticket: Ticket,
    pub relations: Vec<RelationRecord>,
    /// The parent the stored copy hangs under, or `None` for one that now
    /// hangs under nothing. Read from `relations` rather than from the request,
    /// so the graph settles on what the server did and not on what was asked.
    pub parent: Option<TicketKey>,
}

/// A move that did not land, so the graph goes back the way it was.
#[derive(Clone, Debug)]
pub struct ReparentRejection {
    pub key: TicketKey,
    /// Whether the work item changed under us between the read and the write,
    /// which a fresh pull fixes. A cycle Azure DevOps refused is not one of
    /// these — the revision test passed and the rule did not — so it is
    /// reported in Azure DevOps's own words and the move is simply put back.
    /// The picker cannot offer a descendant, so this only ever happens to a
    /// graph the project has already moved on from.
    pub conflict: bool,
    pub message: String,
}

/// A work item Azure DevOps stored, as the answer to a create came back: the
/// row and the links it carries, both already written to SQLite.
#[derive(Clone, Debug)]
pub struct CreatedWorkItem {
    pub ticket: Ticket,
    pub relations: Vec<RelationRecord>,
}

/// A work item that was never created. It names nothing, because there is no
/// id to name: only what Azure DevOps said is left to report.
#[derive(Clone, Debug)]
pub struct CreateRejection {
    pub message: String,
}

/// A work item that is still there. It names the one the delete was for, so the
/// row can stop waiting on it.
#[derive(Clone, Debug)]
pub struct DeleteRejection {
    pub key: TicketKey,
    pub message: String,
}

/// How one details request ended. A failure names the work item it was for, so
/// the main thread can stop asking about that one rather than about all of
/// them.
#[derive(Debug)]
pub enum DetailsOutcome {
    Fetched(DetailsUpdate),
    Failed { key: TicketKey, message: String },
}

/// A comment that never landed. It names the work item it was typed on, so the
/// row can stop waiting on it, and carries what Azure DevOps said.
#[derive(Clone, Debug)]
pub struct CommentRejection {
    pub key: TicketKey,
    pub message: String,
}

/// How much of the project one pull asked Azure DevOps for.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SyncMode {
    /// Every work item, replacing the stored rows wholesale. Used when there is
    /// no watermark to start from: a fresh file, a rebuilt schema, or
    /// `ticket-tui sync --full`.
    Full,
    /// Only the work items edited since the stored watermark, plus whatever the
    /// project no longer lists.
    Incremental,
}

/// What a pull that landed says for itself. A full pull counts the work items
/// it stored; an incremental one counts what actually moved, which on a quiet
/// project is usually a handful or none.
#[must_use]
pub fn pull_summary(mode: SyncMode, count: usize, extras: PulledExtras) -> String {
    let extras = extras.wording();
    match mode {
        SyncMode::Full => format!("Synced {count} work items{extras}"),
        SyncMode::Incremental if count == 1 => format!("Synced 1 change{extras}"),
        SyncMode::Incremental => format!("Synced {count} changes{extras}"),
    }
}

/// What a pull brought down beside the work items, for the wording. Each is
/// named only when there is one, so a project with no pipelines never reads
/// `0 pipelines`.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct PulledExtras {
    pub repos: usize,
    pub pipelines: usize,
    pub runs: usize,
    pub pull_requests: usize,
}

impl PulledExtras {
    /// What the snapshot a pull answered with holds.
    #[must_use]
    pub fn of(snapshot: &Snapshot) -> Self {
        Self {
            repos: snapshot.repos.len(),
            pipelines: snapshot.pipelines.len(),
            runs: snapshot.runs.len(),
            pull_requests: snapshot.pull_requests.len(),
        }
    }

    fn wording(self) -> String {
        [
            (self.repos, "repo", "repos"),
            (self.pipelines, "pipeline", "pipelines"),
            (self.runs, "run", "runs"),
            (self.pull_requests, "pull request", "pull requests"),
        ]
        .into_iter()
        .filter(|(count, _, _)| *count > 0)
        .map(|(count, one, many)| {
            let noun = if count == 1 { one } else { many };
            format!(", {count} {noun}")
        })
        .collect()
    }
}

/// How many pull requests one pull will read the work items and build policy
/// of. A busy project moves more than this between ticks; the rest wait for
/// the next one rather than costing a hundred requests now.
const PR_REFRESH_BUDGET: usize = 30;

/// How far back the revisions feed is first read: half a year, the window the
/// board's age percentiles are taken over.
const REVISIONS_WINDOW_SECONDS: i64 = 183 * 24 * 60 * 60;

/// How many pages of the revisions feed one pull reads at most. A page holds
/// up to a thousand revisions.
const REVISION_PAGES_PER_PULL: usize = 20;

/// Everything one reload hands the main thread: the rows, what search needs of
/// them, the links between them, the process states they move through, and the
/// project's repositories. The tabs that follow add their own slices, so the
/// main thread applies one snapshot rather than one event per table.
#[derive(Debug)]
pub struct Snapshot {
    pub tickets: Vec<Ticket>,
    pub search_documents: SearchDocuments,
    pub graph: TicketGraph,
    /// The states each work item type allows, empty until a sync cached them.
    pub states: StateCatalog,
    /// The project's Git repositories, which every tab reads to turn a
    /// repository GUID into a name. Empty until a pull has fetched them.
    pub repos: Vec<Repo>,
    /// The project's pipelines and the newest window of their runs.
    pub pipelines: Vec<Pipeline>,
    pub runs: Vec<Run>,
    /// The project's pull requests: every active one, and a window of those
    /// recently closed.
    pub pull_requests: Vec<PullRequest>,
    /// The sprints the configured teams are in, as the pull read them. Empty
    /// without a team, and then `@current` is read off the iteration dates.
    pub team_iterations: Vec<String>,
    /// The web board's signals for every row, which the query language's
    /// `age:`, `quiet:` and `is:` tokens read.
    pub signals: std::sync::Arc<crate::signals::SignalSet>,
}

impl Snapshot {
    /// Everything the database holds that the screens show, read in one go.
    /// The sync worker and the watcher's reload both come through here, so a
    /// reload after another process wrote keeps the tabs and the team sprint.
    pub fn load(repository: &SqliteTicketRepository) -> Result<Self> {
        let tickets = repository.load_all()?;
        let graph = repository.load_graph()?;
        let states = repository.load_type_states()?;
        let repos = repository.load_repos()?;
        let pipelines = repository.load_pipelines()?;
        let runs = repository.load_runs()?;
        let pull_requests = repository.load_pull_requests()?;
        let team_iterations = db::team_iterations(repository.meta(db::TEAM_ITERATION_KEY)?);
        let nodes = repository.load_classification_nodes()?;
        let current = if team_iterations.is_empty() {
            crate::classification::current_iteration(&nodes, Timestamp::now().local_date())
                .map(|node| node.path.clone())
                .into_iter()
                .collect()
        } else {
            team_iterations.clone()
        };
        let signals = crate::signals::compute(&crate::signals::Inputs {
            tickets: &tickets,
            revisions: &repository.load_revisions()?,
            graph: &graph,
            pull_requests: &pull_requests,
            states: &states,
            sprints: &crate::classification::SprintCalendar::new(&nodes, current),
            blocked_tag: "Blocked",
            now: Timestamp::now(),
        });
        let mut snapshot = Self::with_graph(tickets, graph);
        snapshot.signals = std::sync::Arc::new(signals);
        Ok(snapshot
            .with_states(states)
            .with_repos(repos)
            .with_pipelines(pipelines, runs)
            .with_pull_requests(pull_requests)
            .with_team_iterations(team_iterations))
    }

    #[must_use]
    pub fn new(tickets: Vec<Ticket>) -> Self {
        Self::with_graph(tickets, TicketGraph::default())
    }

    #[must_use]
    pub fn with_graph(tickets: Vec<Ticket>, graph: TicketGraph) -> Self {
        let search_documents = SearchDocuments::prepare(&tickets);
        Self {
            tickets,
            search_documents,
            graph,
            states: StateCatalog::default(),
            repos: Vec::new(),
            pipelines: Vec::new(),
            runs: Vec::new(),
            pull_requests: Vec::new(),
            team_iterations: Vec::new(),
            signals: std::sync::Arc::default(),
        }
    }

    /// The cached work item type states that came out of the same database
    /// read, so the state picker and the rows never disagree.
    #[must_use]
    pub fn with_states(mut self, states: StateCatalog) -> Self {
        self.states = states;
        self
    }

    #[must_use]
    pub fn ticket_count(&self) -> usize {
        self.tickets.len()
    }

    /// The project's repositories, read alongside these rows.
    #[must_use]
    pub fn with_repos(mut self, repos: Vec<Repo>) -> Self {
        self.repos = repos;
        self
    }

    /// The work item type states read alongside these rows.
    #[must_use]
    pub const fn states(&self) -> &StateCatalog {
        &self.states
    }

    #[must_use]
    pub fn repos(&self) -> &[Repo] {
        &self.repos
    }

    /// The pipelines and runs read alongside these rows.
    #[must_use]
    pub fn with_pipelines(mut self, pipelines: Vec<Pipeline>, runs: Vec<Run>) -> Self {
        self.pipelines = pipelines;
        self.runs = runs;
        self
    }

    #[must_use]
    pub fn with_pull_requests(mut self, pull_requests: Vec<PullRequest>) -> Self {
        self.pull_requests = pull_requests;
        self
    }

    #[must_use]
    pub fn with_team_iterations(mut self, team_iterations: Vec<String>) -> Self {
        self.team_iterations = team_iterations;
        self
    }

    #[must_use]
    pub fn pipelines(&self) -> &[Pipeline] {
        &self.pipelines
    }

    #[must_use]
    pub fn pull_requests(&self) -> &[PullRequest] {
        &self.pull_requests
    }

    #[must_use]
    pub fn runs(&self) -> &[Run] {
        &self.runs
    }
}

/// How one request ended.
#[derive(Debug)]
pub enum SyncOutcome {
    /// Work items already written to SQLite and read back from it, so memory
    /// and the database hold the same rows.
    Pulled {
        /// Boxed: a snapshot carries the whole project — rows, graph, states,
        /// repositories, pipelines and runs — and every other outcome is a
        /// few words.
        snapshot: Box<Snapshot>,
        mode: SyncMode,
        /// Work items stored, for a full pull; work items changed or removed,
        /// for an incremental one.
        count: usize,
    },
    /// Azure DevOps was reached and had nothing new: the database was not
    /// written, so the rows already in memory still match it and nothing is
    /// reloaded. The pull still happened, so the last-synced time moves.
    Unchanged,
    Failed(String),
    /// Azure DevOps turned the pull away to shed load, naming how long to leave
    /// it. Nothing was written and nothing is wrong: the timer holds off and the
    /// title says so, rather than an error toast arriving every minute.
    Throttled {
        retry_after: Duration,
    },
}

/// The greatest `System.ChangedDate` in a batch, which is where the next
/// incremental pull starts. Taking it from the work items rather than from the
/// clock is the whole point: a client whose clock runs fast would otherwise
/// skip past edits it never saw.
#[must_use]
pub fn watermark_of(tickets: &[Ticket]) -> Option<Timestamp> {
    tickets.iter().map(|ticket| ticket.changed_at).max()
}

/// Where work items come from. `AzureClient` implements it; tests use a fake so
/// the worker can be exercised without a network.
pub trait WorkItemSource {
    /// Every work item in the project.
    fn pull(&self) -> Result<SyncBatch>;
    /// Only the work items edited at or after `watermark`.
    fn pull_changed_since(&self, watermark: Timestamp) -> Result<SyncBatch>;
    /// Every work item id the project still has, which is what tells a pull
    /// which stored rows have been deleted.
    fn list_ids(&self) -> Result<Vec<i64>>;
    /// The WIQL condition this source's pulls are narrowed by, once whatever
    /// it derives from — a team's area paths — has been read. `None` for a
    /// source that only knows what it was configured with.
    fn scope_condition(&self) -> Result<Option<String>> {
        Ok(None)
    }
    /// The named work items whatever the scope says, for the parents a pull's
    /// rows hang off. A source that cannot answers with nothing.
    fn fetch_by_ids(&self, _ids: &[i64]) -> Result<SyncBatch> {
        Ok(SyncBatch::default())
    }
    /// The sprints the configured teams are in, and none without a team.
    fn team_current_iterations(&self) -> Result<Vec<String>> {
        Ok(Vec::new())
    }
    /// The configured teams' capacity for the sprints either side of the
    /// current one and the current one, and none without a team.
    fn team_capacity(&self) -> Result<Vec<crate::model::SprintCapacity>> {
        Ok(Vec::new())
    }
    /// Display name of the signed-in user, used to mark their own work items.
    fn display_name(&self) -> Result<Option<String>>;
    /// The project's Git repositories, and the project's own GUID. One cheap
    /// request, made on every pull; a source with no repositories to offer
    /// answers with none rather than failing the pull.
    fn repositories(&self) -> Result<(Vec<Repo>, Option<String>)> {
        Ok((Vec::new(), None))
    }
    /// One repository's branches, as short names, for the branch picker.
    fn branches(&self, _repo_id: &str) -> Result<Vec<String>> {
        Ok(Vec::new())
    }
    /// Starts one pipeline on one branch, answering with the run.
    fn trigger_run(&self, _pipeline_id: i64, _branch: &str) -> Result<Run> {
        Err(anyhow!("this source cannot start pipelines"))
    }
    /// Stops one run, or retries the jobs that failed in it.
    fn run_action(&self, _run_id: i64, _retry: bool) -> Result<Run> {
        Err(anyhow!("this source cannot act on runs"))
    }
    /// Approves or rejects one approval.
    fn answer_approval(&self, _id: &str, _approve: bool, _comment: &str) -> Result<()> {
        Err(anyhow!("this source cannot answer approvals"))
    }
    /// The signed-in user's own id, for writes made in their name.
    fn my_id(&self) -> Result<Option<String>> {
        Ok(None)
    }
    /// Completes, abandons, or sets auto-complete on one pull request.
    fn pull_request_action(
        &self,
        _repo_id: &str,
        _id: i64,
        _action: PrAction,
        _me: Option<&str>,
    ) -> Result<PullRequest> {
        Err(anyhow!("this source cannot write to pull requests"))
    }
    /// Leaves one comment on a pull request.
    fn comment_on_pull_request(&self, _repo_id: &str, _id: i64, _text: &str) -> Result<PrThread> {
        Err(anyhow!("this source cannot comment on pull requests"))
    }
    /// Links one work item to one pull request. The link is kept on the work
    /// item, which is why the project the pull request lives in has to be
    /// named: the artifact URL carries it.
    fn link_work_item(
        &self,
        _project_id: &str,
        _repo_id: &str,
        _id: i64,
        _work_item: i64,
    ) -> Result<()> {
        Err(anyhow!("this source cannot link work items"))
    }
    /// Makes one branch at the head of another, named as a ref is stored.
    fn create_branch(&self, _repo_id: &str, _name: &str, _from_ref: &str) -> Result<()> {
        Err(anyhow!("this source cannot create branches"))
    }
    /// Links one work item to one branch, on the work item, as a pull request
    /// link is.
    fn link_branch(
        &self,
        _project_id: &str,
        _repo_id: &str,
        _branch: &str,
        _work_item: i64,
    ) -> Result<()> {
        Err(anyhow!("this source cannot link branches"))
    }
    /// The first comment of each thread on one pull request.
    fn pull_request_threads(&self, _repo_id: &str, _id: i64) -> Result<Vec<PrThread>> {
        Ok(Vec::new())
    }
    /// Records one vote on one pull request.
    fn vote_pull_request(
        &self,
        _repo_id: &str,
        _id: i64,
        _reviewer_id: &str,
        _vote: i8,
    ) -> Result<()> {
        Err(anyhow!("this source cannot vote on pull requests"))
    }
    /// The project's build definitions, and the newest window of runs. Two
    /// requests, made on every pull; a source with neither answers with none.
    fn pipelines(&self) -> Result<Vec<Pipeline>> {
        Ok(Vec::new())
    }
    fn runs(&self) -> Result<Vec<Run>> {
        Ok(Vec::new())
    }
    /// The project's pull requests in one status: `active`, `completed` or
    /// `abandoned`.
    fn pull_requests(&self, _status: &str, _top: usize) -> Result<Vec<PullRequest>> {
        Ok(Vec::new())
    }
    /// The work items one pull request says it closes.
    fn pull_request_work_items(&self, _repo_id: &str, _id: i64) -> Result<Vec<i64>> {
        Ok(Vec::new())
    }
    /// What the branch policies say about one pull request.
    fn pull_request_policy(&self, _project_id: &str, _id: i64) -> Result<Option<PrBuild>> {
        Ok(None)
    }
    /// Write one work item with a JSON Patch document, answering with the copy
    /// the server stored.
    fn patch_work_item(&self, id: i64, patch: &[Value]) -> Result<StoredWorkItem>;
    /// Add a work item to the project, answering with the copy the server
    /// stored. `fields` are the operations that set its fields and `parent` is
    /// the work item it hangs under. A source that cannot create one says so
    /// rather than pretending to have.
    fn create_work_item(
        &self,
        _work_item_type: &str,
        _fields: &[Value],
        _parent: Option<i64>,
    ) -> Result<StoredWorkItem> {
        Err(anyhow!("this source cannot create work items"))
    }
    /// Move one work item under `new_parent`, or out from under the parent it
    /// has when that is `None`, answering with the copy the server stored. The
    /// source reads the work item's current links itself: a parent is removed
    /// by the index it sits at, and only a copy read now knows that index. A
    /// source that cannot move one says so rather than pretending to have.
    fn reparent_work_item(&self, _id: i64, _new_parent: Option<i64>) -> Result<StoredWorkItem> {
        Err(anyhow!("this source cannot reparent work items"))
    }

    /// Move one work item to the project's recycle bin. A source that cannot
    /// says so rather than pretending to have, because a row taken off the
    /// table for a delete that never happened is a lie the next pull undoes.
    fn delete_work_item(&self, _id: i64) -> Result<()> {
        Err(anyhow!("this source cannot delete work items"))
    }

    /// One page of the project's reporting-revisions feed, from `token` or,
    /// with none, from `start`. A source with no such feed answers `None`.
    fn revisions(
        &self,
        _token: Option<&str>,
        _start: Option<Timestamp>,
    ) -> Result<Option<crate::model::RevisionsPage>> {
        Ok(None)
    }
    /// The states one work item type allows, which is what the state picker
    /// offers once a pull has cached them.
    fn work_item_type_states(&self, work_item_type: &str) -> Result<Vec<StateOption>>;
    /// Every work item type the project's process offers, which the Type field
    /// of the new-work-item form lists. A source that cannot read them answers
    /// with none, and the form falls back to the types the rows already carry.
    fn work_item_types(&self) -> Result<Vec<String>> {
        Ok(Vec::new())
    }
    /// One work item's comments and revision history. A source that cannot
    /// read them answers with none, which leaves the details pane showing what
    /// the work item itself says and nothing more.
    fn fetch_details(&self, _id: i64) -> Result<WorkItemDetails> {
        Ok(WorkItemDetails::default())
    }
    /// Everybody on the project's teams, which the assignee picker offers
    /// alongside the people already assigned work. A source that cannot list
    /// them answers with nobody, and the picker is none the worse for it.
    fn team_members(&self) -> Result<Vec<Identity>> {
        Ok(Vec::new())
    }
    /// The project's iteration and area trees, flattened, which the two node
    /// pickers offer alongside the paths the work items already carry. A source
    /// that cannot read them answers with nothing, and the pickers fall back.
    fn classification_nodes(&self) -> Result<Vec<ClassificationNode>> {
        Ok(Vec::new())
    }
    /// Leave one comment on a work item, answering with the record the server
    /// stored. `html` is the body as rich text. A source that cannot take one
    /// says so rather than pretending to have posted it, because a comment
    /// quietly dropped is worse than one refused.
    fn post_comment(&self, _id: i64, _html: &str) -> Result<CommentRecord> {
        Err(anyhow!("comments are not supported by this source"))
    }
    /// Rewrite one comment already on a work item, answering with the record
    /// the server stored. Only the comment's author may, which the server
    /// enforces rather than this.
    fn edit_comment(&self, _id: i64, _comment_id: i64, _html: &str) -> Result<CommentRecord> {
        Err(anyhow!("editing comments is not supported by this source"))
    }
    /// How long the responses read since this was last asked want to be left
    /// alone, from the rate-limit budget they reported. Reading it clears it. A
    /// source that reports no budget — every fake, and every response with room
    /// to spare — answers with nothing and is asked again at the usual time.
    fn throttled_for(&self) -> Option<Duration> {
        None
    }
}

impl WorkItemSource for AzureClient {
    fn revisions(
        &self,
        token: Option<&str>,
        start: Option<Timestamp>,
    ) -> Result<Option<crate::model::RevisionsPage>> {
        self.reporting_revisions(token, start).map(Some)
    }

    fn pull(&self) -> Result<SyncBatch> {
        self.fetch_all_work_items()
    }

    fn scope_condition(&self) -> Result<Option<String>> {
        AzureClient::scope_condition(self)
    }

    fn fetch_by_ids(&self, ids: &[i64]) -> Result<SyncBatch> {
        self.fetch_work_items(ids)
    }

    fn team_current_iterations(&self) -> Result<Vec<String>> {
        self.fetch_team_current_iterations()
    }

    fn team_capacity(&self) -> Result<Vec<crate::model::SprintCapacity>> {
        self.fetch_team_capacity()
    }

    fn repositories(&self) -> Result<(Vec<Repo>, Option<String>)> {
        self.fetch_repositories()
    }

    fn pipelines(&self) -> Result<Vec<Pipeline>> {
        self.fetch_pipelines()
    }

    fn runs(&self) -> Result<Vec<Run>> {
        self.fetch_runs()
    }

    fn pull_requests(&self, status: &str, top: usize) -> Result<Vec<PullRequest>> {
        self.fetch_pull_requests(status, top)
    }

    fn pull_request_work_items(&self, repo_id: &str, id: i64) -> Result<Vec<i64>> {
        self.fetch_pull_request_work_items(repo_id, id)
    }

    fn pull_request_policy(&self, project_id: &str, id: i64) -> Result<Option<PrBuild>> {
        self.fetch_pull_request_policy(project_id, id)
    }

    fn branches(&self, repo_id: &str) -> Result<Vec<String>> {
        self.fetch_branches(repo_id)
    }

    fn trigger_run(&self, pipeline_id: i64, branch: &str) -> Result<Run> {
        self.start_run(pipeline_id, branch)
    }

    fn run_action(&self, run_id: i64, retry: bool) -> Result<Run> {
        self.patch_run(run_id, retry)
    }

    fn answer_approval(&self, id: &str, approve: bool, comment: &str) -> Result<()> {
        self.answer_approval(id, approve, comment)
    }

    fn my_id(&self) -> Result<Option<String>> {
        self.fetch_my_id()
    }

    fn vote_pull_request(&self, repo_id: &str, id: i64, reviewer_id: &str, vote: i8) -> Result<()> {
        self.vote_pull_request(repo_id, id, reviewer_id, vote)
    }

    fn pull_request_action(
        &self,
        repo_id: &str,
        id: i64,
        action: PrAction,
        me: Option<&str>,
    ) -> Result<PullRequest> {
        self.patch_pull_request(repo_id, id, &pull_request_patch(&action, me))
    }

    fn comment_on_pull_request(&self, repo_id: &str, id: i64, text: &str) -> Result<PrThread> {
        self.post_pull_request_comment(repo_id, id, text)
    }

    fn link_work_item(
        &self,
        project_id: &str,
        repo_id: &str,
        id: i64,
        work_item: i64,
    ) -> Result<()> {
        self.link_pull_request(project_id, repo_id, id, work_item)
    }

    fn create_branch(&self, repo_id: &str, name: &str, from_ref: &str) -> Result<()> {
        Self::create_branch(self, repo_id, name, from_ref)
    }

    fn link_branch(
        &self,
        project_id: &str,
        repo_id: &str,
        branch: &str,
        work_item: i64,
    ) -> Result<()> {
        Self::link_branch(self, project_id, repo_id, branch, work_item)
    }

    fn pull_request_threads(&self, repo_id: &str, id: i64) -> Result<Vec<PrThread>> {
        self.fetch_pull_request_threads(repo_id, id)
    }

    fn pull_changed_since(&self, watermark: Timestamp) -> Result<SyncBatch> {
        self.fetch_changed_work_items(watermark)
    }

    fn list_ids(&self) -> Result<Vec<i64>> {
        self.query_ids()
    }

    fn display_name(&self) -> Result<Option<String>> {
        self.current_user_display_name()
    }

    fn patch_work_item(&self, id: i64, patch: &[Value]) -> Result<StoredWorkItem> {
        self.update_work_item(id, patch)
    }

    fn reparent_work_item(&self, id: i64, new_parent: Option<i64>) -> Result<StoredWorkItem> {
        AzureClient::reparent_work_item(self, id, new_parent)
    }

    fn create_work_item(
        &self,
        work_item_type: &str,
        fields: &[Value],
        parent: Option<i64>,
    ) -> Result<StoredWorkItem> {
        AzureClient::create_work_item(self, work_item_type, fields, parent)
    }

    fn delete_work_item(&self, id: i64) -> Result<()> {
        AzureClient::delete_work_item(self, id)
    }

    fn work_item_type_states(&self, work_item_type: &str) -> Result<Vec<StateOption>> {
        self.fetch_work_item_type_states(work_item_type)
    }

    fn work_item_types(&self) -> Result<Vec<String>> {
        self.fetch_work_item_types()
    }

    fn fetch_details(&self, id: i64) -> Result<WorkItemDetails> {
        self.fetch_work_item_details(id)
    }

    fn team_members(&self) -> Result<Vec<Identity>> {
        self.fetch_team_members()
    }

    fn classification_nodes(&self) -> Result<Vec<ClassificationNode>> {
        self.fetch_classification_nodes()
    }

    fn post_comment(&self, id: i64, html: &str) -> Result<CommentRecord> {
        AzureClient::post_comment(self, id, html)
    }

    fn edit_comment(&self, id: i64, comment_id: i64, html: &str) -> Result<CommentRecord> {
        AzureClient::edit_comment(self, id, comment_id, html)
    }

    fn throttled_for(&self) -> Option<Duration> {
        AzureClient::throttled_for(self)
    }
}

/// Which slice of Azure DevOps a connector's sources read: the project the work
/// items come from, and the extra WIQL condition narrowing it. A pull records
/// this beside the rows, so a later run can tell which project a database holds
/// and a changed condition can force a full pull.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SyncScope {
    pub organization: String,
    pub project: String,
    /// The extra WIQL condition ANDed into both pulls, or `None` for a project
    /// pulled entire.
    pub condition: Option<String>,
}

impl From<&AzureConfig> for SyncScope {
    fn from(config: &AzureConfig) -> Self {
        Self {
            organization: config.organization.clone(),
            project: config.project.clone(),
            condition: config.scope.clone(),
        }
    }
}

/// Opens a source the first time one is needed, so the TUI never waits for an
/// access token before it draws.
pub trait SourceConnector: Send {
    fn connect(&mut self) -> Result<Box<dyn WorkItemSource>>;
    /// What this connector's sources pull. A source standing in for Azure
    /// DevOps answers with nothing, and the pull records nothing about where
    /// its work items came from.
    fn scope(&self) -> Option<SyncScope> {
        None
    }
}

/// Connects to the configured Azure DevOps project.
#[derive(Clone, Debug)]
pub struct AzureConnector {
    config: AzureConfig,
}

impl AzureConnector {
    #[must_use]
    pub const fn new(config: AzureConfig) -> Self {
        Self { config }
    }
}

impl SourceConnector for AzureConnector {
    fn connect(&mut self) -> Result<Box<dyn WorkItemSource>> {
        Ok(Box::new(AzureClient::connect(self.config.clone())?))
    }

    fn scope(&self) -> Option<SyncScope> {
        Some(SyncScope::from(&self.config))
    }
}

/// The main thread's end of the sync worker.
#[derive(Debug)]
pub struct SyncHandle {
    requests: Sender<SyncRequest>,
    events: Receiver<SyncEvent>,
    stopped: Cell<bool>,
}

impl SyncHandle {
    /// Starts the worker. It keeps running until the handle is dropped, then
    /// ends once the request in flight finishes.
    pub fn spawn(database: PathBuf, connector: Box<dyn SourceConnector>) -> Result<Self> {
        Self::spawn_reconciling_every(database, connector, RECONCILE_EVERY)
    }

    /// The same, with the deletion pass due every `every` rather than every
    /// ten minutes, for a test that cannot wait ten minutes.
    fn spawn_reconciling_every(
        database: PathBuf,
        connector: Box<dyn SourceConnector>,
        every: Duration,
    ) -> Result<Self> {
        let (request_sender, request_receiver) = mpsc::channel();
        let (event_sender, event_receiver) = mpsc::channel();
        thread::Builder::new()
            .name("ticket-sync".into())
            .spawn(move || work(database, connector, every, &request_receiver, &event_sender))
            .context("failed to start the Azure DevOps sync worker")?;
        Ok(Self {
            requests: request_sender,
            events: event_receiver,
            stopped: Cell::new(false),
        })
    }

    /// Queues one request. Fails only when the worker thread is gone.
    pub fn send(&self, request: SyncRequest) -> Result<()> {
        self.requests
            .send(request)
            .context("the Azure DevOps sync worker stopped")
    }

    /// The next finished event, if one is waiting.
    pub fn try_event(&self) -> Option<SyncEvent> {
        match self.events.try_recv() {
            Ok(event) => Some(event),
            Err(TryRecvError::Empty) => None,
            Err(TryRecvError::Disconnected) => {
                (!self.stopped.replace(true)).then_some(SyncEvent::Stopped)
            }
        }
    }
}

/// One pull, run to completion on the calling thread, for the `ticket-tui
/// sync` subcommand: the same worker the TUI drives, with nobody to hand the
/// reloaded rows to. `full` brings the whole project down rather than starting
/// from the stored watermark, which is how a database is rebuilt.
///
/// The signed-in display name is written alongside the rows, the way a pull
/// under the TUI has the main thread write it, so `@me` still resolves for a
/// database only ever synced from the command line.
pub fn pull_once(
    database: PathBuf,
    connector: Box<dyn SourceConnector>,
    full: bool,
) -> SyncOutcome {
    let (events, received) = mpsc::channel();
    let mut worker = Worker::new(database, connector);
    worker.force_full = full;
    let outcome = worker.pull(PullOrigin::User, &events);
    // The TUI reads the iteration and area trees lazily, the first time a
    // picker opens. A one-shot pull has no picker to wait for and no next
    // session to leave them to, so it takes them now: they are two small reads,
    // and without them `iteration:@current` out here has no sprint to name.
    if matches!(outcome, SyncOutcome::Pulled { .. } | SyncOutcome::Unchanged) {
        worker.classification_nodes(&events);
    }
    drop(events);
    for event in received {
        match event {
            SyncEvent::DisplayName(name) => {
                if let Ok(repository) = worker.repository() {
                    drop(repository.set_meta(db::ME_DISPLAY_NAME_KEY, &name));
                }
            }
            SyncEvent::Warning(text) => eprintln!("warning: {text}"),
            _ => {}
        }
    }
    outcome
}

fn work(
    database: PathBuf,
    connector: Box<dyn SourceConnector>,
    reconcile_every: Duration,
    requests: &Receiver<SyncRequest>,
    events: &Sender<SyncEvent>,
) {
    let mut worker = Worker::new(database, connector);
    worker.reconcile_every = reconcile_every;
    while let Ok(request) = requests.recv() {
        let event = match request {
            SyncRequest::Pull(origin) => {
                let outcome = worker.pull(origin, events);
                SyncEvent::Finished {
                    origin,
                    outcome,
                    // Read after the pull: a pull that still landed its data is
                    // exactly the one whose successor has to be pushed out.
                    pause: worker.throttle_pause(),
                }
            }
            SyncRequest::Edit(request) => {
                SyncEvent::Edited(Box::new(worker.edit(&request, events)))
            }
            SyncRequest::Details(key) => SyncEvent::Details(Box::new(worker.details(key, events))),
            SyncRequest::Identities => SyncEvent::Identities(worker.identities(events)),
            SyncRequest::Branches(repo_id) => {
                let branches = worker
                    .source(events)
                    .and_then(|source| source.branches(&repo_id))
                    .unwrap_or_default();
                SyncEvent::Branches { repo_id, branches }
            }
            SyncRequest::TriggerRun {
                pipeline_id,
                branch,
            } => SyncEvent::RunStarted(
                worker
                    .source(events)
                    .and_then(|source| source.trigger_run(pipeline_id, &branch))
                    .map_err(|error| format!("{error:#}")),
            ),
            SyncRequest::PullRequestAction {
                repo_id,
                id,
                action,
            } => SyncEvent::PullRequestUpdated(
                worker.pull_request_action(&repo_id, id, action, events),
            ),
            SyncRequest::CommentOnPullRequest { repo_id, id, text } => {
                SyncEvent::PullRequestCommented(
                    worker
                        .source(events)
                        .and_then(|source| source.comment_on_pull_request(&repo_id, id, &text))
                        .map(|thread| (id, thread))
                        .map_err(|error| format!("{error:#}")),
                )
            }
            SyncRequest::LinkWorkItem {
                repo_id,
                id,
                work_item,
            } => SyncEvent::WorkItemLinked(worker.link_work_item(&repo_id, id, work_item, events)),
            SyncRequest::LinkBranch {
                repo_id,
                branch,
                work_item,
                create_from,
            } => SyncEvent::BranchLinked(worker.link_branch(
                &repo_id,
                &branch,
                work_item,
                create_from.as_deref(),
                events,
            )),
            SyncRequest::VotePullRequest { repo_id, id, vote } => {
                SyncEvent::Voted(worker.vote(&repo_id, id, vote, events))
            }
            SyncRequest::AnswerApproval {
                id,
                approve,
                comment,
            } => SyncEvent::ApprovalAnswered(
                worker
                    .source(events)
                    .and_then(|source| source.answer_approval(&id, approve, &comment))
                    .map(|()| id)
                    .map_err(|error| format!("{error:#}")),
            ),
            SyncRequest::RunAction { run_id, retry } => SyncEvent::RunStarted(
                worker
                    .source(events)
                    .and_then(|source| source.run_action(run_id, retry))
                    .map_err(|error| format!("{error:#}")),
            ),
            SyncRequest::ClassificationNodes => {
                SyncEvent::ClassificationNodes(worker.classification_nodes(events))
            }
            SyncRequest::Comment { key, text } => {
                SyncEvent::Commented(Box::new(worker.comment(key, None, &text, events)))
            }
            SyncRequest::EditComment {
                key,
                comment_id,
                text,
            } => SyncEvent::Commented(Box::new(worker.comment(
                key,
                Some(comment_id),
                &text,
                events,
            ))),
            SyncRequest::WorkItemTypes => SyncEvent::WorkItemTypes(worker.work_item_types(events)),
            SyncRequest::Create {
                work_item_type,
                patch,
                parent,
            } => SyncEvent::Created(Box::new(worker.create(
                &work_item_type,
                &patch,
                parent,
                events,
            ))),
            SyncRequest::Reparent { key, new_parent } => {
                SyncEvent::Reparented(Box::new(worker.reparent(key, new_parent, events)))
            }
            SyncRequest::Delete(key) => SyncEvent::Deleted(Box::new(worker.delete(key, events))),
        };
        let cache_miss = worker.cache_miss.take();
        if events.send(event).is_err() {
            break;
        }
        if let Some(message) = cache_miss
            && events.send(SyncEvent::CacheMissed(message)).is_err()
        {
            break;
        }
    }
}

/// The sync thread's own state: its work-item source and its own connection to
/// the database, both opened on first use and kept for the process's life.
struct Worker {
    database: PathBuf,
    connector: Box<dyn SourceConnector>,
    source: Option<Box<dyn WorkItemSource>>,
    repository: Option<SqliteTicketRepository>,
    /// Work item types whose states are already cached, so the states endpoint
    /// is asked once per type per run rather than once per pull.
    typed_states: HashSet<String>,
    /// Whether the types the database already knows about have been folded into
    /// `typed_states`, which happens on the first pull of the run.
    typed_states_seeded: bool,
    /// The longest wait a request the current pull gave up on quietly asked
    /// for. Taken with the pull's outcome, so a pull that landed anyway still
    /// tells the timer to hold off.
    throttled: Option<Duration>,
    /// Whether every pull brings the whole project down rather than starting
    /// from the stored watermark. Only `ticket-tui sync --full` sets it: the
    /// TUI's worker lets the watermark decide.
    force_full: bool,
    /// When the stored rows were last reconciled against the project's own id
    /// list — a full pull, or an incremental one that asked for the list.
    /// `None` until the first pull of the run, which always asks.
    last_reconcile: Option<Instant>,
    /// When the teams' capacity was last read, which an idle pull reads at
    /// most once an hour.
    capacity_read: Option<Instant>,
    /// How long a timer pull may go without reconciling.
    reconcile_every: Duration,
    /// A write Azure DevOps took whose local copy could not be written, said
    /// once the answer carrying what Azure DevOps kept is out.
    cache_miss: Option<String>,
}

impl Worker {
    fn new(database: PathBuf, connector: Box<dyn SourceConnector>) -> Self {
        Self {
            database,
            connector,
            source: None,
            repository: None,
            typed_states: HashSet::new(),
            typed_states_seeded: false,
            throttled: None,
            force_full: false,
            last_reconcile: None,
            capacity_read: None,
            reconcile_every: RECONCILE_EVERY,
            cache_miss: None,
        }
    }

    /// Notes a SQLite write that failed after Azure DevOps took the write.
    /// The write is not tried again — it landed — and the answer still
    /// carries what Azure DevOps kept; the main thread hears about the miss
    /// after that answer and pulls, and the pull reconciles against the
    /// project's own id list so a row that should be gone goes.
    fn note_cache_miss(&mut self, what: &str, stored: Result<()>) {
        if let Err(error) = stored {
            self.cache_miss = Some(format!(
                "{what} saved in Azure DevOps, but the local cache could not be updated: {error:#}"
            ));
            self.last_reconcile = None;
        }
    }

    /// Whether the deletion pass is due: never run this run, or run longer
    /// ago than the window allows.
    fn reconcile_due(&self) -> bool {
        self.last_reconcile
            .is_none_or(|at| at.elapsed() >= self.reconcile_every)
    }

    /// A timer pull turned away for throttling is not retried here: the main
    /// thread owns the clock, and sleeping on this thread would only hold every
    /// edit typed in the meantime behind a pull nobody asked for.
    fn pull(&mut self, origin: PullOrigin, events: &Sender<SyncEvent>) -> SyncOutcome {
        match self.try_pull(origin, events) {
            Ok(outcome) => {
                if matches!(outcome, SyncOutcome::Pulled { .. } | SyncOutcome::Unchanged) {
                    self.read_revisions(events);
                }
                outcome
            }
            Err(error) => azure::throttle_delay(&error).map_or_else(
                || SyncOutcome::Failed(format!("{error:#}")),
                |retry_after| SyncOutcome::Throttled { retry_after },
            ),
        }
    }

    /// Reads the reporting-revisions feed on from where it stopped: half a year
    /// back the first time, a page at a time up to a cap a pull, so a large
    /// project's first read spreads over several pulls rather than holding one
    /// up. Throttling is noted for the timer; any other failure is a warning,
    /// never a failed pull, since the work items have landed.
    fn read_revisions(&mut self, events: &Sender<SyncEvent>) {
        let Ok(mut token) = self
            .repository()
            .and_then(|repository| repository.meta(db::REVISIONS_TOKEN_KEY))
        else {
            return;
        };
        let start = token
            .is_none()
            .then(|| Timestamp::now().plus_seconds(-REVISIONS_WINDOW_SECONDS));
        let organization = self
            .repository()
            .ok()
            .and_then(|repository| repository.meta(db::ORGANIZATION_KEY).ok().flatten())
            .unwrap_or_default();
        for _ in 0..REVISION_PAGES_PER_PULL {
            let page = match self
                .source(events)
                .and_then(|source| source.revisions(token.as_deref(), start))
            {
                Ok(Some(page)) => page,
                Ok(None) => return,
                Err(error) => {
                    if !self.note_throttle(&error) {
                        let _ = events.send(SyncEvent::Warning(format!(
                            "Could not read the revisions feed: {error:#}"
                        )));
                    }
                    return;
                }
            };
            let stored = self.repository().and_then(|repository| {
                repository.store_revisions(&organization, &page.revisions, page.token.as_deref())
            });
            if let Err(error) = stored {
                let _ = events.send(SyncEvent::Warning(format!(
                    "Could not store revisions: {error:#}"
                )));
                return;
            }
            if page.last || page.token.is_none() || page.token == token {
                return;
            }
            token = page.token;
        }
    }

    /// How long this pull wants the next one held off: the budget the source's
    /// responses reported, and any request the pull passed over because it was
    /// throttled. The longer of the two wins, and reading it clears both.
    fn throttle_pause(&mut self) -> Option<Duration> {
        let noted = self.throttled.take();
        let reported = self
            .source
            .as_deref()
            .and_then(WorkItemSource::throttled_for);
        match (noted, reported) {
            (Some(noted), Some(reported)) => Some(noted.max(reported)),
            (noted, reported) => noted.or(reported),
        }
    }

    /// Notes a request this pull gave up on quietly when what stopped it was
    /// throttling, and says so. The pull still lands; the wait rides out with
    /// it, so the timer holds off rather than asking for the same refusal a
    /// minute later.
    fn note_throttle(&mut self, error: &anyhow::Error) -> bool {
        let Some(delay) = azure::throttle_delay(error) else {
            return false;
        };
        self.throttled = Some(self.throttled.map_or(delay, |held| held.max(delay)));
        true
    }

    /// Runs one request the user is waiting on, waiting out a single throttle.
    /// Azure DevOps turning an edit away is nothing the person who pressed the
    /// key can act on, so the worker sleeps out the wait it asked for — capped,
    /// because nothing else is written while it waits — and tries once more. A
    /// second refusal is reported as the rejection it is, in words that say
    /// when to try again rather than quoting a status code.
    fn awaiting_throttle<T>(&mut self, attempt: impl Fn(&mut Self) -> Result<T>) -> Result<T> {
        let error = match attempt(self) {
            Ok(value) => return Ok(value),
            Err(error) => error,
        };
        let Some(delay) = azure::throttle_delay(&error) else {
            return Err(error);
        };
        thread::sleep(delay.min(MAX_THROTTLE_WAIT));
        attempt(self).map_err(|error| {
            azure::throttle_delay(&error).map_or(error, |delay| anyhow!(throttled_message(delay)))
        })
    }

    /// Writes one field back to Azure DevOps. A refusal is reported as itself
    /// rather than as a failed sync, because the row it belongs to has to be
    /// put back on the main thread.
    fn edit(
        &mut self,
        request: &EditRequest,
        events: &Sender<SyncEvent>,
    ) -> Result<EditApplied, EditRejection> {
        self.awaiting_throttle(|worker| worker.try_edit(request, events))
            .map_err(|error| EditRejection {
                key: request.key.clone(),
                label: request.edit.label().to_owned(),
                conflict: azure::is_write_conflict(&error),
                message: format!("{error:#}"),
            })
    }

    /// Reads one work item's comments and revision history and stores them
    /// against the revision the database currently holds for it. A failure
    /// names the work item rather than the whole sync: nothing else is wrong.
    fn details(&mut self, key: TicketKey, events: &Sender<SyncEvent>) -> DetailsOutcome {
        match self.awaiting_throttle(|worker| worker.try_details(&key, events)) {
            Ok(update) => DetailsOutcome::Fetched(update),
            Err(error) => DetailsOutcome::Failed {
                key,
                message: format!("{error:#}"),
            },
        }
    }

    fn try_details(
        &mut self,
        key: &TicketKey,
        events: &Sender<SyncEvent>,
    ) -> Result<DetailsUpdate> {
        // The revision is read before the fetch, so details stored against it
        // can only ever be treated as older than the work item, never newer.
        let revision = self
            .repository()?
            .revision_of(key)?
            .with_context(|| format!("work item {} is no longer in the database", key.id))?;
        let details = self.source(events)?.fetch_details(key.id)?;
        let update = DetailsUpdate {
            key: key.clone(),
            revision,
            details,
        };
        self.repository()?
            .replace_details(slice::from_ref(&update))?;
        Ok(update)
    }

    /// Reads the comments and revision history of every work item a pull
    /// brought back. A work item whose details could not be read is left
    /// without any, so its `details_rev` stays behind and the selection
    /// landing on it asks again; the pull itself still lands.
    fn details_for(
        &mut self,
        tickets: &[Ticket],
        events: &Sender<SyncEvent>,
    ) -> Result<Vec<DetailsUpdate>> {
        let mut updates = Vec::with_capacity(tickets.len());
        for ticket in tickets {
            let fetched = self.source(events)?.fetch_details(ticket.key.id);
            let details = match fetched {
                Ok(details) => details,
                // Throttling is about the next request as much as this one, so
                // the rest of the batch is left for a later pull rather than
                // worked through collecting refusals.
                Err(error) if self.note_throttle(&error) => break,
                Err(_) => continue,
            };
            updates.push(DetailsUpdate {
                key: ticket.key.clone(),
                revision: ticket.revision,
                details,
            });
        }
        Ok(updates)
    }

    fn try_edit(
        &mut self,
        request: &EditRequest,
        events: &Sender<SyncEvent>,
    ) -> Result<EditApplied> {
        let (ticket, relations, artifacts) = self
            .source(events)?
            .patch_work_item(request.key.id, &request.document())?;
        let stored = self
            .repository()
            .and_then(|repository| repository.upsert(&ticket, &relations, &artifacts));
        self.note_cache_miss("Edit", stored);
        Ok(EditApplied {
            ticket,
            relations,
            edit: request.edit.clone(),
        })
    }

    /// Moves one work item between parents. Like an edit, a refusal is reported
    /// as itself rather than as a failed sync: the graph took the move the
    /// moment it was asked for, and only the main thread can put it back.
    fn reparent(
        &mut self,
        key: TicketKey,
        new_parent: Option<i64>,
        events: &Sender<SyncEvent>,
    ) -> Result<ReparentApplied, ReparentRejection> {
        self.awaiting_throttle(|worker| worker.try_reparent(&key, new_parent, events))
            .map_err(|error| ReparentRejection {
                key: key.clone(),
                conflict: azure::is_write_conflict(&error),
                message: format!("{error:#}"),
            })
    }

    /// Azure DevOps answers a move with the work item that moved and nothing
    /// else, so the parent it left is never mentioned — and the child link that
    /// parent holds would go on naming it. Both sides are cleared and rewritten
    /// together, which is what keeps a family tree read back out of SQLite
    /// agreeing with the one on screen.
    fn try_reparent(
        &mut self,
        key: &TicketKey,
        new_parent: Option<i64>,
        events: &Sender<SyncEvent>,
    ) -> Result<ReparentApplied> {
        let (ticket, relations, _) = self
            .source(events)?
            .reparent_work_item(key.id, new_parent)?;
        let stored = self
            .repository()
            .and_then(|repository| repository.reparent(&ticket, &relations));
        self.note_cache_miss("Move", stored);
        let parent = relations
            .iter()
            .find(|relation| relation.kind == RelationKind::Parent)
            .map(|relation| relation.to.clone());
        Ok(ReparentApplied {
            ticket,
            relations,
            parent,
        })
    }

    /// Reads the project's team members and stores them for the next session,
    /// answering with what was stored. A failure answers with nobody and says
    /// nothing: the assignee picker already offers everybody the database has
    /// ever seen a work item assigned to, which is the whole team in a small
    /// project, and a toast about an endpoint nobody asked for would only be
    /// noise.
    fn identities(&mut self, events: &Sender<SyncEvent>) -> Vec<Identity> {
        let members = match self.source(events) {
            Ok(source) => source.team_members().unwrap_or_default(),
            Err(_) => Vec::new(),
        };
        if members.is_empty() {
            return members;
        }
        if let Ok(repository) = self.repository() {
            drop(repository.replace_identities(&members));
        }
        members
    }

    /// Posts one comment — or rewrites the one `comment_id` names — and stores
    /// it, answering with the record Azure DevOps kept. Nothing is written
    /// locally unless the write landed, so a refusal leaves the discussion
    /// exactly as it was.
    fn comment(
        &mut self,
        key: TicketKey,
        comment_id: Option<i64>,
        text: &str,
        events: &Sender<SyncEvent>,
    ) -> Result<CommentRecord, CommentRejection> {
        self.awaiting_throttle(|worker| worker.try_comment(&key, comment_id, text, events))
            .map_err(|error| CommentRejection {
                key,
                message: format!("{error:#}"),
            })
    }

    /// The comment lands in its own transaction and moves no `details_rev`:
    /// the work item's stored details are still whatever the last fetch read,
    /// so a later fetch is free to read the discussion again and settle it.
    fn try_comment(
        &mut self,
        key: &TicketKey,
        comment_id: Option<i64>,
        text: &str,
        events: &Sender<SyncEvent>,
    ) -> Result<CommentRecord> {
        let html = markdown::markdown_to_html(text);
        let source = self.source(events)?;
        let posted = match comment_id {
            Some(comment_id) => source.edit_comment(key.id, comment_id, &html)?,
            None => source.post_comment(key.id, &html)?,
        };
        // The request named the work item, so the row lands on that one
        // whatever the answer says it is about.
        let comment = CommentRecord {
            ticket: key.clone(),
            ..posted
        };
        let stored = self
            .repository()
            .and_then(|repository| repository.insert_comment(&comment));
        self.note_cache_miss("Comment", stored);
        Ok(comment)
    }

    /// Reads the work item types the project's process offers and stores them
    /// for the next session, answering with what was stored. Like the team
    /// members, a failure answers with nothing and says nothing: the form
    /// already offers every type the database has a work item of.
    fn work_item_types(&mut self, events: &Sender<SyncEvent>) -> Vec<String> {
        let types = match self.source(events) {
            Ok(source) => source.work_item_types().unwrap_or_default(),
            Err(_) => Vec::new(),
        };
        if types.is_empty() {
            return types;
        }
        if let Ok(repository) = self.repository() {
            drop(repository.replace_work_item_types(&types));
        }
        types
    }

    /// Adds one work item and stores it, answering with the copy Azure DevOps
    /// kept. Nothing is written locally unless the create landed, so a refusal
    /// leaves the project exactly as it was and there is no half-made row to
    /// clean up.
    fn create(
        &mut self,
        work_item_type: &str,
        patch: &[Value],
        parent: Option<i64>,
        events: &Sender<SyncEvent>,
    ) -> Result<CreatedWorkItem, CreateRejection> {
        self.awaiting_throttle(|worker| worker.try_create(work_item_type, patch, parent, events))
            .map_err(|error| CreateRejection {
                message: format!("{error:#}"),
            })
    }

    /// The links come back with the work item — the create URL asks for them —
    /// so the parent it was filed under is stored with it rather than waiting
    /// on the next pull to notice.
    fn try_create(
        &mut self,
        work_item_type: &str,
        patch: &[Value],
        parent: Option<i64>,
        events: &Sender<SyncEvent>,
    ) -> Result<CreatedWorkItem> {
        let (ticket, relations, artifacts) =
            self.source(events)?
                .create_work_item(work_item_type, patch, parent)?;
        let stored = self
            .repository()
            .and_then(|repository| repository.upsert(&ticket, &relations, &artifacts));
        self.note_cache_miss("Work item", stored);
        Ok(CreatedWorkItem { ticket, relations })
    }

    /// Sends one work item to the recycle bin and forgets it here, answering
    /// with the work item that went. Nothing is forgotten locally unless Azure
    /// DevOps took the delete, so a refusal leaves the row where it was rather
    /// than dropping it from a database the project still lists it in.
    fn delete(
        &mut self,
        key: TicketKey,
        events: &Sender<SyncEvent>,
    ) -> Result<TicketKey, DeleteRejection> {
        self.awaiting_throttle(|worker| worker.try_delete(&key, events))
            .map(|()| key.clone())
            .map_err(|error| DeleteRejection {
                key,
                message: format!("{error:#}"),
            })
    }

    /// The links are dropped in both directions, so the children the delete
    /// left behind stop claiming a parent that is gone. They are not deleted
    /// with it: a soft delete takes the one work item.
    fn try_delete(&mut self, key: &TicketKey, events: &Sender<SyncEvent>) -> Result<()> {
        self.source(events)?.delete_work_item(key.id)?;
        let stored = self
            .repository()
            .and_then(|repository| repository.delete_work_item(key));
        self.note_cache_miss("Delete", stored);
        Ok(())
    }

    /// Reads both classification trees and stores them for the next session,
    /// answering with what was stored. Like the team members, a failure answers
    /// with nothing and says nothing: the pickers already offer every iteration
    /// and area the database has a work item in, which is enough to move work
    /// between the sprints that are actually in use.
    fn classification_nodes(&mut self, events: &Sender<SyncEvent>) -> Vec<ClassificationNode> {
        let nodes = match self.source(events) {
            Ok(source) => source.classification_nodes().unwrap_or_default(),
            Err(_) => Vec::new(),
        };
        if nodes.is_empty() {
            return nodes;
        }
        if let Ok(repository) = self.repository()
            && repository.replace_classification_nodes(&nodes).is_ok()
        {
            drop(repository.set_meta(
                db::CLASSIFICATION_FETCHED_KEY,
                &Timestamp::now().to_rfc3339(),
            ));
        }
        nodes
    }

    /// A pull starts from the watermark the last one left behind. Without one —
    /// a fresh file, a schema the current build rebuilt, or a value written by
    /// something that can no longer be read — there is no safe starting point,
    /// so everything comes down once and leaves a watermark for next time. A
    /// scope that no longer matches the one the rows were pulled under is the
    /// other way to lose that starting point.
    fn try_pull(&mut self, origin: PullOrigin, events: &Sender<SyncEvent>) -> Result<SyncOutcome> {
        let outcome = match self.watermark()? {
            // A scope that has moved makes the stored rows the wrong slice of
            // the project: the condition may have widened, and only a full pull
            // brings in what it now admits, or narrowed, and only a full pull
            // drops what it now excludes.
            Some(watermark) if !self.force_full && !self.rescoped(events)? => {
                self.pull_changed(watermark, origin, events)?
            }
            _ => self.pull_everything(events)?,
        };
        // Which project these rows came from, recorded after the pull that
        // brought them rather than before it: a pull that failed says nothing
        // about what the database holds.
        self.record_scope(events)?;
        Ok(outcome)
    }

    fn watermark(&mut self) -> Result<Option<Timestamp>> {
        let Some(stored) = self.repository()?.meta(db::WATERMARK_KEY)? else {
            return Ok(None);
        };
        Ok(Timestamp::parse(&stored).ok())
    }

    /// Whether the configured scope differs from the one the stored rows were
    /// pulled under. A connector that does not know its own scope — every fake
    /// — never rescopes anything.
    fn rescoped(&mut self, events: &Sender<SyncEvent>) -> Result<bool> {
        let Some(scope) = self.scope(events)? else {
            return Ok(false);
        };
        Ok(self.stored_condition()? != scope.condition)
    }

    /// The slice the connector names, narrowed further by whatever the source
    /// derives once connected — a team's area paths — so the condition
    /// recorded and compared is the one the pull actually ran with.
    fn scope(&mut self, events: &Sender<SyncEvent>) -> Result<Option<SyncScope>> {
        let Some(mut scope) = self.connector.scope() else {
            return Ok(None);
        };
        if let Some(condition) = self.source(events)?.scope_condition()? {
            scope.condition = Some(condition);
        }
        Ok(Some(scope))
    }

    /// The WIQL condition the stored rows were pulled under. It is written as
    /// the empty string when there is none, so a database that has never
    /// recorded one and a database pulled whole read the same.
    fn stored_condition(&mut self) -> Result<Option<String>> {
        Ok(self
            .repository()?
            .meta(db::SYNC_SCOPE_KEY)?
            .filter(|condition| !condition.is_empty()))
    }

    /// Records the project and condition this pull ran under, and only when one
    /// of them moved: an idle project's pull still leaves the file untouched,
    /// which is what keeps every other reader from reloading for nothing.
    fn record_scope(&mut self, events: &Sender<SyncEvent>) -> Result<()> {
        let Some(scope) = self.scope(events)? else {
            return Ok(());
        };
        let condition = scope.condition.clone().unwrap_or_default();
        let repository = self.repository()?;
        for (key, value) in [
            (db::ORGANIZATION_KEY, scope.organization.as_str()),
            (db::PROJECT_KEY, scope.project.as_str()),
            (db::SYNC_SCOPE_KEY, condition.as_str()),
        ] {
            if repository.meta(key)?.as_deref() != Some(value) {
                repository.set_meta(key, value)?;
            }
        }
        Ok(())
    }

    /// Replaces every stored work item with a fresh copy of the project.
    fn pull_everything(&mut self, events: &Sender<SyncEvent>) -> Result<SyncOutcome> {
        let mut batch = self.source(events)?.pull()?;
        // Read before the parents join the batch: an Epic edited outside the
        // scope says nothing about what changed inside it.
        let watermark = watermark_of(&batch.tickets);
        self.with_ancestors(&mut batch, HashSet::new(), events)?;
        let graph = TicketGraph {
            relations: batch.relations,
            artifacts: batch.artifacts,
            ..TicketGraph::default()
        };
        let types = self.uncached_types(&batch.tickets)?;
        let watermark = watermark.map(|watermark| watermark.to_rfc3339());
        let count = self
            .repository()?
            .replace_all(&batch.tickets, &graph, watermark.as_deref())?;
        // Every row was just replaced, so nothing deleted can be lingering.
        self.last_reconcile = Some(Instant::now());
        self.cache_type_states(&types, events)?;
        self.sync_repos(events)?;
        self.sync_pipelines(events)?;
        self.sync_pull_requests(events)?;
        self.sync_team_sprint(events)?;
        self.sync_team_capacity(events, true);
        Ok(SyncOutcome::Pulled {
            snapshot: Box::new(self.reload()?),
            mode: SyncMode::Full,
            count,
        })
    }

    /// Reads only what changed since `watermark`, and — every ten minutes, on
    /// `r`, and on the first pull of a run — reconciles deletions against the
    /// project's own id list, which is the size of the project and says only
    /// what was deleted. When neither turns anything up the database is not
    /// touched at all: no write means no new data signature, so no other
    /// ticket-tui or agent reading the file reloads for nothing.
    fn pull_changed(
        &mut self,
        watermark: Timestamp,
        origin: PullOrigin,
        events: &Sender<SyncEvent>,
    ) -> Result<SyncOutcome> {
        let mut batch = self.source(events)?.pull_changed_since(watermark)?;
        let live_ids = if origin == PullOrigin::User || self.reconcile_due() {
            Some(self.source(events)?.list_ids()?)
        } else {
            None
        };
        // Only ever forward: the query is inclusive and rounded down to the
        // second, so a boundary work item can come back reading a shade older
        // than the watermark that asked for it. Read before the parents join
        // the batch, since an Epic edited outside the scope says nothing
        // about what changed inside it.
        let next = watermark_of(&batch.tickets).filter(|next| *next > watermark);

        // A work item that moved is a work item somebody is about to look at,
        // so its comments and history come down with it and land in the same
        // transaction — while only a handful moved. Two more requests per work
        // item is a price a handful of changes can pay and a busy hour's worth
        // cannot; past the cap the settle fetch reads what is looked at, the
        // way it does after a full pull.
        let details = if batch.tickets.len() <= EAGER_DETAILS_CAP {
            self.details_for(&batch.tickets, events)?
        } else {
            Vec::new()
        };
        let held = self.repository()?.stored_ids()?;
        self.with_ancestors(&mut batch, held, events)?;
        let types = self.uncached_types(&batch.tickets)?;

        let next = next.map(|next| next.to_rfc3339());
        let repository = self.repository()?;
        if !batch.tickets.is_empty() {
            repository.upsert_all(
                &batch.tickets,
                &batch.relations,
                &batch.artifacts,
                &details,
                next.as_deref(),
            )?;
        }
        let removed = match &live_ids {
            Some(live_ids) => repository.delete_missing(live_ids)?,
            None => 0,
        };
        if live_ids.is_some() {
            self.last_reconcile = Some(Instant::now());
        }
        let count = batch.tickets.len() + removed;
        self.cache_type_states(&types, events)?;
        // The repositories come down with every pull, and a project whose work
        // items and repositories are both untouched writes nothing at all.
        let repos_changed = self.sync_repos(events)?;
        let pipelines_changed = self.sync_pipelines(events)?;
        let pull_requests_changed = self.sync_pull_requests(events)?;
        let sprint_changed = self.sync_team_sprint(events)?;
        let capacity_changed = self.sync_team_capacity(events, false);
        if count == 0
            && !repos_changed
            && !pipelines_changed
            && !pull_requests_changed
            && !sprint_changed
            && !capacity_changed
        {
            return Ok(SyncOutcome::Unchanged);
        }
        Ok(SyncOutcome::Pulled {
            snapshot: Box::new(self.reload()?),
            mode: SyncMode::Incremental,
            count,
        })
    }

    /// Brings down the parents a batch's rows hang off that neither the batch
    /// nor `held` — what the database already has — holds, and their parents
    /// in turn, so a family tree reaches its Epic even when the scope stops at
    /// one team's area. Each round is one batched read of a handful of
    /// Features and Epics, and a parent the source cannot answer with, deleted
    /// or in an area nobody can read, is asked for once a pull and left out.
    fn with_ancestors(
        &mut self,
        batch: &mut SyncBatch,
        mut held: HashSet<i64>,
        events: &Sender<SyncEvent>,
    ) -> Result<()> {
        held.extend(batch.tickets.iter().map(|ticket| ticket.key.id));
        let mut fresh = batch.relations.clone();
        loop {
            let missing: Vec<i64> = fresh
                .iter()
                .filter(|relation| relation.kind == RelationKind::Parent)
                .map(|relation| relation.to.id)
                .filter(|id| held.insert(*id))
                .collect();
            if missing.is_empty() {
                return Ok(());
            }
            let parents = self.source(events)?.fetch_by_ids(&missing)?;
            fresh.clone_from(&parents.relations);
            batch.tickets.extend(parents.tickets);
            batch.relations.extend(parents.relations);
            batch.artifacts.extend(parents.artifacts);
        }
    }

    /// Reads which sprints the configured teams are in and stores them, one a
    /// line, when they moved, so `@current` follows the teams' calendars
    /// rather than the project's. Answers whether anything was written. A
    /// read that fails leaves the stored sprints alone: they are not what the
    /// pull is for.
    fn sync_team_sprint(&mut self, events: &Sender<SyncEvent>) -> Result<bool> {
        let sprint = match self.source(events)?.team_current_iterations() {
            Ok(found) => found.join("\n"),
            Err(error) => return Ok(self.warn(events, "Team sprint", &error)),
        };
        let repository = self.repository()?;
        if repository.meta(db::TEAM_ITERATION_KEY)?.unwrap_or_default() == sprint {
            return Ok(false);
        }
        repository.set_meta(db::TEAM_ITERATION_KEY, &sprint)?;
        Ok(true)
    }

    /// Reads the teams' capacity on a full pull, and otherwise at most once an
    /// hour of this run, storing it only when it moved. Answers whether anything was written. A
    /// read that fails leaves what is stored and says so.
    fn sync_team_capacity(&mut self, events: &Sender<SyncEvent>, full: bool) -> bool {
        const HOUR: Duration = Duration::from_secs(3600);
        let fresh = self.capacity_read.is_some_and(|at| at.elapsed() < HOUR);
        if fresh && !full {
            return false;
        }
        self.capacity_read = Some(Instant::now());
        let read = match self.source(events) {
            Ok(source) => source.team_capacity(),
            Err(error) => Err(error),
        };
        let capacity = match read {
            Ok(capacity) => capacity,
            Err(error) => return self.warn(events, "Team capacity", &error),
        };
        let Ok(repository) = self.repository() else {
            return false;
        };
        let stored = repository.meta(db::TEAM_CAPACITY_KEY).ok().flatten();
        let text = serde_json::to_string(&capacity).unwrap_or_default();
        // Nothing to say and nothing said: an idle pull writes nothing.
        if stored.as_deref() == Some(text.as_str()) || (stored.is_none() && capacity.is_empty()) {
            return false;
        }
        repository.set_meta(db::TEAM_CAPACITY_KEY, &text).is_ok()
    }

    /// Reports a read on the side of a pull that failed, and answers that
    /// nothing was written. A read that was throttled holds the next pull off
    /// too.
    fn warn(&mut self, events: &Sender<SyncEvent>, what: &str, error: &anyhow::Error) -> bool {
        self.note_throttle(error);
        let _ = events.send(SyncEvent::Warning(format!("{what}: {error:#}")));
        false
    }

    /// Reads the project's repositories and stores them if they differ from
    /// what is on file, so an idle project still writes nothing. Answers
    /// whether anything was written. A fetch that fails leaves the stored set
    /// alone: repositories are not what the pull is for.
    fn sync_repos(&mut self, events: &Sender<SyncEvent>) -> Result<bool> {
        let (repos, project_id) = match self.source(events)?.repositories() {
            Ok(found) => found,
            Err(error) => return Ok(self.warn(events, "Repos", &error)),
        };
        let repository = self.repository()?;
        let written = repository.replace_repos(&repos)?;
        if let Some(project_id) = project_id
            && repository.meta(db::PROJECT_ID_KEY)?.as_deref() != Some(project_id.as_str())
        {
            repository.set_meta(db::PROJECT_ID_KEY, &project_id)?;
        }
        Ok(written)
    }

    /// Reads the project's pipelines and the newest window of runs, storing
    /// each only when it differs from what is on file. The window is what
    /// prunes the runs table: it holds exactly what one query answers with.
    /// Answers whether anything was written.
    fn sync_pipelines(&mut self, events: &Sender<SyncEvent>) -> Result<bool> {
        let pipelines = match self.source(events)?.pipelines() {
            Ok(found) => found,
            Err(error) => return Ok(self.warn(events, "Pipelines", &error)),
        };
        let runs = match self.source(events)?.runs() {
            Ok(found) => found,
            Err(error) => return Ok(self.warn(events, "Pipeline runs", &error)),
        };
        let repository = self.repository()?;
        let stored_pipelines = repository.replace_pipelines(&pipelines)?;
        let stored_runs = repository.replace_runs(&runs)?;
        Ok(stored_pipelines || stored_runs)
    }

    /// Completes, abandons or sets auto-complete on one pull request. The
    /// completion document carries the head commit the copy on screen was
    /// read at, so a merge that raced somebody else's push is refused by
    /// Azure DevOps rather than landing over it.
    fn pull_request_action(
        &mut self,
        repo_id: &str,
        id: i64,
        action: PrAction,
        events: &Sender<SyncEvent>,
    ) -> Result<Box<PullRequest>, String> {
        let me = match action {
            PrAction::AutoComplete(true) | PrAction::AutoCompleteWith(_) => self
                .my_reviewer_id(events)
                .map_err(|error| format!("{error:#}"))?,
            _ => None,
        };
        self.source(events)
            .and_then(|source| source.pull_request_action(repo_id, id, action, me.as_deref()))
            .map(Box::new)
            .map_err(|error| format!("{error:#}"))
    }

    /// Links one work item to one pull request. The artifact URL the link
    /// carries names the project by its GUID, which is the one the last pull
    /// recorded when it read the repositories.
    fn link_work_item(
        &mut self,
        repo_id: &str,
        id: i64,
        work_item: i64,
        events: &Sender<SyncEvent>,
    ) -> Result<(i64, i64), String> {
        let project_id = self.project_id()?;
        self.source(events)
            .and_then(|source| source.link_work_item(&project_id, repo_id, id, work_item))
            .map(|()| (id, work_item))
            .map_err(|error| format!("{error:#}"))
    }

    /// Links one work item to one branch, making the branch first when asked
    /// to. The link is the same artifact URL a pull request link is, so it
    /// needs the same project GUID.
    fn link_branch(
        &mut self,
        repo_id: &str,
        branch: &str,
        work_item: i64,
        create_from: Option<&str>,
        events: &Sender<SyncEvent>,
    ) -> Result<(i64, String, String), String> {
        let project_id = self.project_id()?;
        self.source(events)
            .and_then(|source| {
                if let Some(from) = create_from {
                    source.create_branch(repo_id, branch, from)?;
                }
                source.link_branch(&project_id, repo_id, branch, work_item)
            })
            .map(|()| (work_item, repo_id.to_owned(), branch.to_owned()))
            .map_err(|error| format!("{error:#}"))
    }

    /// The project GUID the last pull recorded when it read the repositories,
    /// which is what an artifact URL carries.
    fn project_id(&mut self) -> Result<String, String> {
        match self
            .repository()
            .and_then(|repository| repository.meta(db::PROJECT_ID_KEY))
        {
            Ok(Some(project_id)) => Ok(project_id),
            Ok(None) => Err("The project id is not on file yet; sync first".to_owned()),
            Err(error) => Err(format!("{error:#}")),
        }
    }

    /// Records one vote, as whoever is signed in. Their own id is read once
    /// and kept in `sync_meta`: a vote is written under it, and it is not
    /// something the work-item endpoints ever report.
    fn vote(
        &mut self,
        repo_id: &str,
        id: i64,
        vote: i8,
        events: &Sender<SyncEvent>,
    ) -> Result<(i64, i8), (i64, String)> {
        let reviewer = match self.my_reviewer_id(events) {
            Ok(Some(reviewer)) => reviewer,
            Ok(None) => {
                return Err((id, "Azure DevOps did not say who is signed in".to_owned()));
            }
            Err(error) => return Err((id, format!("{error:#}"))),
        };
        self.source(events)
            .and_then(|source| source.vote_pull_request(repo_id, id, &reviewer, vote))
            .map(|()| (id, vote))
            .map_err(|error| (id, format!("{error:#}")))
    }

    /// The signed-in user's own id, read once a database.
    fn my_reviewer_id(&mut self, events: &Sender<SyncEvent>) -> Result<Option<String>> {
        if let Some(id) = self.repository()?.meta(db::ME_ID_KEY)? {
            return Ok(Some(id));
        }
        let Some(id) = self.source(events)?.my_id()? else {
            return Ok(None);
        };
        self.repository()?.set_meta(db::ME_ID_KEY, &id)?;
        Ok(Some(id))
    }

    /// Reads the project's pull requests: every active one, and a window of
    /// those recently closed so one that just landed does not vanish. For the
    /// active ones whose head commit or reviewer set has moved — and at most
    /// [`PR_REFRESH_BUDGET`] of them per pull, so a busy project does not cost
    /// a hundred requests — the work items, threads and build policy are read
    /// too. Answers whether anything was written.
    ///
    /// A page that would not come leaves the stored rows alone: replacing them
    /// with a list missing that page would drop every pull request on it.
    /// Each extra starts from what was read before and is replaced only by a
    /// read that answered — an empty answer included — and a pull request read
    /// in part, or passed over by the budget or a throttle, is noted so the
    /// next pull reads it again whether or not its head has moved.
    fn sync_pull_requests(&mut self, events: &Sender<SyncEvent>) -> Result<bool> {
        let mut requests = Vec::new();
        for (status, top) in [("active", 200), ("completed", 50), ("abandoned", 50)] {
            match self.source(events)?.pull_requests(status, top) {
                Ok(found) => requests.extend(found),
                Err(error) => return Ok(self.warn(events, "Pull requests", &error)),
            }
        }
        let stored = self.repository()?.load_pull_requests()?;
        let project_id = self.repository()?.meta(db::PROJECT_ID_KEY)?;
        let was_pending = self.pending_pr_refresh()?;
        let mut pending = HashSet::new();
        let mut refreshed = 0;
        let mut failed = 0;
        let mut last_error = None;
        let mut throttled = false;
        for request in &mut requests {
            let held = stored.iter().find(|held| held.id == request.id);
            if let Some(held) = held {
                request.work_items.clone_from(&held.work_items);
                request.build.clone_from(&held.build);
                request.threads.clone_from(&held.threads);
            }
            // What was read before is kept unless the pull request has moved,
            // which is what keeps the per-request reads down to what changed.
            // A build the policy is still deciding is a reason to look again:
            // the Build column would otherwise read `queued` for ever on a
            // pull request nobody pushes to.
            let unchanged = held.is_some_and(|held| {
                held.last_merge_source_commit == request.last_merge_source_commit
                    && held.reviewer_signature() == request.reviewer_signature()
                    && !(held.status == crate::model::PrStatus::Active
                        && held
                            .build
                            .as_ref()
                            .is_some_and(|build| build_undecided(&build.status)))
            });
            if (unchanged && !was_pending.contains(&request.id)) || request.status.is_closed() {
                continue;
            }
            // Once Azure DevOps has asked for a wait, the rest keep what they
            // had and are read by a later pull rather than refused one by one.
            if throttled || refreshed >= PR_REFRESH_BUDGET {
                pending.insert(request.id);
                continue;
            }
            refreshed += 1;
            let source = self.source(events)?;
            let mut complete = true;
            match source.pull_request_work_items(&request.repo_id, request.id) {
                Ok(work_items) => request.work_items = work_items,
                Err(error) => {
                    complete = false;
                    last_error = Some(error);
                }
            }
            match source.pull_request_threads(&request.repo_id, request.id) {
                Ok(threads) => request.threads = threads,
                Err(error) => {
                    complete = false;
                    last_error = Some(error);
                }
            }
            if let Some(project_id) = project_id.as_deref() {
                match source.pull_request_policy(project_id, request.id) {
                    Ok(build) => request.build = build,
                    Err(error) => {
                        complete = false;
                        last_error = Some(error);
                    }
                }
            }
            if !complete {
                failed += 1;
                pending.insert(request.id);
                throttled = last_error
                    .as_ref()
                    .is_some_and(|error| self.note_throttle(error));
            }
        }
        if let Some(error) = last_error {
            let noun = if failed == 1 {
                "pull request"
            } else {
                "pull requests"
            };
            let _ = events.send(SyncEvent::Warning(format!(
                "Pull requests: {failed} {noun} not read in full, read again next pull: {error:#}"
            )));
        }
        let written = self.repository()?.replace_pull_requests(&requests)?;
        let noted = self.set_pending_pr_refresh(&was_pending, &pending)?;
        Ok(written || noted)
    }

    /// The pull requests the last pull left to read again.
    fn pending_pr_refresh(&mut self) -> Result<HashSet<i64>> {
        Ok(self
            .repository()?
            .meta(db::PR_REFRESH_PENDING_KEY)?
            .and_then(|raw| serde_json::from_str::<Vec<i64>>(&raw).ok())
            .unwrap_or_default()
            .into_iter()
            .collect())
    }

    /// Records the pull requests to read again, and only when the set moved,
    /// so an idle project's pull still leaves the file untouched. Answers
    /// whether it was written.
    fn set_pending_pr_refresh(
        &mut self,
        before: &HashSet<i64>,
        pending: &HashSet<i64>,
    ) -> Result<bool> {
        if before == pending {
            return Ok(false);
        }
        let mut ids: Vec<i64> = pending.iter().copied().collect();
        ids.sort_unstable();
        self.repository()?
            .set_meta(db::PR_REFRESH_PENDING_KEY, &serde_json::to_string(&ids)?)?;
        Ok(true)
    }

    /// The rows, their graph, and the states they allow, all out of the same
    /// read, so what the main thread shows is what the database holds.
    fn reload(&mut self) -> Result<Snapshot> {
        Snapshot::load(self.repository()?)
    }

    /// The work item types in a batch whose states nobody has read yet, in the
    /// order they first appear.
    fn uncached_types(&mut self, tickets: &[Ticket]) -> Result<Vec<String>> {
        self.seed_typed_states()?;
        let mut types: Vec<String> = Vec::new();
        for ticket in tickets {
            if !self.typed_states.contains(&ticket.work_item_type)
                && !types.contains(&ticket.work_item_type)
            {
                types.push(ticket.work_item_type.clone());
            }
        }
        Ok(types)
    }

    /// Counts every type the database already holds states for as cached. A run
    /// that opens a filled database therefore asks the states endpoint for
    /// nothing at all, which is what keeps an idle incremental pull down to its
    /// two queries.
    fn seed_typed_states(&mut self) -> Result<()> {
        if self.typed_states_seeded {
            return Ok(());
        }
        self.typed_states_seeded = true;
        for work_item_type in self.repository()?.cached_state_types()? {
            self.typed_states.insert(work_item_type);
        }
        Ok(())
    }

    /// Reads the states of every work item type this pull saw for the first
    /// time and stores them. A type whose states could not be read is left
    /// uncached rather than failing the pull: the picker falls back to the
    /// states already in the database, and the next pull asks again.
    fn cache_type_states(&mut self, types: &[String], events: &Sender<SyncEvent>) -> Result<()> {
        for work_item_type in types {
            let fetched = self.source(events)?.work_item_type_states(work_item_type);
            let states = match fetched {
                Ok(states) => states,
                Err(error) if self.note_throttle(&error) => break,
                Err(_) => continue,
            };
            if states.is_empty() {
                continue;
            }
            self.repository()?
                .replace_type_states(work_item_type, &states)?;
            self.typed_states.insert(work_item_type.clone());
        }
        Ok(())
    }

    /// The work-item source, connecting on first use. The signed-in display
    /// name goes out once, right after that first connect.
    fn source(&mut self, events: &Sender<SyncEvent>) -> Result<&dyn WorkItemSource> {
        if self.source.is_none() {
            let source = self.connector.connect()?;
            if let Ok(Some(name)) = source.display_name() {
                let _ = events.send(SyncEvent::DisplayName(name));
            }
            self.source = Some(source);
        }
        Ok(self
            .source
            .as_deref()
            .expect("the source was just connected"))
    }

    /// The worker's own database handle. It never rebuilds the schema: the
    /// process that opened the database owns that decision.
    fn repository(&mut self) -> Result<&mut SqliteTicketRepository> {
        if self.repository.is_none() {
            self.repository = Some(SqliteTicketRepository::open_existing(&self.database)?);
        }
        let repository = self
            .repository
            .as_mut()
            .expect("the database was just opened");
        // A newer build may have rebuilt the file since this connection
        // opened; a row written from here would carry none of its new
        // columns, so the check is made on every write rather than once.
        repository.assert_current_schema()?;
        Ok(repository)
    }
}

/// Whether a policy build is still being decided, as the evaluation reports
/// it: anything short of `approved` or `rejected`.
fn build_undecided(status: &str) -> bool {
    !matches!(
        status.to_ascii_lowercase().as_str(),
        "approved" | "rejected" | "broken"
    )
}

/// When the next background pull is due, and whether one is already running.
/// This lives on the main thread so the timer needs no threads to test.
#[derive(Clone, Copy, Debug)]
pub struct SyncScheduler {
    interval: Option<Duration>,
    next_due: Option<Instant>,
    in_flight: bool,
    /// How many pulls in a row Azure DevOps has turned away. Every one past the
    /// first doubles the configured interval, so a project that is throttling
    /// is asked less and less often until one pull gets through.
    throttles: u32,
}

impl SyncScheduler {
    /// `None` disables the timer, leaving only pulls the user asks for.
    #[must_use]
    pub const fn new(interval: Option<Duration>) -> Self {
        Self {
            interval,
            next_due: None,
            in_flight: false,
            throttles: 0,
        }
    }

    #[must_use]
    pub const fn in_flight(&self) -> bool {
        self.in_flight
    }

    /// Ask for a pull at the next turn of the event loop.
    pub const fn schedule_now(&mut self, now: Instant) {
        self.next_due = Some(now);
    }

    /// Ask for a pull one interval from now, or for none at all when the timer
    /// is disabled or `--refresh` names an interval no clock can reach.
    pub fn schedule_next(&mut self, now: Instant) {
        self.next_due = self.interval.and_then(|interval| now.checked_add(interval));
    }

    /// Whether the event loop should send a pull. Never true while one is in
    /// flight, so pulls can not pile up behind a slow network.
    #[must_use]
    pub fn due(&self, now: Instant) -> bool {
        !self.in_flight && self.next_due.is_some_and(|due| now >= due)
    }

    /// Marks a pull as started, whatever asked for it.
    pub const fn start(&mut self) {
        self.in_flight = true;
        self.next_due = None;
    }

    /// A keypress asking for a pull: `false` when one is already running, so
    /// the press is reported rather than queued.
    pub const fn request_user_pull(&mut self) -> bool {
        if self.in_flight {
            return false;
        }
        self.start();
        true
    }

    /// Marks the pull in flight as finished and books the next timer pull. Any
    /// backoff consecutive throttles built up is dropped here: only throttles
    /// in a row are worth pushing the timer out for.
    pub fn finish(&mut self, now: Instant) {
        self.in_flight = false;
        self.throttles = 0;
        self.schedule_next(now);
    }

    /// Azure DevOps asked to be left alone for `retry_after`. The next pull goes
    /// no earlier than that, and no earlier than the doubled interval a run of
    /// throttles has reached; answers with when the next attempt is due, which
    /// is what the title counts down even when the timer is off entirely.
    pub fn pause(&mut self, now: Instant, retry_after: Duration) -> Instant {
        self.in_flight = false;
        self.throttles = self.throttles.saturating_add(1);
        let delay = retry_after.max(self.backoff());
        let until = now.checked_add(delay).unwrap_or(now);
        // `--refresh 0` stays off: a throttle is a reason to pull later, never
        // a reason to start pulling at all.
        self.next_due = self.interval.and(Some(until));
        until
    }

    /// The floor a run of throttles puts under the next pull. The first one
    /// honours the wait Azure DevOps named and nothing more; each one after it
    /// doubles the configured interval, up to [`MAX_BACKOFF`].
    fn backoff(&self) -> Duration {
        let Some(interval) = self.interval.filter(|_| self.throttles > 1) else {
            return Duration::ZERO;
        };
        // Shifting is capped well before it could overflow; the cap below is
        // what actually decides the answer.
        interval
            .saturating_mul(1 << (self.throttles - 1).min(16))
            .min(MAX_BACKOFF)
    }

    /// Gives up on the timer entirely, for when the worker is gone.
    pub const fn stop(&mut self) {
        self.interval = None;
        self.next_due = None;
        self.in_flight = false;
        self.throttles = 0;
    }

    /// How long the event loop may sleep before the next pull is due.
    #[must_use]
    pub fn time_until_due(&self, now: Instant) -> Option<Duration> {
        if self.in_flight {
            return None;
        }
        self.next_due.map(|due| due.saturating_duration_since(now))
    }
}

#[cfg(test)]
mod tests {
    use crate::model::{PrReviewer, PrStatus, RunResult, RunStatus};

    use super::*;
    use crate::azure::{RequestRejected, Throttled};
    use crate::classification::NodeKind;
    use crate::edit::FieldEdit;
    use crate::model::{
        CommentRecord, HistoryRecord, RelationKind, RelationRecord, StateCategory, Ticket,
        TicketKey,
    };
    use crate::timestamp::ts;
    use serde_json::json;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};
    use tempfile::{TempDir, tempdir};

    fn ticket(id: i64, title: &str) -> Ticket {
        Ticket {
            assigned_to: Some("Avery Chen".into()),
            priority: Some(2),
            changed_at: ts("2026-02-01T00:00:00Z"),
            ..Ticket::fixture(id, title)
        }
    }

    /// One write the worker made: the work item id, and the document it sent.
    type SentPatch = (i64, Vec<Value>);

    /// One create the worker made: the type, the operations that set its
    /// fields, and the parent it was filed under.
    type Creation = (String, Vec<Value>, Option<i64>);

    /// One move the worker made: the work item, and the parent it was given.
    type Move = (i64, Option<i64>);

    /// A scripted stand-in for Azure DevOps: each pull takes the next result, and
    /// a write answers with the stored copy or with the refusal it was given.
    #[derive(Clone, Default)]
    struct FakeSource {
        results: Arc<Mutex<Vec<Result<SyncBatch, String>>>>,
        /// The ids the project still lists. Unset means every id the fake has
        /// ever handed out, so nothing looks deleted.
        live_ids: Arc<Mutex<Option<Vec<i64>>>>,
        /// Every id handed out, which is what an unset `live_ids` answers with.
        handed_out: Arc<Mutex<Vec<i64>>>,
        /// The watermark each incremental pull was asked to start from.
        watermarks: Arc<Mutex<Vec<Timestamp>>>,
        /// Requests that would have gone over the wire, one per query and one
        /// per batch of work items read.
        requests: Arc<Mutex<usize>>,
        /// The copy a write answers with, and the links that come with it.
        stored: Option<StoredWorkItem>,
        /// The status and message a write is refused with instead.
        refusal: Option<(u16, String)>,
        /// Every patch document the worker sent.
        patches: Arc<Mutex<Vec<SentPatch>>>,
        display_name: Option<String>,
        /// The states each work item type answers with.
        type_states: Arc<Mutex<HashMap<String, Vec<StateOption>>>>,
        /// Every work item type whose states were asked for.
        asked_types: Arc<Mutex<Vec<String>>>,
        /// The comments and history each work item answers with.
        details: Arc<Mutex<HashMap<i64, WorkItemDetails>>>,
        /// Every work item whose details were asked for, in order, throttled
        /// refusals included.
        detailed: Arc<Mutex<Vec<i64>>>,
        /// The waits this source turns work item reads and writes away with,
        /// in order. An empty list answers everything it is asked.
        throttles: Arc<Mutex<Vec<Duration>>>,
        /// The same, for the comments and history endpoints, so a test can
        /// throttle what a pull reads on the side without throttling the pull.
        detail_throttles: Arc<Mutex<Vec<Duration>>>,
        /// The project's team members, or `None` for a source that cannot list
        /// them, which is what the trait's default leaves behind.
        team_members: Option<Vec<Identity>>,
        /// What the repositories endpoint refuses with: a code project that
        /// will not answer.
        code_refusal: Option<String>,
        /// The project's classification trees, or `None` for a source that
        /// cannot read them.
        classification_nodes: Option<Vec<ClassificationNode>>,
        /// The comment a post answers with, or `None` to refuse the post the
        /// way a work item nobody may comment on would.
        comment: Option<CommentRecord>,
        /// Every comment body posted, with the work item it was posted on.
        posted: Arc<Mutex<Vec<(i64, String)>>>,
        /// The types this source says the project's process offers, or `None`
        /// for one that cannot read them.
        work_item_types: Option<Vec<String>>,
        /// Every create the worker sent: the type, the field operations, and
        /// the parent it named.
        created: Arc<Mutex<Vec<Creation>>>,
        /// Every move the worker sent: the work item, and the parent it named.
        reparented: Arc<Mutex<Vec<Move>>>,
        /// Every work item the worker asked to have deleted, in order.
        deleted: Arc<Mutex<Vec<i64>>>,
        /// What this source pulls, for the tests about recording it. `None`
        /// stands in for a source that does not know, which is what leaves
        /// every other test's database free of sync scope rows.
        scope: Option<SyncScope>,
        /// The condition this source derives once connected — a team's areas
        /// — or `None` for one that only knows what it was configured with.
        scope_condition: Option<String>,
        /// The sprints this source's teams are in, none without a team.
        team_iterations: Vec<String>,
        /// The work items this source answers a read by id with, whatever the
        /// scope says, and every id list it was asked for, in order.
        parents: Arc<Mutex<Vec<StoredWorkItem>>>,
        fetched_by_ids: Arc<Mutex<Vec<Vec<i64>>>>,
        /// Every run this source was asked to start, cancel or retry.
        started: Arc<Mutex<Vec<String>>>,
        /// The active pull requests it lists, and every one whose extras were
        /// read.
        pull_requests: Arc<Mutex<Vec<PullRequest>>>,
        pr_extras: Arc<Mutex<Vec<i64>>>,
        /// The completed pull requests it lists, and why the closed pages are
        /// refused instead of listed.
        pr_closed: Arc<Mutex<Vec<PullRequest>>>,
        pr_closed_refusal: Arc<Mutex<Option<String>>>,
        /// The pull requests whose work items it will not read, and what a
        /// work items read answers with instead of the usual one.
        pr_failing: Arc<Mutex<Vec<i64>>>,
        pr_work_items: Arc<Mutex<Option<Vec<i64>>>>,
        /// The waits a pull request's work items read is turned away with.
        pr_throttles: Arc<Mutex<Vec<Duration>>>,
        /// Who this source says is signed in, how often it was asked, and
        /// every vote it took.
        my_id: Option<String>,
        my_id_reads: Arc<Mutex<usize>>,
        votes: Arc<Mutex<Vec<String>>>,
        /// The documents sent to the pull request endpoint, and the comments
        /// left on one.
        pr_patches: Arc<Mutex<Vec<String>>>,
        pr_comments: Arc<Mutex<Vec<String>>>,
        /// The links it was asked to make, as `project repo pr work-item`.
        pr_links: Arc<Mutex<Vec<String>>>,
        /// The repositories this source lists, and the project GUID they carry.
        repos: Arc<Mutex<Vec<Repo>>>,
        /// The pipelines and runs it lists, and how often they were asked for.
        pipelines: Arc<Mutex<Vec<Pipeline>>>,
        runs: Arc<Mutex<Vec<Run>>>,
        pipeline_requests: Arc<Mutex<usize>>,
        project_id: Option<String>,
        /// How many times the repositories were asked for.
        repo_requests: Arc<Mutex<usize>>,
    }

    impl FakeSource {
        fn with(results: Vec<Result<SyncBatch, String>>) -> Self {
            Self {
                results: Arc::new(Mutex::new(results)),
                display_name: Some("Jacob Ragsdale".into()),
                ..Self::default()
            }
        }

        fn storing(ticket: Ticket, relations: Vec<RelationRecord>) -> Self {
            Self {
                stored: Some((ticket, relations, Vec::new())),
                ..Self::with(vec![Ok(SyncBatch::default())])
            }
        }

        fn refusing(status: u16, message: &str) -> Self {
            Self {
                refusal: Some((status, message.to_owned())),
                ..Self::with(vec![Ok(SyncBatch::default())])
            }
        }

        /// Turns the next requests away for throttling, naming one wait each.
        fn throttling(self, waits: Vec<Duration>) -> Self {
            *self.throttles.lock().unwrap() = waits;
            self
        }

        /// The same for the details endpoints, which a pull reads on the side.
        fn throttling_details(self, waits: Vec<Duration>) -> Self {
            *self.detail_throttles.lock().unwrap() = waits;
            self
        }

        fn with_states(self, work_item_type: &str, states: Vec<StateOption>) -> Self {
            self.type_states
                .lock()
                .unwrap()
                .insert(work_item_type.to_owned(), states);
            self
        }

        /// What one work item's comments and history endpoints answer with.
        fn with_details(self, id: i64, details: WorkItemDetails) -> Self {
            self.details.lock().unwrap().insert(id, details);
            self
        }

        /// The record a post answers with, which is what the worker stores.
        fn commenting(self, comment: CommentRecord) -> Self {
            Self {
                comment: Some(comment),
                ..self
            }
        }

        fn with_types(self, types: Vec<&str>) -> Self {
            Self {
                work_item_types: Some(types.into_iter().map(ToOwned::to_owned).collect()),
                ..self
            }
        }

        fn with_team(self, members: Vec<Identity>) -> Self {
            Self {
                team_members: Some(members),
                ..self
            }
        }

        fn with_nodes(self, nodes: Vec<ClassificationNode>) -> Self {
            Self {
                classification_nodes: Some(nodes),
                ..self
            }
        }

        /// The work items this source answers a read by id with, whatever the
        /// scope says: the parents a pull brings in from outside it.
        fn with_parents(self, parents: Vec<StoredWorkItem>) -> Self {
            Self {
                parents: Arc::new(Mutex::new(parents)),
                ..self
            }
        }

        /// The condition this source derives once connected, as a team's
        /// areas are.
        fn deriving(self, condition: &str) -> Self {
            Self {
                scope_condition: Some(condition.to_owned()),
                ..self
            }
        }

        /// One more sprint a team of this source is in.
        fn in_sprint(mut self, path: &str) -> Self {
            self.team_iterations.push(path.to_owned());
            self
        }

        /// Which project this source pulls, and how much of it.
        fn scoped(self, condition: Option<&str>) -> Self {
            Self {
                scope: Some(SyncScope {
                    organization: "demo".into(),
                    project: "atlas".into(),
                    condition: condition.map(ToOwned::to_owned),
                }),
                ..self
            }
        }

        /// The ids the project still lists, whatever the pulls returned.
        fn listing(self, ids: Vec<i64>) -> Self {
            *self.live_ids.lock().unwrap() = Some(ids);
            self
        }

        /// One query, plus one read per batch of work items it named.
        fn take_next_batch(&self) -> Result<SyncBatch> {
            *self.requests.lock().unwrap() += 1;
            if let Some(refusal) = throttled(&self.throttles) {
                return Err(refusal);
            }
            let batch = match self.results.lock().unwrap().remove(0) {
                Ok(batch) => batch,
                Err(message) => return Err(anyhow::anyhow!(message)),
            };
            if !batch.tickets.is_empty() {
                *self.requests.lock().unwrap() += 1;
            }
            let mut handed_out = self.handed_out.lock().unwrap();
            for ticket in &batch.tickets {
                if !handed_out.contains(&ticket.key.id) {
                    handed_out.push(ticket.key.id);
                }
            }
            Ok(batch)
        }
    }

    impl WorkItemSource for FakeSource {
        fn pull(&self) -> Result<SyncBatch> {
            self.take_next_batch()
        }

        fn pull_changed_since(&self, watermark: Timestamp) -> Result<SyncBatch> {
            self.watermarks.lock().unwrap().push(watermark);
            self.take_next_batch()
        }

        fn scope_condition(&self) -> Result<Option<String>> {
            Ok(self.scope_condition.clone())
        }

        fn fetch_by_ids(&self, ids: &[i64]) -> Result<SyncBatch> {
            self.fetched_by_ids.lock().unwrap().push(ids.to_vec());
            let parents = self.parents.lock().unwrap();
            let mut batch = SyncBatch::default();
            for id in ids {
                if let Some((ticket, relations, artifacts)) =
                    parents.iter().find(|(ticket, ..)| ticket.key.id == *id)
                {
                    batch.tickets.push(ticket.clone());
                    batch.relations.extend(relations.iter().cloned());
                    batch.artifacts.extend(artifacts.iter().cloned());
                }
            }
            Ok(batch)
        }

        fn team_current_iterations(&self) -> Result<Vec<String>> {
            Ok(self.team_iterations.clone())
        }

        fn list_ids(&self) -> Result<Vec<i64>> {
            *self.requests.lock().unwrap() += 1;
            Ok(self
                .live_ids
                .lock()
                .unwrap()
                .clone()
                .unwrap_or_else(|| self.handed_out.lock().unwrap().clone()))
        }

        fn display_name(&self) -> Result<Option<String>> {
            Ok(self.display_name.clone())
        }

        fn repositories(&self) -> Result<(Vec<Repo>, Option<String>)> {
            *self.repo_requests.lock().unwrap() += 1;
            if let Some(reason) = &self.code_refusal {
                return Err(anyhow::anyhow!("{reason}"));
            }
            Ok((self.repos.lock().unwrap().clone(), self.project_id.clone()))
        }

        fn trigger_run(&self, pipeline_id: i64, branch: &str) -> Result<Run> {
            self.started
                .lock()
                .unwrap()
                .push(format!("trigger {pipeline_id} refs/heads/{branch}"));
            Ok(run(20, pipeline_id, RunStatus::InProgress, None))
        }

        fn run_action(&self, run_id: i64, retry: bool) -> Result<Run> {
            let verb = if retry { "retry" } else { "cancel" };
            self.started
                .lock()
                .unwrap()
                .push(format!("{verb} {run_id}"));
            Ok(run(
                run_id,
                1,
                if retry {
                    RunStatus::InProgress
                } else {
                    RunStatus::Cancelling
                },
                None,
            ))
        }

        fn my_id(&self) -> Result<Option<String>> {
            *self.my_id_reads.lock().unwrap() += 1;
            Ok(self.my_id.clone())
        }

        fn vote_pull_request(
            &self,
            repo_id: &str,
            id: i64,
            reviewer_id: &str,
            vote: i8,
        ) -> Result<()> {
            self.votes
                .lock()
                .unwrap()
                .push(format!("{repo_id}/{id} {reviewer_id} {vote}"));
            Ok(())
        }

        fn pull_request_action(
            &self,
            _repo_id: &str,
            id: i64,
            action: PrAction,
            me: Option<&str>,
        ) -> Result<PullRequest> {
            let body = pull_request_patch(&action, me);
            self.pr_patches.lock().unwrap().push(body.to_string());
            Ok(pull_request(id, "commit-a", PrStatus::Active))
        }

        fn link_work_item(
            &self,
            project_id: &str,
            repo_id: &str,
            id: i64,
            work_item: i64,
        ) -> Result<()> {
            self.pr_links
                .lock()
                .unwrap()
                .push(format!("{project_id} {repo_id} {id} {work_item}"));
            Ok(())
        }

        fn create_branch(&self, repo_id: &str, name: &str, from_ref: &str) -> Result<()> {
            self.pr_links
                .lock()
                .unwrap()
                .push(format!("create {repo_id} {name} from {from_ref}"));
            Ok(())
        }

        fn link_branch(
            &self,
            project_id: &str,
            repo_id: &str,
            branch: &str,
            work_item: i64,
        ) -> Result<()> {
            self.pr_links.lock().unwrap().push(format!(
                "branch {project_id} {repo_id} {branch} {work_item}"
            ));
            Ok(())
        }

        fn comment_on_pull_request(&self, _repo_id: &str, id: i64, text: &str) -> Result<PrThread> {
            self.pr_comments
                .lock()
                .unwrap()
                .push(format!("{id} {text}"));
            Ok(PrThread {
                id: 3,
                author: "Jacob Ragsdale".into(),
                text: text.to_owned(),
                published_at: None,
                status: "active".into(),
            })
        }

        fn pull_requests(&self, status: &str, _top: usize) -> Result<Vec<PullRequest>> {
            if status == "active" {
                return Ok(self.pull_requests.lock().unwrap().clone());
            }
            if let Some(reason) = self.pr_closed_refusal.lock().unwrap().as_ref() {
                return Err(anyhow!("{reason}"));
            }
            Ok(if status == "completed" {
                self.pr_closed.lock().unwrap().clone()
            } else {
                Vec::new()
            })
        }

        fn pull_request_work_items(&self, _repo_id: &str, id: i64) -> Result<Vec<i64>> {
            self.pr_extras.lock().unwrap().push(id);
            if self.pr_failing.lock().unwrap().contains(&id) {
                return Err(anyhow!("HTTP 500 for pullRequests/{id}/workitems"));
            }
            if let Some(refusal) = throttled(&self.pr_throttles) {
                return Err(refusal);
            }
            Ok(self
                .pr_work_items
                .lock()
                .unwrap()
                .clone()
                .unwrap_or_else(|| vec![10_001]))
        }

        fn pipelines(&self) -> Result<Vec<Pipeline>> {
            *self.pipeline_requests.lock().unwrap() += 1;
            Ok(self.pipelines.lock().unwrap().clone())
        }

        fn runs(&self) -> Result<Vec<Run>> {
            Ok(self.runs.lock().unwrap().clone())
        }

        fn patch_work_item(&self, id: i64, patch: &[Value]) -> Result<StoredWorkItem> {
            self.patches.lock().unwrap().push((id, patch.to_vec()));
            if let Some(refusal) = throttled(&self.throttles) {
                return Err(refusal);
            }
            if let Some((status, message)) = &self.refusal {
                return Err(anyhow::Error::new(RequestRejected::new(
                    *status,
                    format!("https://dev.azure.com/demo/_apis/wit/workitems/{id}"),
                    message.clone(),
                )));
            }
            self.stored
                .clone()
                .context("the fake source was not given a stored copy")
        }

        fn team_members(&self) -> Result<Vec<Identity>> {
            self.team_members
                .clone()
                .context("the fake source cannot list teams")
        }

        fn classification_nodes(&self) -> Result<Vec<ClassificationNode>> {
            self.classification_nodes
                .clone()
                .context("the fake source cannot read classification nodes")
        }

        fn work_item_type_states(&self, work_item_type: &str) -> Result<Vec<StateOption>> {
            *self.requests.lock().unwrap() += 1;
            self.asked_types
                .lock()
                .unwrap()
                .push(work_item_type.to_owned());
            self.type_states
                .lock()
                .unwrap()
                .get(work_item_type)
                .cloned()
                .with_context(|| format!("no states for {work_item_type}"))
        }

        fn work_item_types(&self) -> Result<Vec<String>> {
            self.work_item_types
                .clone()
                .context("the fake source cannot list work item types")
        }

        fn create_work_item(
            &self,
            work_item_type: &str,
            fields: &[Value],
            parent: Option<i64>,
        ) -> Result<StoredWorkItem> {
            self.created
                .lock()
                .unwrap()
                .push((work_item_type.to_owned(), fields.to_vec(), parent));
            if let Some((status, message)) = &self.refusal {
                return Err(anyhow::Error::new(RequestRejected::new(
                    *status,
                    "https://dev.azure.com/demo/atlas/_apis/wit/workitems/$Issue".to_owned(),
                    message.clone(),
                )));
            }
            self.stored
                .clone()
                .context("the fake source was not given a stored copy")
        }

        fn reparent_work_item(&self, id: i64, new_parent: Option<i64>) -> Result<StoredWorkItem> {
            self.reparented.lock().unwrap().push((id, new_parent));
            if let Some((status, message)) = &self.refusal {
                return Err(anyhow::Error::new(RequestRejected::new(
                    *status,
                    format!("https://dev.azure.com/demo/_apis/wit/workitems/{id}"),
                    message.clone(),
                )));
            }
            self.stored
                .clone()
                .context("the fake source was not given a stored copy")
        }

        fn delete_work_item(&self, id: i64) -> Result<()> {
            self.deleted.lock().unwrap().push(id);
            if let Some((status, message)) = &self.refusal {
                return Err(anyhow::Error::new(RequestRejected::new(
                    *status,
                    format!("https://dev.azure.com/demo/_apis/wit/workitems/{id}"),
                    message.clone(),
                )));
            }
            Ok(())
        }

        fn post_comment(&self, id: i64, html: &str) -> Result<CommentRecord> {
            self.posted.lock().unwrap().push((id, html.to_owned()));
            self.comment
                .clone()
                .context("HTTP 403: the work item is read only")
        }

        /// Recorded beside the posts, under the comment's id rather than the
        /// work item's.
        fn edit_comment(&self, _id: i64, comment_id: i64, html: &str) -> Result<CommentRecord> {
            self.posted
                .lock()
                .unwrap()
                .push((comment_id, html.to_owned()));
            self.comment
                .clone()
                .context("HTTP 403: only the author can edit a comment")
        }

        /// Two requests over the wire: one page of comments and one of updates.
        fn fetch_details(&self, id: i64) -> Result<WorkItemDetails> {
            *self.requests.lock().unwrap() += 2;
            self.detailed.lock().unwrap().push(id);
            if let Some(refusal) = throttled(&self.detail_throttles) {
                return Err(refusal);
            }
            Ok(self
                .details
                .lock()
                .unwrap()
                .get(&id)
                .cloned()
                .unwrap_or_default())
        }
    }

    impl SourceConnector for FakeSource {
        fn connect(&mut self) -> Result<Box<dyn WorkItemSource>> {
            Ok(Box::new(self.clone()))
        }

        fn scope(&self) -> Option<SyncScope> {
            self.scope.clone()
        }
    }

    /// The next refusal a throttling queue has left, shaped like the one Azure
    /// DevOps answers a spent budget with.
    fn throttled(waits: &Mutex<Vec<Duration>>) -> Option<anyhow::Error> {
        let mut waits = waits.lock().unwrap();
        (!waits.is_empty()).then(|| {
            anyhow::Error::new(Throttled::new(
                waits.remove(0),
                429,
                "https://dev.azure.com/demo/_apis/wit/wiql",
                "too many requests",
            ))
        })
    }

    /// A database holding one ticket, plus the worker reading and writing it.
    fn seeded_database(directory: &TempDir) -> PathBuf {
        seeded_database_of(directory, &[ticket(1, "Existing")])
    }

    fn seeded_database_of(directory: &TempDir, tickets: &[Ticket]) -> PathBuf {
        let path = directory.path().join("tickets.sqlite3");
        let mut repository = SqliteTicketRepository::open(&path).unwrap();
        repository
            .replace_all(tickets, &TicketGraph::default(), None)
            .unwrap();
        path
    }

    /// A database a previous pull already left a watermark in, which is what
    /// makes the next pull incremental.
    fn watermarked_database(
        directory: &TempDir,
        tickets: &[Ticket],
        graph: &TicketGraph,
        watermark: &str,
    ) -> PathBuf {
        let path = directory.path().join("tickets.sqlite3");
        let mut repository = SqliteTicketRepository::open(&path).unwrap();
        repository.replace_all(tickets, graph, None).unwrap();
        repository.set_meta(db::WATERMARK_KEY, watermark).unwrap();
        path
    }

    fn stored_meta(path: &PathBuf, key: &str) -> Option<String> {
        SqliteTicketRepository::open_existing(path)
            .unwrap()
            .meta(key)
            .unwrap()
    }

    fn stored_watermark(path: &PathBuf) -> Option<String> {
        stored_meta(path, db::WATERMARK_KEY)
    }

    fn edited(handle: &SyncHandle) -> Result<EditApplied, EditRejection> {
        loop {
            match next_event(handle) {
                SyncEvent::Edited(result) => return *result,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected an edit to finish, got {other:?}"),
            }
        }
    }

    fn edit_request(id: i64, state: &str, expected_revision: i64) -> EditRequest {
        EditRequest {
            key: TicketKey {
                organization: "demo".into(),
                id,
            },
            expected_revision,
            edit: FieldEdit::state(state),
        }
    }

    fn next_event(handle: &SyncHandle) -> SyncEvent {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            if let Some(event) = handle.try_event() {
                return event;
            }
            assert!(Instant::now() < deadline, "the sync worker timed out");
            thread::yield_now();
        }
    }

    /// The outcome of the next pull, past the display name the first connect
    /// reports.
    fn pulled(handle: &SyncHandle) -> SyncOutcome {
        loop {
            match next_event(handle) {
                SyncEvent::Finished { outcome, .. } => return outcome,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a finished pull, got {other:?}"),
            }
        }
    }

    /// The next pull's outcome and the wait it asked the timer to hold off for.
    fn pulled_with_pause(handle: &SyncHandle) -> (SyncOutcome, Option<Duration>) {
        loop {
            match next_event(handle) {
                SyncEvent::Finished { outcome, pause, .. } => return (outcome, pause),
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a finished pull, got {other:?}"),
            }
        }
    }

    /// How the next details request ended, past the display name the first
    /// connect reports.
    fn detailed(handle: &SyncHandle) -> DetailsOutcome {
        loop {
            match next_event(handle) {
                SyncEvent::Details(outcome) => return *outcome,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a details fetch to finish, got {other:?}"),
            }
        }
    }

    /// One work item's comments and history, as a fake source hands them over.
    fn details_of(key: &TicketKey) -> WorkItemDetails {
        WorkItemDetails {
            comments: vec![CommentRecord {
                ticket: key.clone(),
                comment_id: 5,
                created_at: ts("2026-03-04T00:00:00Z"),
                author: Some("Avery Chen".into()),
                text: "Looks good".into(),
                html: String::new(),
            }],
            history: vec![HistoryRecord {
                ticket: key.clone(),
                revision: 4,
                changed_at: ts("2026-03-05T10:00:00Z"),
                changed_by: Some("Jacob Ragsdale".into()),
                field_name: "State".into(),
                old_value: Some("To Do".into()),
                new_value: Some("Doing".into()),
            }],
        }
    }

    /// How the next comment ended, past the display name the first connect
    /// reports.
    fn commented(handle: &SyncHandle) -> Result<CommentRecord, CommentRejection> {
        loop {
            match next_event(handle) {
                SyncEvent::Commented(result) => return *result,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a comment to finish, got {other:?}"),
            }
        }
    }

    /// One comment as Azure DevOps hands it back, carrying the id, date, and
    /// author only the server can give it.
    fn posted_comment(id: i64, at: &str, text: &str) -> CommentRecord {
        CommentRecord {
            ticket: TicketKey {
                organization: "demo".into(),
                id: 1,
            },
            comment_id: id,
            created_at: ts(at),
            author: Some("Jacob Ragsdale".into()),
            text: text.into(),
            html: String::new(),
        }
    }

    fn stored_comments(path: &PathBuf) -> Vec<CommentRecord> {
        SqliteTicketRepository::open_existing(path)
            .unwrap()
            .load_graph()
            .unwrap()
            .comments
    }

    fn finished(handle: &SyncHandle) -> (PullOrigin, SyncOutcome) {
        match next_event(handle) {
            SyncEvent::Finished {
                origin, outcome, ..
            } => (origin, outcome),
            other => panic!("expected a finished pull, got {other:?}"),
        }
    }

    #[test]
    fn a_pull_records_the_project_and_condition_it_ran_under() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource::with(vec![Ok(SyncBatch {
            tickets: vec![ticket(7, "Pulled")],
            relations: Vec::new(),
            artifacts: Vec::new(),
        })])
        .scoped(Some("[System.WorkItemType] <> 'Test Case'"));
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        assert!(matches!(pulled(&handle), SyncOutcome::Pulled { .. }));

        assert_eq!(
            stored_meta(&path, db::ORGANIZATION_KEY).as_deref(),
            Some("demo"),
            "the database records which project filled it"
        );
        assert_eq!(
            stored_meta(&path, db::PROJECT_KEY).as_deref(),
            Some("atlas")
        );
        assert_eq!(
            stored_meta(&path, db::SYNC_SCOPE_KEY).as_deref(),
            Some("[System.WorkItemType] <> 'Test Case'"),
            "and how much of it was asked for"
        );
    }

    #[test]
    fn a_changed_scope_pulls_the_project_again_and_stores_the_new_condition() {
        let directory = tempdir().unwrap();
        let path = watermarked_database(
            &directory,
            &[ticket(1, "Existing")],
            &TicketGraph::default(),
            "2026-02-01T00:00:00Z",
        );
        let mut repository = SqliteTicketRepository::open_existing(&path).unwrap();
        repository
            .set_meta(db::SYNC_SCOPE_KEY, "[System.WorkItemType] <> 'Test Case'")
            .unwrap();
        drop(repository);
        let source = FakeSource::with(vec![
            Ok(SyncBatch {
                tickets: vec![ticket(7, "In the new scope")],
                relations: Vec::new(),
                artifacts: Vec::new(),
            }),
            Ok(SyncBatch {
                tickets: vec![ticket(8, "Changed since")],
                relations: Vec::new(),
                artifacts: Vec::new(),
            }),
        ])
        .scoped(Some("[System.ChangedDate] > @today-180"));
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        let SyncOutcome::Pulled { mode, .. } = pulled(&handle) else {
            panic!("expected a successful pull");
        };
        assert_eq!(
            mode,
            SyncMode::Full,
            "a watermark says what changed, not what the old condition kept out"
        );
        assert_eq!(
            stored_meta(&path, db::SYNC_SCOPE_KEY).as_deref(),
            Some("[System.ChangedDate] > @today-180")
        );
        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        assert_eq!(
            stored.load_all().unwrap().len(),
            1,
            "the work items the old condition let through are gone"
        );

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        let SyncOutcome::Pulled { mode, .. } = pulled(&handle) else {
            panic!("expected a successful pull");
        };
        assert_eq!(
            mode,
            SyncMode::Incremental,
            "the condition matches what the rows were pulled under, so the watermark is trusted"
        );
    }

    #[test]
    fn a_pull_replaces_the_database_and_hands_back_what_it_wrote() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let batch = SyncBatch {
            tickets: vec![ticket(7, "Pulled"), ticket(8, "Also pulled")],
            relations: vec![RelationRecord {
                from: ticket(8, "Also pulled").key,
                to: ticket(7, "Pulled").key,
                kind: RelationKind::Parent,
            }],
            artifacts: Vec::new(),
        };
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(FakeSource::with(vec![Ok(batch), Ok(SyncBatch::default())])),
        )
        .unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        assert!(
            matches!(next_event(&handle), SyncEvent::DisplayName(name) if name == "Jacob Ragsdale"),
            "the first connect reports who is signed in"
        );
        let (origin, outcome) = finished(&handle);
        assert_eq!(origin, PullOrigin::Timer);
        let SyncOutcome::Pulled {
            snapshot,
            mode,
            count,
        } = outcome
        else {
            panic!("expected a successful pull");
        };
        assert_eq!(
            mode,
            SyncMode::Full,
            "a database with no watermark is filled whole"
        );
        assert_eq!(count, 2);
        assert_eq!(snapshot.ticket_count(), 2);

        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        let mut titles: Vec<String> = stored
            .load_all()
            .unwrap()
            .into_iter()
            .map(|ticket| ticket.title)
            .collect();
        titles.sort();
        assert_eq!(titles, ["Also pulled", "Pulled"]);
        assert_eq!(stored.load_graph().unwrap().relations.len(), 1);

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        let (origin, _) = finished(&handle);
        assert_eq!(
            origin,
            PullOrigin::User,
            "the display name is reported once, not on every pull"
        );
    }

    #[test]
    fn a_pull_caches_the_states_of_every_work_item_type_it_saw_once() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let mut bug = ticket(9, "A bug");
        bug.work_item_type = "Bug".into();
        let batch = || SyncBatch {
            tickets: vec![ticket(7, "Pulled"), ticket(8, "Also pulled"), bug.clone()],
            relations: Vec::new(),
            artifacts: Vec::new(),
        };
        let task_states = vec![
            StateOption::new("To Do", StateCategory::Proposed),
            StateOption::new("Doing", StateCategory::InProgress),
            StateOption::new("Done", StateCategory::Completed),
        ];
        let source = FakeSource::with(vec![Ok(batch()), Ok(batch())])
            .with_states("Task", task_states.clone());
        let asked = Arc::clone(&source.asked_types);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let SyncOutcome::Pulled { snapshot, .. } = pulled(&handle) else {
            panic!("expected a successful pull");
        };
        assert_eq!(
            snapshot.states().states_for("Task"),
            task_states,
            "the rows and the states they allow come out of the same read"
        );
        assert_eq!(
            SqliteTicketRepository::open_existing(&path)
                .unwrap()
                .load_type_states()
                .unwrap()
                .states_for("Task"),
            task_states,
            "the worker wrote them where the picker reads them"
        );

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        pulled(&handle);
        assert_eq!(
            *asked.lock().unwrap(),
            ["Task", "Bug", "Bug"],
            "a cached type is asked once; a type whose states failed is asked again"
        );
    }

    fn repo(id: &str, name: &str) -> Repo {
        Repo {
            id: id.to_owned(),
            name: name.to_owned(),
            project: "atlas".into(),
            default_branch: Some("refs/heads/main".into()),
            remote_url: format!("https://dev.azure.com/demo/atlas/_git/{name}"),
            ssh_url: format!("git@ssh.dev.azure.com:v3/demo/atlas/{name}"),
            web_url: format!("https://dev.azure.com/demo/atlas/_git/{name}"),
            is_disabled: false,
            size: Some(4_096),
        }
    }

    #[test]
    fn a_pull_stores_the_projects_repositories_and_writes_nothing_the_second_time() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource {
            repos: Arc::new(Mutex::new(vec![
                repo("aaa-111", "ticket-tui"),
                repo("bbb-222", "skillbook"),
            ])),
            project_id: Some("project-guid".into()),
            ..FakeSource::with(vec![
                Ok(SyncBatch {
                    tickets: vec![ticket(1, "Existing")],
                    relations: Vec::new(),
                    artifacts: Vec::new(),
                }),
                Ok(SyncBatch {
                    tickets: Vec::new(),
                    relations: Vec::new(),
                    artifacts: Vec::new(),
                }),
            ])
        };
        let repo_requests = Arc::clone(&source.repo_requests);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let SyncOutcome::Pulled { snapshot, .. } = pulled(&handle) else {
            panic!("expected a pull");
        };
        assert_eq!(
            snapshot
                .repos()
                .iter()
                .map(|repo| repo.name.as_str())
                .collect::<Vec<_>>(),
            ["skillbook", "ticket-tui"],
            "the snapshot carries them, by name"
        );

        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        assert_eq!(
            stored.load_repos().unwrap().len(),
            2,
            "and so does the file"
        );
        assert_eq!(
            stored.meta(db::PROJECT_ID_KEY).unwrap().as_deref(),
            Some("project-guid"),
            "the project GUID the pull request and artifact endpoints want came with them"
        );
        drop(stored);
        let signature = crate::db::data_signature(&path);

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        assert!(
            matches!(pulled(&handle), SyncOutcome::Unchanged),
            "the same repositories and no work items is nothing to write"
        );
        assert_eq!(*repo_requests.lock().unwrap(), 2, "asked once per pull");
        assert_eq!(
            crate::db::data_signature(&path),
            signature,
            "and an idle project leaves the file alone"
        );
    }

    fn pipeline(id: i64, name: &str) -> Pipeline {
        Pipeline {
            id,
            name: name.to_owned(),
            folder: "\\".into(),
            repo_id: Some("aaa-111".into()),
            default_branch: Some("refs/heads/main".into()),
            url: format!("https://dev.azure.com/demo/atlas/_build?definitionId={id}"),
            queue_status: "enabled".into(),
        }
    }

    fn run(id: i64, pipeline_id: i64, status: RunStatus, result: Option<RunResult>) -> Run {
        Run {
            id,
            pipeline_id,
            build_number: format!("20260829.{id}"),
            status,
            result,
            source_branch: "refs/heads/main".into(),
            source_version: "abc1234".into(),
            requested_for: Some("Jacob Ragsdale".into()),
            reason: "individualCI".into(),
            pr_id: None,
            queue_time: Some(crate::timestamp::ts("2026-08-29T10:00:00Z")),
            start_time: Some(crate::timestamp::ts("2026-08-29T10:00:05Z")),
            finish_time: None,
            url: format!("https://dev.azure.com/demo/atlas/_build/results?buildId={id}"),
        }
    }

    #[test]
    fn a_pull_stores_the_pipelines_and_the_run_window_and_follows_a_run_that_moves() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let pipelines = Arc::new(Mutex::new(vec![pipeline(1, "ticket-tui CI")]));
        let runs = Arc::new(Mutex::new(vec![
            run(9, 1, RunStatus::InProgress, None),
            run(8, 1, RunStatus::Completed, Some(RunResult::Succeeded)),
        ]));
        let source = FakeSource {
            pipelines: Arc::clone(&pipelines),
            runs: Arc::clone(&runs),
            ..FakeSource::with(vec![
                Ok(SyncBatch {
                    tickets: vec![ticket(1, "Existing")],
                    relations: Vec::new(),
                    artifacts: Vec::new(),
                }),
                Ok(SyncBatch {
                    tickets: Vec::new(),
                    relations: Vec::new(),
                    artifacts: Vec::new(),
                }),
                Ok(SyncBatch {
                    tickets: Vec::new(),
                    relations: Vec::new(),
                    artifacts: Vec::new(),
                }),
            ])
        };
        let requests = Arc::clone(&source.pipeline_requests);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let SyncOutcome::Pulled { snapshot, .. } = pulled(&handle) else {
            panic!("expected a pull");
        };
        assert_eq!(snapshot.pipelines().len(), 1);
        assert_eq!(
            snapshot.runs().iter().map(|run| run.id).collect::<Vec<_>>(),
            [9, 8],
            "the newest run leads"
        );

        // The run that was going has finished, and an older one has fallen out
        // of the window the query answers with.
        *runs.lock().unwrap() = vec![
            run(10, 1, RunStatus::InProgress, None),
            run(9, 1, RunStatus::Completed, Some(RunResult::Failed)),
        ];
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let SyncOutcome::Pulled {
            snapshot, count, ..
        } = pulled(&handle)
        else {
            panic!("a run that moved is something to write, even with no work items");
        };
        assert_eq!(count, 0, "no work item changed");
        assert_eq!(
            snapshot
                .runs()
                .iter()
                .map(|run| (run.id, run.status, run.result))
                .collect::<Vec<_>>(),
            [
                (10, RunStatus::InProgress, None),
                (9, RunStatus::Completed, Some(RunResult::Failed)),
            ],
            "the moved run is followed and the one past the window is pruned"
        );

        let signature = crate::db::data_signature(&path);
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        assert!(
            matches!(pulled(&handle), SyncOutcome::Unchanged),
            "and an idle project writes nothing"
        );
        assert_eq!(crate::db::data_signature(&path), signature);
        assert_eq!(*requests.lock().unwrap(), 3, "asked once per pull");
    }

    #[test]
    fn a_triggered_run_sends_the_branch_and_a_cancel_sends_the_status() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource {
            started: Arc::new(Mutex::new(Vec::new())),
            ..FakeSource::with(vec![])
        };
        let started = Arc::clone(&source.started);
        let handle = SyncHandle::spawn(path, Box::new(source)).unwrap();

        handle
            .send(SyncRequest::TriggerRun {
                pipeline_id: 1,
                branch: "release".into(),
            })
            .unwrap();
        let SyncEvent::RunStarted(result) = next_started(&handle) else {
            panic!("expected a run");
        };
        assert_eq!(result.expect("the run started").pipeline_id, 1);

        handle
            .send(SyncRequest::RunAction {
                run_id: 14,
                retry: true,
            })
            .unwrap();
        let SyncEvent::RunStarted(result) = next_started(&handle) else {
            panic!("expected a run");
        };
        result.expect("the retry was taken");

        assert_eq!(
            *started.lock().unwrap(),
            vec![
                "trigger 1 refs/heads/release".to_owned(),
                "retry 14".to_owned()
            ],
            "the worker sends what each endpoint asks for"
        );
    }

    /// The next run event, past the display name the first connect reports.
    fn next_started(handle: &SyncHandle) -> SyncEvent {
        loop {
            match next_event(handle) {
                event @ SyncEvent::RunStarted(_) => return event,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a run event, got {other:?}"),
            }
        }
    }

    #[test]
    fn a_policy_build_still_being_decided_is_a_reason_to_read_the_pull_request_again() {
        for status in ["queued", "running", "Queued", "notApplicable", ""] {
            assert!(build_undecided(status), "{status}");
        }
        for status in ["approved", "Approved", "rejected", "broken"] {
            assert!(!build_undecided(status), "{status}");
        }
    }

    fn pull_request(id: i64, commit: &str, status: PrStatus) -> PullRequest {
        PullRequest {
            repo_id: "aaa-111".into(),
            id,
            title: format!("Pull request {id}"),
            description: String::new(),
            status,
            is_draft: false,
            created_by: Identity::new("Jacob Ragsdale".to_owned(), None),
            created_at: Some(crate::timestamp::ts("2026-08-29T09:00:00Z")),
            closed_at: None,
            source_ref: "refs/heads/feature".into(),
            target_ref: "refs/heads/main".into(),
            merge_status: "succeeded".into(),
            last_merge_source_commit: commit.to_owned(),
            auto_complete_set_by: None,
            url: String::new(),
            reviewers: vec![PrReviewer {
                id: "reviewer-1".into(),
                display_name: "Avery".into(),
                unique_name: None,
                vote: 0,
                is_required: true,
            }],
            work_items: Vec::new(),
            build: None,
            threads: Vec::new(),
        }
    }

    #[test]
    fn a_pull_stores_pull_requests_and_reads_the_extras_only_for_the_one_that_moved() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let active = Arc::new(Mutex::new(vec![
            pull_request(7, "commit-a", PrStatus::Active),
            pull_request(8, "commit-b", PrStatus::Active),
        ]));
        let source = FakeSource {
            pull_requests: Arc::clone(&active),
            ..FakeSource::with(vec![
                Ok(SyncBatch {
                    tickets: vec![ticket(1, "Existing")],
                    relations: Vec::new(),
                    artifacts: Vec::new(),
                }),
                Ok(SyncBatch {
                    tickets: Vec::new(),
                    relations: Vec::new(),
                    artifacts: Vec::new(),
                }),
                Ok(SyncBatch {
                    tickets: Vec::new(),
                    relations: Vec::new(),
                    artifacts: Vec::new(),
                }),
            ])
        };
        let extras = Arc::clone(&source.pr_extras);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let SyncOutcome::Pulled { snapshot, .. } = pulled(&handle) else {
            panic!("expected a pull");
        };
        assert_eq!(snapshot.pull_requests().len(), 2);
        assert_eq!(
            snapshot.pull_requests()[0].reviewers[0].display_name,
            "Avery",
            "the reviewers come with the list page"
        );
        assert_eq!(
            snapshot.pull_requests()[0].work_items,
            vec![10_001],
            "and the work items are read per pull request"
        );
        assert_eq!(
            *extras.lock().unwrap(),
            vec![7, 8],
            "both are new, so both are read"
        );

        // One head moves, one closes, and one is left alone.
        extras.lock().unwrap().clear();
        *active.lock().unwrap() = vec![
            pull_request(7, "commit-c", PrStatus::Active),
            pull_request(8, "commit-b", PrStatus::Active),
        ];
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let SyncOutcome::Pulled { snapshot, .. } = pulled(&handle) else {
            panic!("a pull request that moved is something to write");
        };
        assert_eq!(
            *extras.lock().unwrap(),
            vec![7],
            "only the one whose head moved is read again"
        );
        assert_eq!(
            snapshot.pull_requests()[1].work_items,
            vec![10_001],
            "and the one that did not keeps what was read before"
        );

        extras.lock().unwrap().clear();
        *active.lock().unwrap() = vec![pull_request(7, "commit-c", PrStatus::Active)];
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let SyncOutcome::Pulled { snapshot, .. } = pulled(&handle) else {
            panic!("a pull request that closed is something to write");
        };
        assert_eq!(
            snapshot.pull_requests().len(),
            1,
            "one that left the active set and is not on a closed page is dropped"
        );
        assert!(
            extras.lock().unwrap().is_empty(),
            "and nothing was read for it"
        );
    }

    /// The outcome of the next pull, and every warning it sent on the way.
    fn pulled_with_warnings(handle: &SyncHandle) -> (SyncOutcome, Vec<String>) {
        let mut warnings = Vec::new();
        loop {
            match next_event(handle) {
                SyncEvent::Finished { outcome, .. } => return (outcome, warnings),
                SyncEvent::Warning(text) => warnings.push(text),
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a finished pull, got {other:?}"),
            }
        }
    }

    fn stored_pull_requests(path: &std::path::Path) -> Vec<PullRequest> {
        SqliteTicketRepository::open_existing(path)
            .unwrap()
            .load_pull_requests()
            .unwrap()
    }

    /// Enough quiet pulls for a test that pulls `count` times.
    fn quiet_pulls(count: usize) -> Vec<Result<SyncBatch, String>> {
        (0..count).map(|_| Ok(SyncBatch::default())).collect()
    }

    #[test]
    fn a_closed_page_that_will_not_come_leaves_the_stored_pull_requests_alone() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource {
            pull_requests: Arc::new(Mutex::new(vec![pull_request(
                7,
                "commit-a",
                PrStatus::Active,
            )])),
            pr_closed: Arc::new(Mutex::new(vec![pull_request(
                9,
                "commit-z",
                PrStatus::Completed,
            )])),
            ..FakeSource::with(quiet_pulls(2))
        };
        let closed_refusal = Arc::clone(&source.pr_closed_refusal);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let (_, warnings) = pulled_with_warnings(&handle);
        assert!(warnings.is_empty(), "{warnings:?}");
        assert_eq!(
            stored_pull_requests(&path)
                .iter()
                .map(|request| request.id)
                .collect::<Vec<_>>(),
            vec![9, 7]
        );

        *closed_refusal.lock().unwrap() = Some("HTTP 503 for pullrequests".into());
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let (_, warnings) = pulled_with_warnings(&handle);
        assert_eq!(warnings, ["Pull requests: HTTP 503 for pullrequests"]);
        let stored = stored_pull_requests(&path);
        assert_eq!(
            stored.iter().map(|request| request.id).collect::<Vec<_>>(),
            vec![9, 7],
            "a page that would not come drops nothing that was on it"
        );
        assert_eq!(
            stored[1].work_items,
            vec![10_001],
            "and nothing read before is lost"
        );
    }

    #[test]
    fn a_pull_request_read_in_part_keeps_what_it_had_and_is_read_again_next_pull() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let active = Arc::new(Mutex::new(vec![pull_request(
            7,
            "commit-a",
            PrStatus::Active,
        )]));
        let source = FakeSource {
            pull_requests: Arc::clone(&active),
            ..FakeSource::with(quiet_pulls(5))
        };
        let extras = Arc::clone(&source.pr_extras);
        let failing = Arc::clone(&source.pr_failing);
        let work_items = Arc::clone(&source.pr_work_items);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        pulled_with_warnings(&handle);
        assert_eq!(stored_pull_requests(&path)[0].work_items, vec![10_001]);

        // The head moves and the work items will not come.
        extras.lock().unwrap().clear();
        failing.lock().unwrap().push(7);
        *active.lock().unwrap() = vec![pull_request(7, "commit-b", PrStatus::Active)];
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let (_, warnings) = pulled_with_warnings(&handle);
        assert_eq!(*extras.lock().unwrap(), vec![7]);
        assert_eq!(
            warnings,
            [
                "Pull requests: 1 pull request not read in full, read again next pull: \
              HTTP 500 for pullRequests/7/workitems"
            ]
        );
        let stored = stored_pull_requests(&path);
        assert_eq!(stored[0].last_merge_source_commit, "commit-b");
        assert_eq!(
            stored[0].work_items,
            vec![10_001],
            "what was read before stands in for what would not come"
        );

        // Nothing moves, but the read that failed is made again — and the
        // one after it is not.
        extras.lock().unwrap().clear();
        failing.lock().unwrap().clear();
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let (_, warnings) = pulled_with_warnings(&handle);
        assert!(warnings.is_empty(), "{warnings:?}");
        assert_eq!(
            *extras.lock().unwrap(),
            vec![7],
            "the pull request read in part is read again although its head stayed put"
        );
        extras.lock().unwrap().clear();
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        pulled_with_warnings(&handle);
        assert!(
            extras.lock().unwrap().is_empty(),
            "once read in full it is left alone"
        );

        // A read that answers with nothing is an answer: the old work items go.
        *work_items.lock().unwrap() = Some(Vec::new());
        *active.lock().unwrap() = vec![pull_request(7, "commit-c", PrStatus::Active)];
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        pulled_with_warnings(&handle);
        assert!(
            stored_pull_requests(&path)[0].work_items.is_empty(),
            "an empty answer clears what was read before"
        );
    }

    #[test]
    fn pull_requests_past_the_budget_are_read_by_the_pulls_that_follow() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let listed: Vec<PullRequest> = (101..=101 + PR_REFRESH_BUDGET as i64)
            .map(|id| pull_request(id, "commit-a", PrStatus::Active))
            .collect();
        let source = FakeSource {
            pull_requests: Arc::new(Mutex::new(listed)),
            ..FakeSource::with(quiet_pulls(3))
        };
        let extras = Arc::clone(&source.pr_extras);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        pulled_with_warnings(&handle);
        assert_eq!(extras.lock().unwrap().len(), PR_REFRESH_BUDGET);
        let left = 101 + PR_REFRESH_BUDGET as i64;
        assert!(
            stored_pull_requests(&path)
                .iter()
                .find(|request| request.id == left)
                .unwrap()
                .work_items
                .is_empty(),
            "the one past the budget waits"
        );

        extras.lock().unwrap().clear();
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        pulled_with_warnings(&handle);
        assert_eq!(
            *extras.lock().unwrap(),
            vec![left],
            "and is read on the next pull although nothing about it moved"
        );

        extras.lock().unwrap().clear();
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        pulled_with_warnings(&handle);
        assert!(
            extras.lock().unwrap().is_empty(),
            "with everything read, nothing is read again"
        );
        assert_eq!(
            SqliteTicketRepository::open_existing(&path)
                .unwrap()
                .meta(db::PR_REFRESH_PENDING_KEY)
                .unwrap()
                .as_deref(),
            Some("[]"),
            "and nothing is noted for the pull after"
        );
    }

    #[test]
    fn a_throttled_pull_request_read_leaves_the_rest_as_they_were_until_the_next_pull() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let active = Arc::new(Mutex::new(vec![
            pull_request(7, "commit-a", PrStatus::Active),
            pull_request(8, "commit-a", PrStatus::Active),
        ]));
        let source = FakeSource {
            pull_requests: Arc::clone(&active),
            ..FakeSource::with(quiet_pulls(2))
        };
        let extras = Arc::clone(&source.pr_extras);
        let throttles = Arc::clone(&source.pr_throttles);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        pulled_with_warnings(&handle);
        let mut repository = SqliteTicketRepository::open_existing(&path).unwrap();
        let mut stored = repository.load_pull_requests().unwrap();
        let thread = PrThread {
            id: 1,
            author: "Avery".into(),
            text: "Looks good".into(),
            published_at: None,
            status: "active".into(),
        };
        stored
            .iter_mut()
            .find(|request| request.id == 8)
            .unwrap()
            .threads = vec![thread.clone()];
        repository.replace_pull_requests(&stored).unwrap();

        // Both heads move, and the first read is turned away for a minute.
        extras.lock().unwrap().clear();
        *throttles.lock().unwrap() = vec![Duration::from_secs(60)];
        *active.lock().unwrap() = vec![
            pull_request(7, "commit-b", PrStatus::Active),
            pull_request(8, "commit-b", PrStatus::Active),
        ];
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let pause = loop {
            match next_event(&handle) {
                SyncEvent::Finished { pause, .. } => break pause,
                SyncEvent::Warning(_) | SyncEvent::DisplayName(_) => {}
                other => panic!("expected a finished pull, got {other:?}"),
            }
        };
        assert_eq!(
            *extras.lock().unwrap(),
            vec![7],
            "nothing is asked after the throttle"
        );
        assert_eq!(pause, Some(Duration::from_secs(60)));
        let stored = stored_pull_requests(&path);
        let eight = stored.iter().find(|request| request.id == 8).unwrap();
        assert_eq!(eight.last_merge_source_commit, "commit-b");
        assert_eq!(eight.work_items, vec![10_001]);
        assert_eq!(eight.threads, vec![thread]);
        assert_eq!(
            repository
                .meta(db::PR_REFRESH_PENDING_KEY)
                .unwrap()
                .as_deref(),
            Some("[7,8]"),
            "both are read again next pull"
        );
    }

    #[test]
    fn a_comment_azure_devops_took_is_answered_as_taken_when_sqlite_will_not_store_it() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        // The table the comment lands in is gone, so the local write fails
        // after the post has been made.
        rusqlite::Connection::open(&path)
            .unwrap()
            .execute_batch("DROP TABLE work_item_comments")
            .unwrap();
        let comment = posted_comment(11, "2026-03-04T09:15:00Z", "Merged into main");
        let source = FakeSource {
            comment: Some(comment.clone()),
            ..FakeSource::with(Vec::new())
        };
        let posted = Arc::clone(&source.posted);
        let handle = SyncHandle::spawn(path, Box::new(source)).unwrap();

        handle
            .send(SyncRequest::Comment {
                key: comment.ticket.clone(),
                text: "Merged into main".into(),
            })
            .unwrap();

        assert_eq!(
            commented(&handle).unwrap(),
            comment,
            "the answer carries what Azure DevOps kept"
        );
        let SyncEvent::CacheMissed(message) = next_event(&handle) else {
            panic!("the miss is said after the answer");
        };
        assert!(
            message.starts_with(
                "Comment saved in Azure DevOps, but the local cache could not be updated: "
            ),
            "{message}"
        );
        assert!(message.contains("work_item_comments"), "{message}");
        assert_eq!(
            posted.lock().unwrap().len(),
            1,
            "a write that landed is not made again"
        );
    }

    #[test]
    fn a_vote_goes_out_under_the_signed_in_users_own_id_read_once() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource {
            my_id: Some("me-guid".into()),
            votes: Arc::new(Mutex::new(Vec::new())),
            ..FakeSource::with(vec![])
        };
        let votes = Arc::clone(&source.votes);
        let id_reads = Arc::clone(&source.my_id_reads);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        for vote in [10_i8, -10] {
            handle
                .send(SyncRequest::VotePullRequest {
                    repo_id: "aaa-111".into(),
                    id: 11,
                    vote,
                })
                .unwrap();
            let SyncEvent::Voted(result) = next_voted(&handle) else {
                panic!("expected a vote");
            };
            assert_eq!(result.expect("the vote was taken"), (11, vote));
        }

        assert_eq!(
            *votes.lock().unwrap(),
            vec![
                "aaa-111/11 me-guid 10".to_owned(),
                "aaa-111/11 me-guid -10".to_owned()
            ]
        );
        assert_eq!(
            *id_reads.lock().unwrap(),
            1,
            "who is signed in is read once and kept in sync_meta"
        );
        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        assert_eq!(
            stored.meta(db::ME_ID_KEY).unwrap().as_deref(),
            Some("me-guid")
        );
    }

    fn next_voted(handle: &SyncHandle) -> SyncEvent {
        loop {
            match next_event(handle) {
                event @ SyncEvent::Voted(_) => return event,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a vote event, got {other:?}"),
            }
        }
    }

    #[test]
    fn completing_abandoning_and_auto_completing_send_the_documents_the_api_takes() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource {
            my_id: Some("me-guid".into()),
            pr_patches: Arc::new(Mutex::new(Vec::new())),
            ..FakeSource::with(vec![])
        };
        let patches = Arc::clone(&source.pr_patches);
        let handle = SyncHandle::spawn(path, Box::new(source)).unwrap();

        for action in [
            PrAction::Complete(CompletionOptions {
                strategy: crate::model::MergeStrategy::Merge,
                delete_source: false,
                transition_work_items: true,
                last_merge_source_commit: "commit-a".into(),
            }),
            PrAction::Abandon,
            PrAction::AutoComplete(true),
            PrAction::AutoComplete(false),
            PrAction::AutoCompleteWith(CompletionOptions {
                strategy: crate::model::MergeStrategy::Rebase,
                delete_source: false,
                transition_work_items: false,
                last_merge_source_commit: String::new(),
            }),
        ] {
            handle
                .send(SyncRequest::PullRequestAction {
                    repo_id: "aaa-111".into(),
                    id: 11,
                    action,
                })
                .unwrap();
            let SyncEvent::PullRequestUpdated(result) = next_pr_event(&handle) else {
                panic!("expected a pull request");
            };
            result.expect("the write was taken");
        }

        let sent = patches.lock().unwrap().clone();
        assert!(
            sent[0].contains("\"status\":\"completed\"")
                && sent[0].contains("noFastForward")
                && sent[0].contains("\"deleteSourceBranch\":false"),
            "{}",
            sent[0]
        );
        assert!(sent[1].contains("\"status\":\"abandoned\""), "{}", sent[1]);
        assert!(sent[2].contains("me-guid"), "{}", sent[2]);
        assert!(
            sent[3].contains("\"autoCompleteSetBy\":null"),
            "turning it off sends a null: {}",
            sent[3]
        );
        assert!(
            sent[4].contains("me-guid")
                && sent[4].contains("\"mergeStrategy\":\"rebase\"")
                && sent[4].contains("\"deleteSourceBranch\":false")
                && sent[4].contains("\"transitionWorkItems\":false")
                && !sent[4].contains("lastMergeSourceCommit"),
            "auto-complete lands the way the form said: {}",
            sent[4]
        );
    }

    #[test]
    fn a_comment_goes_out_as_a_thread_of_its_own() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource {
            pr_comments: Arc::new(Mutex::new(Vec::new())),
            ..FakeSource::with(vec![])
        };
        let comments = Arc::clone(&source.pr_comments);
        let handle = SyncHandle::spawn(path, Box::new(source)).unwrap();

        handle
            .send(SyncRequest::CommentOnPullRequest {
                repo_id: "aaa-111".into(),
                id: 11,
                text: "LGTM once CI is green".into(),
            })
            .unwrap();
        let SyncEvent::PullRequestCommented(result) = next_pr_event(&handle) else {
            panic!("expected a comment");
        };
        let (id, thread) = result.expect("the comment was taken");
        assert_eq!(id, 11);
        assert_eq!(thread.text, "LGTM once CI is green");
        assert_eq!(*comments.lock().unwrap(), vec!["11 LGTM once CI is green"]);
    }

    #[test]
    fn a_link_names_the_project_the_repository_and_both_ids() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        SqliteTicketRepository::open(&path)
            .unwrap()
            .set_meta(db::PROJECT_ID_KEY, "project-guid")
            .unwrap();
        let source = FakeSource {
            pr_links: Arc::new(Mutex::new(Vec::new())),
            ..FakeSource::with(vec![])
        };
        let links = Arc::clone(&source.pr_links);
        let handle = SyncHandle::spawn(path, Box::new(source)).unwrap();

        handle
            .send(SyncRequest::LinkWorkItem {
                repo_id: "aaa-111".into(),
                id: 11,
                work_item: 613,
            })
            .unwrap();
        let SyncEvent::WorkItemLinked(result) = next_pr_event(&handle) else {
            panic!("expected a link");
        };
        assert_eq!(result.expect("the link was taken"), (11, 613));
        assert_eq!(
            *links.lock().unwrap(),
            vec!["project-guid aaa-111 11 613"],
            "the project GUID the last pull recorded is what the artifact URL carries"
        );
    }

    #[test]
    fn a_branch_link_makes_the_branch_first_only_when_asked_to() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        SqliteTicketRepository::open(&path)
            .unwrap()
            .set_meta(db::PROJECT_ID_KEY, "project-guid")
            .unwrap();
        let source = FakeSource {
            pr_links: Arc::new(Mutex::new(Vec::new())),
            ..FakeSource::with(vec![])
        };
        let links = Arc::clone(&source.pr_links);
        let handle = SyncHandle::spawn(path, Box::new(source)).unwrap();

        handle
            .send(SyncRequest::LinkBranch {
                repo_id: "aaa-111".into(),
                branch: "main".into(),
                work_item: 613,
                create_from: None,
            })
            .unwrap();
        let SyncEvent::BranchLinked(result) = next_pr_event(&handle) else {
            panic!("expected a branch link");
        };
        assert_eq!(
            result.expect("the link was taken"),
            (613, "aaa-111".to_owned(), "main".to_owned())
        );
        handle
            .send(SyncRequest::LinkBranch {
                repo_id: "aaa-111".into(),
                branch: "613-fix".into(),
                work_item: 613,
                create_from: Some("refs/heads/main".into()),
            })
            .unwrap();
        let SyncEvent::BranchLinked(result) = next_pr_event(&handle) else {
            panic!("expected a branch link");
        };
        result.expect("the branch was made and the link taken");
        assert_eq!(
            *links.lock().unwrap(),
            vec![
                "branch project-guid aaa-111 main 613",
                "create aaa-111 613-fix from refs/heads/main",
                "branch project-guid aaa-111 613-fix 613",
            ],
            "an existing branch is only linked; a new one is made, then linked"
        );
    }

    #[test]
    fn a_link_asked_for_before_the_project_id_is_known_comes_back_as_a_refusal() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let handle = SyncHandle::spawn(path, Box::new(FakeSource::with(vec![]))).unwrap();

        handle
            .send(SyncRequest::LinkWorkItem {
                repo_id: "aaa-111".into(),
                id: 11,
                work_item: 613,
            })
            .unwrap();
        let SyncEvent::WorkItemLinked(result) = next_pr_event(&handle) else {
            panic!("expected a link");
        };
        let refusal = result.expect_err("there is no project id to build the URL from");
        assert!(refusal.contains("sync first"), "{refusal}");
    }

    fn next_pr_event(handle: &SyncHandle) -> SyncEvent {
        loop {
            match next_event(handle) {
                event @ (SyncEvent::PullRequestUpdated(_)
                | SyncEvent::PullRequestCommented(_)
                | SyncEvent::WorkItemLinked(_)
                | SyncEvent::BranchLinked(_)) => {
                    return event;
                }
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a pull request event, got {other:?}"),
            }
        }
    }

    #[test]
    fn a_failed_pull_reports_the_error_and_leaves_the_rows_alone() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(FakeSource::with(vec![Err("network unreachable".into())])),
        )
        .unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let SyncOutcome::Failed(error) = pulled(&handle) else {
            panic!("expected a failed pull");
        };
        assert!(error.contains("network unreachable"), "{error}");

        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        assert_eq!(stored.load_all().unwrap()[0].title, "Existing");
    }

    #[test]
    fn an_incremental_pull_writes_only_what_changed_and_advances_the_watermark() {
        let directory = tempdir().unwrap();
        let path = watermarked_database(
            &directory,
            &[ticket(1, "One"), ticket(2, "Two"), ticket(3, "Three")],
            &TicketGraph::default(),
            "2026-02-01T00:00:00Z",
        );
        let mut changed = ticket(2, "Changed in Azure DevOps");
        changed.state = "Done".into();
        changed.changed_at = ts("2026-03-05T10:00:00Z");
        let source = FakeSource::with(vec![Ok(SyncBatch {
            relations: vec![RelationRecord {
                from: changed.key.clone(),
                to: ticket(1, "One").key,
                kind: RelationKind::Parent,
            }],
            tickets: vec![changed.clone()],
            artifacts: Vec::new(),
        })])
        .listing(vec![1, 2, 3]);
        let watermarks = Arc::clone(&source.watermarks);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        let SyncOutcome::Pulled { mode, count, .. } = pulled(&handle) else {
            panic!("expected a successful pull");
        };
        assert_eq!(mode, SyncMode::Incremental);
        assert_eq!(count, 1, "one work item moved, so one was transferred");
        assert_eq!(
            *watermarks.lock().unwrap(),
            [ts("2026-02-01T00:00:00Z")],
            "the pull asked from where the last one stopped"
        );

        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        let mut rows = stored.load_all().unwrap();
        rows.sort_by_key(|ticket| ticket.key.id);
        // The pull read the changed work item's details as well, so its row
        // says which revision they belong to.
        let mut expected = changed.clone();
        expected.details_rev = changed.revision;
        assert_eq!(
            rows,
            vec![ticket(1, "One"), expected, ticket(3, "Three")],
            "the rows nobody touched are left exactly as they were"
        );
        assert_eq!(stored.load_graph().unwrap().relations.len(), 1);
        assert_eq!(
            stored_watermark(&path),
            Some(changed.changed_at.to_rfc3339()),
            "the watermark is the batch's own greatest ChangedDate, never the clock"
        );
    }

    #[test]
    fn an_incremental_pull_reads_the_details_of_what_moved_and_of_nothing_else() {
        let directory = tempdir().unwrap();
        let path = watermarked_database(
            &directory,
            &[ticket(1, "One"), ticket(2, "Two")],
            &TicketGraph::default(),
            "2026-02-01T00:00:00Z",
        );
        let mut changed = ticket(2, "Changed in Azure DevOps");
        changed.revision = 4;
        changed.changed_at = ts("2026-03-05T10:00:00Z");
        let details = details_of(&changed.key);
        let source = FakeSource::with(vec![Ok(SyncBatch {
            tickets: vec![changed.clone()],
            relations: Vec::new(),
            artifacts: Vec::new(),
        })])
        .listing(vec![1, 2])
        .with_details(2, details.clone());
        let read = Arc::clone(&source.detailed);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        assert!(matches!(pulled(&handle), SyncOutcome::Pulled { .. }));

        assert_eq!(
            *read.lock().unwrap(),
            [2],
            "the work item that moved is read; the one that did not is not"
        );
        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        let graph = stored.load_graph().unwrap();
        assert_eq!(graph.comments, details.comments);
        assert_eq!(graph.history, details.history);
        let mut rows = stored.load_all().unwrap();
        rows.sort_by_key(|ticket| ticket.key.id);
        assert_eq!(
            rows.iter()
                .map(|ticket| ticket.details_rev)
                .collect::<Vec<_>>(),
            [0, 4],
            "the row that moved records the revision its details came from"
        );
    }

    #[test]
    fn an_incremental_pull_reads_details_eagerly_only_for_a_handful_of_changes() {
        let directory = tempdir().unwrap();
        let resting: Vec<Ticket> = (1..=11).map(|id| ticket(id, "Resting")).collect();
        let path = watermarked_database(
            &directory,
            &resting,
            &TicketGraph::default(),
            "2026-02-01T00:00:00Z",
        );
        let moved = |ids: std::ops::RangeInclusive<i64>| SyncBatch {
            tickets: ids
                .map(|id| Ticket {
                    revision: 4,
                    changed_at: ts("2026-03-05T10:00:00Z"),
                    ..ticket(id, "Moved")
                })
                .collect(),
            ..SyncBatch::default()
        };
        let source = FakeSource::with(vec![Ok(moved(1..=11)), Ok(moved(1..=10))])
            .listing((1..=11).collect());
        let read = Arc::clone(&source.detailed);
        let handle = SyncHandle::spawn(path, Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        assert!(matches!(
            pulled(&handle),
            SyncOutcome::Pulled { count: 11, .. }
        ));
        assert!(
            read.lock().unwrap().is_empty(),
            "eleven changes are left to the settle fetch"
        );

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        assert!(matches!(
            pulled(&handle),
            SyncOutcome::Pulled { count: 10, .. }
        ));
        assert_eq!(
            read.lock().unwrap().len(),
            10,
            "ten come down with the pull"
        );
    }

    /// The stored ids, sorted, for the reconcile tests to read what a tick
    /// deleted.
    fn stored_ids_sorted(path: &PathBuf) -> Vec<i64> {
        let stored = SqliteTicketRepository::open_existing(path).unwrap();
        let mut ids: Vec<i64> = stored.stored_ids().unwrap().into_iter().collect();
        ids.sort_unstable();
        ids
    }

    /// Two resting rows and a source that lists both and changes nothing; the
    /// tests reach its id list and request count through the shared handles.
    fn reconcile_fixture(directory: &TempDir) -> (PathBuf, FakeSource) {
        let path = watermarked_database(
            directory,
            &[ticket(1, "One"), ticket(2, "Two")],
            &TicketGraph::default(),
            "2026-02-01T00:00:00Z",
        );
        let source = FakeSource::with(vec![
            Ok(SyncBatch::default()),
            Ok(SyncBatch::default()),
            Ok(SyncBatch::default()),
        ])
        .listing(vec![1, 2]);
        (path, source)
    }

    #[test]
    fn a_timer_tick_within_the_reconcile_window_lists_no_ids_and_deletes_nothing() {
        let directory = tempdir().unwrap();
        let (path, source) = reconcile_fixture(&directory);
        let live_ids = Arc::clone(&source.live_ids);
        let requests = Arc::clone(&source.requests);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        // The first tick of a run reconciles: the changed-since query and the
        // id list.
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        assert!(matches!(pulled(&handle), SyncOutcome::Unchanged));
        assert_eq!(*requests.lock().unwrap(), 2);

        // Work item 2 goes to the recycle bin. The tick a minute later does
        // not ask, so it stays.
        *live_ids.lock().unwrap() = Some(vec![1]);
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        assert!(matches!(pulled(&handle), SyncOutcome::Unchanged));
        assert_eq!(
            *requests.lock().unwrap(),
            3,
            "the changed-since query alone"
        );
        assert_eq!(stored_ids_sorted(&path), vec![1, 2]);

        // `r` always asks.
        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        assert!(matches!(
            pulled(&handle),
            SyncOutcome::Pulled { count: 1, .. }
        ));
        assert_eq!(*requests.lock().unwrap(), 5);
        assert_eq!(stored_ids_sorted(&path), vec![1]);
    }

    #[test]
    fn a_timer_tick_after_the_reconcile_window_lists_the_ids_and_deletes_what_is_gone() {
        let directory = tempdir().unwrap();
        let (path, source) = reconcile_fixture(&directory);
        let live_ids = Arc::clone(&source.live_ids);
        let requests = Arc::clone(&source.requests);
        let handle =
            SyncHandle::spawn_reconciling_every(path.clone(), Box::new(source), Duration::ZERO)
                .unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        assert!(matches!(pulled(&handle), SyncOutcome::Unchanged));
        assert_eq!(*requests.lock().unwrap(), 2);

        *live_ids.lock().unwrap() = Some(vec![1]);
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        assert!(matches!(
            pulled(&handle),
            SyncOutcome::Pulled { count: 1, .. }
        ));
        assert_eq!(
            *requests.lock().unwrap(),
            4,
            "the window passed, so it asked"
        );
        assert_eq!(stored_ids_sorted(&path), vec![1]);
    }

    #[test]
    fn a_details_request_reads_one_work_item_and_stores_it_against_that_revision() {
        let directory = tempdir().unwrap();
        let mut resting = ticket(1, "Resting");
        resting.revision = 6;
        let path = seeded_database_of(&directory, &[resting.clone(), ticket(2, "Elsewhere")]);
        let details = details_of(&resting.key);
        let source = FakeSource::with(Vec::new()).with_details(1, details.clone());
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle
            .send(SyncRequest::Details(resting.key.clone()))
            .unwrap();
        let DetailsOutcome::Fetched(update) = detailed(&handle) else {
            panic!("expected the details to be read");
        };
        assert_eq!(update.key, resting.key);
        assert_eq!(
            update.revision, 6,
            "the details belong to the revision the database held when they were read"
        );
        assert_eq!(update.details, details);

        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        assert_eq!(stored.load_graph().unwrap().comments, details.comments);
        let mut rows = stored.load_all().unwrap();
        rows.sort_by_key(|ticket| ticket.key.id);
        assert_eq!(
            rows.iter()
                .map(|ticket| ticket.details_rev)
                .collect::<Vec<_>>(),
            [6, 0],
            "one row moved; the work item nobody looked at is untouched"
        );

        // A work item the database no longer holds fails by name, so the main
        // thread can stop asking about that one rather than about all of them.
        let gone = TicketKey {
            organization: "demo".into(),
            id: 404,
        };
        handle.send(SyncRequest::Details(gone.clone())).unwrap();
        let DetailsOutcome::Failed { key, message } = detailed(&handle) else {
            panic!("expected the fetch to fail");
        };
        assert_eq!(key, gone);
        assert!(message.contains("404"), "{message}");
    }

    #[test]
    fn an_idle_pull_asks_twice_writes_nothing_and_reports_that_nothing_changed() {
        let directory = tempdir().unwrap();
        let path = watermarked_database(
            &directory,
            &[ticket(1, "One"), ticket(2, "Two")],
            &TicketGraph::default(),
            "2026-02-01T00:00:00Z",
        );
        // The states the picker offers are already stored, so a pull has no
        // reason to ask Azure DevOps for them a second time. This handle stays
        // open for the length of the test the way the TUI's own does, so the
        // write-ahead log is not created and torn down under the measurement.
        let mut reader = SqliteTicketRepository::open_existing(&path).unwrap();
        reader
            .replace_type_states(
                "Task",
                &[StateOption::new("Active", StateCategory::InProgress)],
            )
            .unwrap();
        let source = FakeSource::with(vec![Ok(SyncBatch::default())]).listing(vec![1, 2]);
        let requests = Arc::clone(&source.requests);
        let asked = Arc::clone(&source.asked_types);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();
        let before = crate::db::data_signature(&path);

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        assert!(
            matches!(pulled(&handle), SyncOutcome::Unchanged),
            "an unchanged project reports itself rather than a pull of nothing"
        );

        assert_eq!(
            crate::db::data_signature(&path),
            before,
            "nothing was written, so nobody watching the file reloads"
        );
        assert_eq!(
            *requests.lock().unwrap(),
            2,
            "one changed-since query and one id query, and no work items read"
        );
        assert!(
            asked.lock().unwrap().is_empty(),
            "the states already in the database are not fetched again"
        );
        assert_eq!(
            reader.load_all().unwrap().len(),
            2,
            "the rows the pull found nothing to say about are still there"
        );
    }

    #[test]
    fn a_work_item_the_project_stopped_listing_is_deleted_with_everything_on_it() {
        let directory = tempdir().unwrap();
        let doomed = ticket(2, "Two").key;
        let graph = TicketGraph {
            artifacts: Vec::new(),
            // One link leading out of the vanished work item and one leading
            // into it: both go.
            relations: vec![
                RelationRecord {
                    from: doomed.clone(),
                    to: ticket(1, "One").key,
                    kind: RelationKind::Parent,
                },
                RelationRecord {
                    from: ticket(1, "One").key,
                    to: doomed.clone(),
                    kind: RelationKind::Related,
                },
            ],
            comments: vec![CommentRecord {
                ticket: doomed.clone(),
                comment_id: 5,
                created_at: ts("2026-02-02T00:00:00Z"),
                author: Some("Avery Chen".into()),
                text: "Looks good".into(),
                html: String::new(),
            }],
            history: vec![HistoryRecord {
                ticket: doomed,
                revision: 1,
                changed_at: ts("2026-02-02T00:00:00Z"),
                changed_by: None,
                field_name: "State".into(),
                old_value: None,
                new_value: Some("Active".into()),
            }],
            ..Default::default()
        };
        let path = watermarked_database(
            &directory,
            &[ticket(1, "One"), ticket(2, "Two")],
            &graph,
            "2026-02-01T00:00:00Z",
        );
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(FakeSource::with(vec![Ok(SyncBatch::default())]).listing(vec![1])),
        )
        .unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        let SyncOutcome::Pulled {
            snapshot,
            mode,
            count,
        } = pulled(&handle)
        else {
            panic!("expected a successful pull");
        };
        assert_eq!(mode, SyncMode::Incremental);
        assert_eq!(count, 1, "a work item that vanished is a change");
        assert_eq!(snapshot.ticket_count(), 1);

        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        assert_eq!(
            stored
                .load_all()
                .unwrap()
                .iter()
                .map(|ticket| ticket.key.id)
                .collect::<Vec<_>>(),
            [1],
            "the recycled work item is gone from the table"
        );
        assert_eq!(
            stored.load_graph().unwrap(),
            TicketGraph::default(),
            "its links, comments, and history went with it"
        );
        assert_eq!(
            stored_watermark(&path).as_deref(),
            Some("2026-02-01T00:00:00Z"),
            "a deletion moves no watermark: no changed date came back"
        );
    }

    #[test]
    fn a_database_with_no_watermark_is_pulled_whole_and_left_with_one() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let mut newest = ticket(7, "Pulled");
        newest.changed_at = ts("2026-04-01T12:00:00Z");
        let source = FakeSource::with(vec![Ok(SyncBatch {
            tickets: vec![ticket(8, "Older"), newest.clone()],
            relations: Vec::new(),
            artifacts: Vec::new(),
        })]);
        let watermarks = Arc::clone(&source.watermarks);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        let SyncOutcome::Pulled { mode, count, .. } = pulled(&handle) else {
            panic!("expected a successful pull");
        };
        assert_eq!(
            mode,
            SyncMode::Full,
            "with nowhere to start from, everything comes down"
        );
        assert_eq!(count, 2);
        assert!(
            watermarks.lock().unwrap().is_empty(),
            "no changed-since query goes out without a watermark"
        );
        assert_eq!(
            stored_watermark(&path),
            Some(newest.changed_at.to_rfc3339()),
            "the full pull leaves the watermark the next pull starts from"
        );
    }

    #[test]
    fn an_edit_writes_one_row_and_hands_back_the_copy_azure_devops_stored() {
        let directory = tempdir().unwrap();
        let path = seeded_database_of(&directory, &[ticket(1, "Existing"), ticket(2, "Untouched")]);
        let mut stored = ticket(1, "Existing");
        stored.state = "Done".into();
        stored.revision = 7;
        let relation = RelationRecord {
            from: stored.key.clone(),
            to: ticket(2, "Untouched").key,
            kind: RelationKind::Parent,
        };
        let source = FakeSource::storing(stored.clone(), vec![relation.clone()]);
        let patches = Arc::clone(&source.patches);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle
            .send(SyncRequest::Edit(edit_request(1, "Done", 1)))
            .unwrap();
        let applied = edited(&handle).expect("the write was accepted");

        assert_eq!(applied.ticket, stored);
        assert_eq!(applied.relations, vec![relation.clone()]);
        assert_eq!(applied.edit.summary(), "State → Done");
        assert_eq!(
            *patches.lock().unwrap(),
            vec![(
                1,
                vec![
                    json!({"op": "test", "path": "/rev", "value": 1}),
                    json!({"op": "add", "path": "/fields/System.State", "value": "Done"}),
                ]
            )],
            "the revision test leads the document"
        );

        let database = SqliteTicketRepository::open_existing(&path).unwrap();
        let mut rows = database.load_all().unwrap();
        rows.sort_by_key(|ticket| ticket.key.id);
        assert_eq!(
            rows,
            vec![stored, ticket(2, "Untouched")],
            "an edit writes its own row and leaves the others alone"
        );
        assert_eq!(database.load_graph().unwrap().relations, vec![relation]);
    }

    #[test]
    fn a_refused_edit_reports_a_conflict_only_when_the_work_item_moved_on() {
        let directory = tempdir().unwrap();
        let conflict = |status, message: &str| {
            let path = seeded_database(&directory);
            let handle = SyncHandle::spawn(
                path.clone(),
                Box::new(FakeSource::refusing(status, message)),
            )
            .unwrap();
            handle
                .send(SyncRequest::Edit(edit_request(1, "Done", 1)))
                .unwrap();
            let rejection = edited(&handle).expect_err("the write was refused");
            assert_eq!(rejection.key.id, 1);
            assert_eq!(rejection.label, "State");
            assert!(rejection.message.contains(message), "{}", rejection.message);
            assert_eq!(
                SqliteTicketRepository::open_existing(&path)
                    .unwrap()
                    .load_all()
                    .unwrap()[0]
                    .state,
                "Active",
                "a refused write never reaches the database"
            );
            rejection.conflict
        };

        assert!(conflict(409, "the work item has been changed"));
        assert!(conflict(
            400,
            r#"The "test" operation for path "/rev" failed"#
        ));
        assert!(!conflict(403, "field is read only"));
    }

    #[test]
    fn the_team_members_a_source_lists_are_stored_and_handed_to_the_picker() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let team = vec![
            Identity::new("Avery Chen", Some("avery@example.com".into())),
            Identity::new("Dana Okafor", None),
        ];
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(FakeSource::with(vec![]).with_team(team.clone())),
        )
        .unwrap();

        handle.send(SyncRequest::Identities).unwrap();
        let found = loop {
            match next_event(&handle) {
                SyncEvent::Identities(identities) => break identities,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected the team members, got {other:?}"),
            }
        };
        assert_eq!(found, team, "the worker hands back what it stored");
        assert_eq!(
            SqliteTicketRepository::open_existing(&path)
                .unwrap()
                .load_identities()
                .unwrap(),
            team,
            "the next session's picker is complete without asking again"
        );
    }

    #[test]
    fn a_source_that_cannot_list_teams_says_nothing_and_stores_nothing() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let handle = SyncHandle::spawn(path.clone(), Box::new(FakeSource::with(vec![]))).unwrap();

        handle.send(SyncRequest::Identities).unwrap();
        let found = loop {
            match next_event(&handle) {
                SyncEvent::Identities(identities) => break identities,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected the team members, got {other:?}"),
            }
        };
        assert!(found.is_empty(), "a failure is answered with nobody");
        assert!(
            SqliteTicketRepository::open_existing(&path)
                .unwrap()
                .load_identities()
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn the_parents_a_scope_leaves_out_come_down_with_it_and_stay_while_something_hangs_off_them() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let scoped = SyncBatch {
            tickets: vec![ticket(5, "Wire the ledger")],
            relations: vec![parent_link(5, 9)],
            ..SyncBatch::default()
        };
        let source = FakeSource::with(vec![
            Ok(scoped),
            Ok(SyncBatch::default()),
            Ok(SyncBatch::default()),
        ])
        .with_parents(vec![
            (
                ticket(9, "The ledger"),
                vec![parent_link(9, 12)],
                Vec::new(),
            ),
            (ticket(12, "Finance"), Vec::new(), Vec::new()),
        ]);
        let fetched = source.fetched_by_ids.clone();
        let live = source.live_ids.clone();
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();
        let stored_ids = |path: &PathBuf| {
            let stored = SqliteTicketRepository::open_existing(path).unwrap();
            let mut ids: Vec<i64> = stored.stored_ids().unwrap().into_iter().collect();
            ids.sort_unstable();
            ids
        };

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        assert!(matches!(
            pulled(&handle),
            SyncOutcome::Pulled { count: 3, .. }
        ));
        assert_eq!(
            *fetched.lock().unwrap(),
            vec![vec![9], vec![12]],
            "each round asks for the parents the one before named"
        );
        assert_eq!(stored_ids(&path), vec![5, 9, 12]);

        // A pull whose id list is the scope's own leaves the parents alone.
        // `r`, so the pass that reads the list runs at once rather than in
        // ten minutes.
        *live.lock().unwrap() = Some(vec![5]);
        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        assert!(matches!(pulled(&handle), SyncOutcome::Unchanged));
        assert_eq!(stored_ids(&path), vec![5, 9, 12]);

        // Once nothing in the scope hangs off them, they go with it.
        *live.lock().unwrap() = Some(Vec::new());
        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        assert!(matches!(
            pulled(&handle),
            SyncOutcome::Pulled { count: 3, .. }
        ));
        assert!(stored_ids(&path).is_empty());
    }

    #[test]
    fn a_team_narrows_the_recorded_scope_and_names_the_sprint_current_means() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let derived =
            "[System.AreaPath] UNDER 'atlas\\Payments' AND ([System.ChangedDate] > @today-180)";
        let source = FakeSource::with(vec![
            Ok(SyncBatch {
                tickets: vec![ticket(1, "One")],
                ..SyncBatch::default()
            }),
            Ok(SyncBatch::default()),
        ])
        .scoped(Some("[System.ChangedDate] > @today-180"))
        .deriving(derived)
        .in_sprint("atlas\\Sprint 2")
        .in_sprint("atlas\\Platform Sprint 7");
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        let SyncOutcome::Pulled { snapshot, .. } = pulled(&handle) else {
            panic!("expected a pull");
        };
        assert_eq!(
            snapshot.team_iterations,
            vec!["atlas\\Sprint 2", "atlas\\Platform Sprint 7"],
            "the snapshot carries every team's sprint to the screen"
        );
        assert_eq!(
            stored_meta(&path, db::SYNC_SCOPE_KEY).as_deref(),
            Some(derived),
            "the condition recorded is the one the pull ran with, team and all"
        );
        assert_eq!(
            stored_meta(&path, db::TEAM_ITERATION_KEY).as_deref(),
            Some("atlas\\Sprint 2\natlas\\Platform Sprint 7"),
            "one sprint a line, so one team reads as it always has"
        );

        // The same team and the same sprint: nothing moved, and the pull is
        // the incremental one the recorded condition allows.
        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        assert!(matches!(pulled(&handle), SyncOutcome::Unchanged));
    }

    #[test]
    fn the_classification_trees_a_source_reads_are_stored_and_handed_to_the_pickers() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let trees = vec![
            ClassificationNode::new(NodeKind::Area, "atlas", 0),
            ClassificationNode {
                start_date: Some(ts("2026-08-25T00:00:00Z")),
                finish_date: Some(ts("2026-09-05T00:00:00Z")),
                ..ClassificationNode::new(NodeKind::Iteration, "atlas\\Sprint 1", 1)
            },
        ];
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(FakeSource::with(vec![]).with_nodes(trees.clone())),
        )
        .unwrap();

        handle.send(SyncRequest::ClassificationNodes).unwrap();
        let found = loop {
            match next_event(&handle) {
                SyncEvent::ClassificationNodes(nodes) => break nodes,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected the classification trees, got {other:?}"),
            }
        };
        assert_eq!(found, trees, "the worker hands back what it stored");

        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        assert_eq!(
            stored.load_classification_nodes().unwrap(),
            trees,
            "the next session's pickers open on them without asking again"
        );
        assert!(
            stored
                .meta(db::CLASSIFICATION_FETCHED_KEY)
                .unwrap()
                .is_some(),
            "and the fetch is dated, so a fresh cache is left alone"
        );
    }

    #[test]
    fn a_source_that_cannot_read_classification_nodes_stores_nothing() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let handle = SyncHandle::spawn(path.clone(), Box::new(FakeSource::with(vec![]))).unwrap();

        handle.send(SyncRequest::ClassificationNodes).unwrap();
        let found = loop {
            match next_event(&handle) {
                SyncEvent::ClassificationNodes(nodes) => break nodes,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected the classification trees, got {other:?}"),
            }
        };
        assert!(found.is_empty(), "a failure is answered with nothing");
        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        assert!(stored.load_classification_nodes().unwrap().is_empty());
        assert_eq!(
            stored.meta(db::CLASSIFICATION_FETCHED_KEY).unwrap(),
            None,
            "nothing was fetched, so nothing is dated and the next open asks again"
        );
    }

    #[test]
    fn an_edit_queued_before_a_pull_is_written_before_that_pull_reads() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let mut stored = ticket(1, "Existing");
        stored.state = "Done".into();
        let handle =
            SyncHandle::spawn(path, Box::new(FakeSource::storing(stored, vec![]))).unwrap();

        handle
            .send(SyncRequest::Edit(edit_request(1, "Done", 1)))
            .unwrap();
        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();

        let mut seen = Vec::new();
        while seen.len() < 2 {
            match next_event(&handle) {
                SyncEvent::Edited(result) => {
                    result.expect("the write was accepted");
                    seen.push("edit");
                }
                SyncEvent::Finished { .. } => seen.push("pull"),
                SyncEvent::DisplayName(_)
                | SyncEvent::Branches { .. }
                | SyncEvent::RunStarted(_)
                | SyncEvent::ApprovalAnswered(_)
                | SyncEvent::Voted(_)
                | SyncEvent::PullRequestUpdated(_)
                | SyncEvent::PullRequestCommented(_)
                | SyncEvent::WorkItemLinked(_)
                | SyncEvent::BranchLinked(_)
                | SyncEvent::Details(_)
                | SyncEvent::Identities(_)
                | SyncEvent::ClassificationNodes(_)
                | SyncEvent::WorkItemTypes(_)
                | SyncEvent::Created(_)
                | SyncEvent::Reparented(_)
                | SyncEvent::Deleted(_)
                | SyncEvent::Commented(_)
                | SyncEvent::CacheMissed(_)
                | SyncEvent::Warning(_) => continue,
                SyncEvent::Stopped => panic!("the worker stopped early"),
            }
        }
        assert_eq!(seen, ["edit", "pull"], "requests are answered in order");
    }

    #[test]
    fn a_code_project_that_will_not_answer_is_warned_about_rather_than_read_as_empty() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource {
            code_refusal: Some("HTTP 404 for nope/_apis/git/repositories".into()),
            ..FakeSource::with(vec![Ok(SyncBatch::default())])
        };
        let handle = SyncHandle::spawn(path, Box::new(source)).unwrap();
        handle.send(SyncRequest::Pull(PullOrigin::User)).unwrap();
        loop {
            match next_event(&handle) {
                SyncEvent::Warning(text) => {
                    assert_eq!(text, "Repos: HTTP 404 for nope/_apis/git/repositories");
                    break;
                }
                SyncEvent::Stopped => panic!("the worker stopped without a word"),
                _ => continue,
            }
        }
    }

    /// The answer to the next create, past the display name the first connect
    /// reports.
    fn created(handle: &SyncHandle) -> Result<CreatedWorkItem, CreateRejection> {
        loop {
            match next_event(handle) {
                SyncEvent::Created(result) => return *result,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a create to finish, got {other:?}"),
            }
        }
    }

    /// The answer to the next move, past the display name the first connect
    /// reports.
    fn reparented(handle: &SyncHandle) -> Result<ReparentApplied, ReparentRejection> {
        loop {
            match next_event(handle) {
                SyncEvent::Reparented(result) => return *result,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a move to finish, got {other:?}"),
            }
        }
    }

    /// One hierarchy link, as a pull writes it: the child names its parent.
    fn parent_link(child: i64, parent: i64) -> RelationRecord {
        RelationRecord {
            from: TicketKey {
                organization: "demo".into(),
                id: child,
            },
            to: TicketKey {
                organization: "demo".into(),
                id: parent,
            },
            kind: RelationKind::Parent,
        }
    }

    /// The other half of the same link, as the parent's own copy reports it.
    fn child_link(parent: i64, child: i64) -> RelationRecord {
        RelationRecord {
            from: TicketKey {
                organization: "demo".into(),
                id: parent,
            },
            to: TicketKey {
                organization: "demo".into(),
                id: child,
            },
            kind: RelationKind::Child,
        }
    }

    #[test]
    fn a_moved_work_item_is_stored_under_its_new_parent_and_taken_off_the_old_one() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("tickets.sqlite3");
        let tickets = [
            ticket(1, "Old epic"),
            ticket(2, "New epic"),
            ticket(3, "Issue"),
        ];
        let mut repository = SqliteTicketRepository::open(&path).unwrap();
        repository
            .replace_all(
                &tickets,
                &TicketGraph {
                    relations: vec![parent_link(3, 1), child_link(1, 3)],
                    ..TicketGraph::default()
                },
                None,
            )
            .unwrap();
        drop(repository);

        let source = FakeSource::storing(ticket(3, "Issue"), vec![parent_link(3, 2)]);
        let sent = Arc::clone(&source.reparented);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle
            .send(SyncRequest::Reparent {
                key: tickets[2].key.clone(),
                new_parent: Some(2),
            })
            .unwrap();
        let applied = reparented(&handle).expect("the move was accepted");

        assert_eq!(
            sent.lock().unwrap().clone(),
            vec![(3, Some(2))],
            "the work item and the parent it was given both travel as they were"
        );
        assert_eq!(
            applied.parent,
            Some(tickets[1].key.clone()),
            "the parent is read back out of the links the server sent, not out of the request"
        );

        let graph = SqliteTicketRepository::open_existing(&path)
            .unwrap()
            .load_graph()
            .unwrap();
        assert_eq!(
            graph.parents_of(&tickets[2].key),
            vec![tickets[1].key.clone()],
            "the work item is stored under the epic it moved to"
        );
        assert!(
            graph.children_of(&tickets[0].key).is_empty(),
            "and the child link the epic it left still held is gone with it"
        );
        assert_eq!(
            graph.children_of(&tickets[1].key),
            vec![tickets[2].key.clone()],
            "the new epic reads the work item as its child"
        );
    }

    #[test]
    fn a_refused_move_writes_nothing_and_reports_a_conflict_as_one() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("tickets.sqlite3");
        let tickets = [ticket(1, "Old epic"), ticket(3, "Issue")];
        let mut repository = SqliteTicketRepository::open(&path).unwrap();
        repository
            .replace_all(
                &tickets,
                &TicketGraph {
                    relations: vec![parent_link(3, 1), child_link(1, 3)],
                    ..TicketGraph::default()
                },
                None,
            )
            .unwrap();
        drop(repository);
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(FakeSource::refusing(
                412,
                "the work item was changed by another client",
            )),
        )
        .unwrap();

        handle
            .send(SyncRequest::Reparent {
                key: tickets[1].key.clone(),
                new_parent: None,
            })
            .unwrap();
        let rejection = reparented(&handle).expect_err("the move was refused");

        assert!(rejection.conflict, "a failed revision test is a conflict");
        assert!(
            rejection.message.contains("changed by another client"),
            "the refusal travels as it came: {}",
            rejection.message
        );
        let graph = SqliteTicketRepository::open_existing(&path)
            .unwrap()
            .load_graph()
            .unwrap();
        assert_eq!(
            graph.parents_of(&tickets[1].key),
            vec![tickets[0].key.clone()],
            "the stored family is exactly as it was"
        );
        assert_eq!(
            graph.children_of(&tickets[0].key),
            vec![tickets[1].key.clone()]
        );
    }

    /// The types the next work item types request answers with.
    fn fetched_types(handle: &SyncHandle) -> Vec<String> {
        loop {
            match next_event(handle) {
                SyncEvent::WorkItemTypes(types) => return types,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected the work item types, got {other:?}"),
            }
        }
    }

    #[test]
    fn a_created_work_item_is_stored_with_its_links_before_it_is_reported() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let mut child = ticket(42, "Honour Retry-After");
        child.work_item_type = "Issue".into();
        let parent = TicketKey {
            organization: "demo".into(),
            id: 1,
        };
        let source = FakeSource::storing(
            child.clone(),
            vec![RelationRecord {
                from: child.key.clone(),
                to: parent.clone(),
                kind: RelationKind::Parent,
            }],
        );
        let sent = Arc::clone(&source.created);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();
        let fields = vec![crate::edit::set_field(
            crate::edit::TITLE_FIELD,
            "Honour Retry-After",
        )];

        handle
            .send(SyncRequest::Create {
                work_item_type: "Issue".into(),
                patch: fields.clone(),
                parent: Some(1),
            })
            .unwrap();
        let created = created(&handle).expect("the create was accepted");

        assert_eq!(created.ticket.key.id, 42);
        assert_eq!(
            sent.lock().unwrap().clone(),
            vec![("Issue".to_owned(), fields, Some(1))],
            "the type, the field operations, and the parent all travel as they were given"
        );

        let repository = SqliteTicketRepository::open_existing(&path).unwrap();
        let stored = repository.load_all().unwrap();
        assert!(
            stored.iter().any(|ticket| ticket.key.id == 42),
            "the work item is in SQLite before the main thread hears about it"
        );
        let graph = repository.load_graph().unwrap();
        assert_eq!(
            graph.parents_of(&created.ticket.key),
            vec![parent.clone()],
            "the child knows its parent"
        );
        assert_eq!(
            graph.children_of(&parent),
            vec![created.ticket.key],
            "and the parent knows its child"
        );
    }

    #[test]
    fn a_refused_create_writes_nothing_and_reports_what_azure_devops_said() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(FakeSource::refusing(400, "TF401320: rule error")),
        )
        .unwrap();

        handle
            .send(SyncRequest::Create {
                work_item_type: "Issue".into(),
                patch: Vec::new(),
                parent: None,
            })
            .unwrap();
        let rejection = created(&handle).expect_err("the create was refused");

        assert!(
            rejection.message.contains("TF401320: rule error"),
            "the refusal travels as it came: {}",
            rejection.message
        );
        assert_eq!(
            SqliteTicketRepository::open_existing(&path)
                .unwrap()
                .load_all()
                .unwrap()
                .len(),
            1,
            "nothing was written for a work item that was never created"
        );
    }

    /// The answer to the next delete, past the display name the first connect
    /// reports.
    fn deleted(handle: &SyncHandle) -> Result<TicketKey, DeleteRejection> {
        loop {
            match next_event(handle) {
                SyncEvent::Deleted(result) => return *result,
                SyncEvent::DisplayName(_) => continue,
                other => panic!("expected a delete to finish, got {other:?}"),
            }
        }
    }

    /// A parent with one child under it, which is what a delete leaves behind.
    fn family_database(directory: &TempDir) -> (PathBuf, Ticket, Ticket) {
        let parent = ticket(1, "Auth rewrite");
        let child = ticket(2, "Login form");
        let path = directory.path().join("tickets.sqlite3");
        let mut repository = SqliteTicketRepository::open(&path).unwrap();
        repository
            .replace_all(
                &[parent.clone(), child.clone()],
                &TicketGraph {
                    relations: vec![RelationRecord {
                        from: child.key.clone(),
                        to: parent.key.clone(),
                        kind: RelationKind::Parent,
                    }],
                    ..TicketGraph::default()
                },
                None,
            )
            .unwrap();
        (path, parent, child)
    }

    #[test]
    fn a_deleted_work_item_is_out_of_sqlite_before_it_is_reported() {
        let directory = tempdir().unwrap();
        let (path, parent, child) = family_database(&directory);
        let source = FakeSource::with(vec![Ok(SyncBatch::default())]);
        let sent = Arc::clone(&source.deleted);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle
            .send(SyncRequest::Delete(parent.key.clone()))
            .unwrap();
        let gone = deleted(&handle).expect("the delete was accepted");

        assert_eq!(gone, parent.key);
        assert_eq!(sent.lock().unwrap().clone(), vec![1]);

        let repository = SqliteTicketRepository::open_existing(&path).unwrap();
        assert_eq!(
            repository
                .load_all()
                .unwrap()
                .iter()
                .map(|ticket| ticket.key.id)
                .collect::<Vec<_>>(),
            vec![2],
            "the row is out of SQLite before the main thread hears about it"
        );
        assert!(
            repository
                .load_graph()
                .unwrap()
                .parents_of(&child.key)
                .is_empty(),
            "and the child it left behind is a work item nobody broke down from"
        );
    }

    #[test]
    fn a_refused_delete_leaves_the_work_item_where_it_was_and_says_what_azure_devops_said() {
        let directory = tempdir().unwrap();
        let (path, parent, _) = family_database(&directory);
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(FakeSource::refusing(403, "TF401232: read only")),
        )
        .unwrap();

        handle
            .send(SyncRequest::Delete(parent.key.clone()))
            .unwrap();
        let rejection = deleted(&handle).expect_err("the delete was refused");

        assert_eq!(rejection.key, parent.key);
        assert!(
            rejection.message.contains("TF401232: read only"),
            "the refusal travels as it came: {}",
            rejection.message
        );
        assert_eq!(
            SqliteTicketRepository::open_existing(&path)
                .unwrap()
                .load_all()
                .unwrap()
                .len(),
            2,
            "nothing was forgotten for a work item the project still has"
        );
    }

    #[test]
    fn the_work_item_types_are_read_once_and_cached_for_the_next_session() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(
                FakeSource::with(vec![Ok(SyncBatch::default())]).with_types(vec!["Epic", "Issue"]),
            ),
        )
        .unwrap();

        handle.send(SyncRequest::WorkItemTypes).unwrap();

        assert_eq!(fetched_types(&handle), ["Epic", "Issue"]);
        assert_eq!(
            SqliteTicketRepository::open_existing(&path)
                .unwrap()
                .load_work_item_types()
                .unwrap(),
            ["Epic", "Issue"],
            "stored in the order the process listed them, for the next run"
        );
    }

    #[test]
    fn a_source_that_cannot_list_the_work_item_types_says_nothing_and_stores_nothing() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(FakeSource::with(vec![Ok(SyncBatch::default())])),
        )
        .unwrap();

        handle.send(SyncRequest::WorkItemTypes).unwrap();

        assert!(
            fetched_types(&handle).is_empty(),
            "an endpoint nobody asked for is not worth a toast"
        );
        assert!(
            SqliteTicketRepository::open_existing(&path)
                .unwrap()
                .load_work_item_types()
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn an_edited_comment_goes_out_as_rich_text_and_replaces_the_stored_one() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource::with(vec![Ok(SyncBatch::default())]).commenting(posted_comment(
            9,
            "2026-03-04T09:15:00Z",
            "fixed: retry",
        ));
        let posted = Arc::clone(&source.posted);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();
        let key = TicketKey {
            organization: "demo".into(),
            id: 1,
        };

        handle
            .send(SyncRequest::Comment {
                key: key.clone(),
                text: "first take".into(),
            })
            .unwrap();
        commented(&handle).expect("the post was accepted");
        handle
            .send(SyncRequest::EditComment {
                key,
                comment_id: 9,
                text: "fixed: retry".into(),
            })
            .unwrap();
        let comment = commented(&handle).expect("the edit was accepted");

        assert_eq!(comment.comment_id, 9);
        assert_eq!(
            posted.lock().unwrap()[1],
            (9, "<p>fixed: retry</p>".to_owned()),
            "the edit names the comment and sends the Markdown as HTML"
        );
        let stored = stored_comments(&path);
        assert_eq!(
            stored.len(),
            1,
            "the edit replaced the row rather than adding one"
        );
        assert_eq!(stored[0].text, "fixed: retry");
    }

    #[test]
    fn a_comment_is_posted_as_rich_text_and_stored_on_its_own() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource::with(vec![Ok(SyncBatch::default())]).commenting(posted_comment(
            9,
            "2026-03-04T09:15:00Z",
            "blocked on <auth>",
        ));
        let posted = Arc::clone(&source.posted);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle
            .send(SyncRequest::Comment {
                key: TicketKey {
                    organization: "demo".into(),
                    id: 1,
                },
                text: "blocked on <auth>\n\n- retry".into(),
            })
            .unwrap();
        let comment = commented(&handle).expect("the post was accepted");

        assert_eq!(comment.comment_id, 9);
        assert_eq!(comment.ticket.id, 1);
        assert_eq!(
            posted.lock().unwrap().clone(),
            vec![(
                1,
                "<p>blocked on &lt;auth&gt;</p><ul><li>retry</li></ul>".to_owned()
            )],
            "what was typed goes out as Markdown made HTML, escaped"
        );

        let stored = stored_comments(&path);
        assert_eq!(stored.len(), 1);
        assert_eq!(stored[0].text, "blocked on <auth>");
        assert_eq!(
            SqliteTicketRepository::open_existing(&path)
                .unwrap()
                .load_all()
                .unwrap()[0]
                .details_rev,
            0,
            "a comment moves no details revision, so the next fetch still settles it"
        );
    }

    #[test]
    fn a_refused_comment_stores_nothing_and_names_the_work_item() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let handle = SyncHandle::spawn(
            path.clone(),
            Box::new(FakeSource::with(vec![Ok(SyncBatch::default())])),
        )
        .unwrap();

        handle
            .send(SyncRequest::Comment {
                key: TicketKey {
                    organization: "demo".into(),
                    id: 1,
                },
                text: "blocked on auth".into(),
            })
            .unwrap();
        let rejection = commented(&handle).expect_err("the post was refused");

        assert_eq!(rejection.key.id, 1);
        assert!(
            rejection.message.contains("read only"),
            "{}",
            rejection.message
        );
        assert!(
            stored_comments(&path).is_empty(),
            "a refusal writes nothing at all"
        );
    }

    #[test]
    fn a_pull_that_does_not_name_the_work_item_leaves_its_new_comment_alone() {
        let directory = tempdir().unwrap();
        let path = watermarked_database(
            &directory,
            &[ticket(1, "Commented on"), ticket(2, "Untouched")],
            &TicketGraph::default(),
            "2026-02-01T00:00:00Z",
        );
        let mut moved = ticket(2, "Untouched");
        moved.changed_at = ts("2026-04-01T00:00:00Z");
        let source = FakeSource::with(vec![Ok(SyncBatch {
            tickets: vec![moved],
            relations: Vec::new(),
            artifacts: Vec::new(),
        })])
        .listing(vec![1, 2])
        .commenting(posted_comment(
            9,
            "2026-03-04T09:15:00Z",
            "Merged into main",
        ));
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle
            .send(SyncRequest::Comment {
                key: TicketKey {
                    organization: "demo".into(),
                    id: 1,
                },
                text: "Merged into main".into(),
            })
            .unwrap();
        commented(&handle).expect("the post was accepted");

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let outcome = pulled(&handle);
        assert!(
            matches!(outcome, SyncOutcome::Pulled { count: 1, .. }),
            "only the other work item moved: {outcome:?}"
        );

        let stored = stored_comments(&path);
        assert_eq!(stored.len(), 1, "a pull that skipped #1 kept its comment");
        assert_eq!(stored[0].ticket.id, 1);
        assert_eq!(stored[0].text, "Merged into main");
    }

    #[test]
    fn the_timer_books_one_pull_at_a_time() {
        let start = Instant::now();
        let mut scheduler = SyncScheduler::new(Some(Duration::from_secs(60)));
        assert!(
            !scheduler.due(start),
            "nothing is due until one is scheduled"
        );

        scheduler.schedule_now(start);
        assert!(scheduler.due(start));
        assert_eq!(scheduler.time_until_due(start), Some(Duration::ZERO));

        scheduler.start();
        assert!(scheduler.in_flight());
        assert!(
            !scheduler.due(start + Duration::from_secs(600)),
            "a pull in flight blocks the next one"
        );
        assert_eq!(scheduler.time_until_due(start), None);

        scheduler.finish(start);
        assert!(!scheduler.due(start + Duration::from_secs(59)));
        assert_eq!(
            scheduler.time_until_due(start + Duration::from_secs(59)),
            Some(Duration::from_secs(1))
        );
        assert!(scheduler.due(start + Duration::from_secs(60)));
    }

    #[test]
    fn a_second_request_while_one_runs_is_refused_rather_than_queued() {
        let mut scheduler = SyncScheduler::new(Some(Duration::from_secs(60)));
        assert!(scheduler.request_user_pull());
        assert!(
            !scheduler.request_user_pull(),
            "the second press reports the pull already running"
        );
        scheduler.finish(Instant::now());
        assert!(scheduler.request_user_pull());
    }

    #[test]
    fn a_throttled_pull_is_a_pause_rather_than_a_failure_and_writes_nothing() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource::with(vec![Ok(SyncBatch::default())])
            .throttling(vec![Duration::from_secs(45)]);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source)).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let (outcome, pause) = pulled_with_pause(&handle);
        let SyncOutcome::Throttled { retry_after } = outcome else {
            panic!("expected a throttled pull, got {outcome:?}");
        };
        assert_eq!(
            retry_after,
            Duration::from_secs(45),
            "the wait Azure DevOps named is the wait that comes back"
        );
        assert_eq!(pause, None, "the refusal carries the wait, not the budget");

        let stored = SqliteTicketRepository::open_existing(&path).unwrap();
        assert_eq!(stored.load_all().unwrap()[0].title, "Existing");
    }

    #[test]
    fn a_pull_whose_details_are_throttled_lands_and_asks_the_timer_to_hold_off() {
        let directory = tempdir().unwrap();
        let stale = ts("2026-02-01T00:00:00Z");
        let path = watermarked_database(
            &directory,
            &[ticket(1, "Existing"), ticket(2, "Existing too")],
            &TicketGraph::default(),
            &stale.to_rfc3339(),
        );
        let moved: Vec<Ticket> = [1, 2]
            .into_iter()
            .map(|id| Ticket {
                changed_at: ts("2026-03-01T00:00:00Z"),
                ..ticket(id, "Moved")
            })
            .collect();
        let source = FakeSource::with(vec![Ok(SyncBatch {
            tickets: moved,
            relations: Vec::new(),
            artifacts: Vec::new(),
        })])
        .throttling_details(vec![Duration::from_secs(45)]);
        let handle = SyncHandle::spawn(path.clone(), Box::new(source.clone())).unwrap();

        handle.send(SyncRequest::Pull(PullOrigin::Timer)).unwrap();
        let (outcome, pause) = pulled_with_pause(&handle);
        assert!(
            matches!(outcome, SyncOutcome::Pulled { count: 2, .. }),
            "the work items still land: {outcome:?}"
        );
        assert_eq!(
            pause,
            Some(Duration::from_secs(45)),
            "the wait rides out with the pull that survived it"
        );
        assert_eq!(
            source.detailed.lock().unwrap().len(),
            1,
            "the rest of the batch is left for a later pull rather than asked \
             for one refusal at a time"
        );
    }

    #[test]
    fn a_throttled_edit_waits_out_the_delay_and_lands_on_the_second_try() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource::storing(ticket(1, "Rewritten"), Vec::new())
            .throttling(vec![Duration::ZERO]);
        let handle = SyncHandle::spawn(path, Box::new(source.clone())).unwrap();

        handle
            .send(SyncRequest::Edit(edit_request(1, "Active", 1)))
            .unwrap();
        let applied = edited(&handle).expect("the second try lands");
        assert_eq!(applied.ticket.title, "Rewritten");
        assert_eq!(
            source.patches.lock().unwrap().len(),
            2,
            "the write was tried once more after the wait"
        );
    }

    #[test]
    fn an_edit_throttled_twice_is_refused_in_words_that_say_when_to_try_again() {
        let directory = tempdir().unwrap();
        let path = seeded_database(&directory);
        let source = FakeSource::storing(ticket(1, "Rewritten"), Vec::new())
            .throttling(vec![Duration::ZERO, Duration::from_secs(45)]);
        let handle = SyncHandle::spawn(path, Box::new(source.clone())).unwrap();

        handle
            .send(SyncRequest::Edit(edit_request(1, "Active", 1)))
            .unwrap();
        let rejection = edited(&handle).expect_err("a second throttle is a refusal");
        assert_eq!(
            rejection.message,
            "Azure DevOps is throttling requests; try again in 45s"
        );
        assert!(
            !rejection.conflict,
            "throttling is not the work item moving on"
        );
        assert_eq!(
            source.patches.lock().unwrap().len(),
            2,
            "one retry, not a loop"
        );
    }

    #[test]
    fn consecutive_throttles_push_the_timer_out_and_a_success_puts_it_back() {
        let start = Instant::now();
        let mut scheduler = SyncScheduler::new(Some(Duration::from_secs(60)));
        let wait = Duration::from_secs(45);

        scheduler.start();
        assert_eq!(
            scheduler.pause(start, wait),
            start + wait,
            "the first throttle honours the wait it was given and nothing more"
        );
        assert!(!scheduler.in_flight());
        assert!(!scheduler.due(start + Duration::from_secs(44)));
        assert!(scheduler.due(start + wait));
        assert_eq!(scheduler.time_until_due(start), Some(wait));

        for expected in [120, 240, 480, 600, 600] {
            scheduler.start();
            assert_eq!(
                scheduler.pause(start, wait),
                start + Duration::from_secs(expected),
                "each throttle in a row doubles the interval, up to ten minutes"
            );
        }

        scheduler.start();
        scheduler.finish(start);
        assert!(
            scheduler.due(start + Duration::from_secs(60)),
            "a success puts the timer back on its configured interval"
        );
        scheduler.start();
        assert_eq!(
            scheduler.pause(start, wait),
            start + wait,
            "and puts the doubling back to where it started"
        );
    }

    #[test]
    fn a_throttled_pull_books_nothing_when_the_timer_is_off() {
        let start = Instant::now();
        let mut scheduler = SyncScheduler::new(None);
        assert!(scheduler.request_user_pull());

        assert_eq!(
            scheduler.pause(start, Duration::from_secs(45)),
            start + Duration::from_secs(45),
            "the title still has a wait to count down"
        );
        assert!(
            !scheduler.due(start + Duration::from_secs(86_400)),
            "--refresh 0 stays off; a throttle is no reason to start pulling"
        );
        assert_eq!(scheduler.time_until_due(start), None);
        assert!(
            scheduler.request_user_pull(),
            "the sync keypress still works through a pause"
        );
    }

    #[test]
    fn a_disabled_timer_still_allows_a_pull_that_was_asked_for() {
        let start = Instant::now();
        let mut scheduler = SyncScheduler::new(None);

        scheduler.schedule_now(start);
        assert!(
            scheduler.due(start),
            "a rebuilt schema books one pull even with the timer off"
        );
        scheduler.start();
        scheduler.finish(start);
        assert!(!scheduler.due(start + Duration::from_secs(86_400)));
        assert_eq!(scheduler.time_until_due(start), None);

        assert!(
            scheduler.request_user_pull(),
            "the sync keypress works whatever the interval is"
        );
    }
}
