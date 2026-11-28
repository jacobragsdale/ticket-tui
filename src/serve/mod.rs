//! `ticket-tui serve`: a web board over the database the TUI keeps.
//!
//! The pieces, and the one rule each keeps:
//!
//! - [`board`] holds every row as the page draws it, numbered by change, so a
//!   page asks for what moved rather than for everything again.
//! - [`query`] answers the query language the TUI reads, so a view means the
//!   same thing on both.
//! - [`http`] serves the page and the API on blocking threads, and refuses any
//!   request that is not from the page it served: the wrong `Host`, no per-run
//!   token, or for a write, another `Origin`.
//! - The coordinator, here, is the one thread that owns the sync worker,
//!   exactly as the TUI's event loop does. Pulls run behind the board, edits
//!   land on it at once and go to Azure DevOps after, and a database another
//!   process writes is read again.
//!
//! Only one process pulls into a database: the first to take
//! `<database>.sync.lock`. A `serve` that finds it held follows instead — it
//! reloads whatever the other process writes and sends its own edits, but
//! never pulls.

pub mod attention;
pub mod board;
pub mod demo;
pub mod detail;
pub mod hours;
pub mod http;
pub mod inbox;
pub mod insights;
pub mod lock;
pub mod marks;
pub mod openapi;
pub mod query;
pub mod sprint;
pub mod timeline;
pub mod views;
pub mod writes;

use std::collections::VecDeque;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, RwLock};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use serde::Serialize;

use crate::azure::AzureConfig;
use crate::cli::{Cli, resolve_me};
use crate::config::Serve as ServeConfig;
use crate::db::{self, SqliteTicketRepository};
use crate::edit::{EditRequest, FieldEdit};
use crate::model::{Ticket, TicketKey};
use crate::sync::{
    AzureConnector, DetailsOutcome, PullOrigin, SyncEvent, SyncHandle, SyncOutcome, SyncRequest,
    SyncScheduler,
};
use crate::timestamp::Timestamp;

use self::board::{Board, Loaded};

/// How `serve` was asked to run.
#[derive(Clone, Debug)]
pub struct ServeOptions {
    pub bind: IpAddr,
    pub port: u16,
    /// Origins besides the server's own that may write, such as `vp dev`'s
    /// while the page is being worked on.
    pub allow_origins: Vec<String>,
    /// Pull nothing, even with a project configured.
    pub no_sync: bool,
    /// Take every write into the database itself, as if it were Azure DevOps.
    pub demo: bool,
    pub refresh: Option<Duration>,
}

/// How the sync is going, as every answer to the page carries it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusJson {
    pub state: &'static str,
    pub last_synced_at: Option<String>,
    pub message: Option<String>,
}

/// Something the page should say once: an edit refused, a pull failed.
#[derive(Clone, Debug, Serialize)]
pub struct Notice {
    pub seq: u64,
    pub kind: &'static str,
    pub text: String,
    pub item: Option<i64>,
}

/// The settings the page reads, from `config.toml`'s `[serve]` table.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsJson {
    pub landing: &'static str,
    pub wip_limit: u32,
    pub blocked_tag: String,
    pub stale_days: u16,
}

/// Where the Team screen's people come from.
#[derive(Clone, Debug)]
pub enum Roster {
    /// `[serve] people`, as written.
    Named(Vec<String>),
    /// The configured Azure DevOps team's members, which the identities table
    /// holds once the assignee picker or a pull has read them.
    Team,
    /// Whoever holds an open work item.
    Holders,
}

/// Work for the coordinator from the request threads.
#[derive(Debug)]
pub enum Command {
    /// Read one work item's comments and history, which are behind its
    /// revision.
    Details(i64),
    /// Pull now.
    Pull,
    /// Send one field edit, already on the board, to Azure DevOps.
    Edit {
        key: TicketKey,
        expected_revision: i64,
        edit: FieldEdit,
        /// The work item as it was before this edit, to go back to if it is
        /// refused.
        before: Box<Ticket>,
        /// Edits to send after this one lands, each tested against the
        /// revision the one before it left: two fields of one work item, which
        /// one write at the board's revision cannot both carry.
        then: Vec<FieldEdit>,
    },
    /// Post one comment.
    Comment { key: TicketKey, text: String },
    /// Create one work item.
    Create {
        work_item_type: String,
        patch: Vec<serde_json::Value>,
        parent: Option<i64>,
    },
}

/// What every request thread reads and the coordinator writes.
pub struct Shared {
    pub board: RwLock<Board>,
    pub sync: Mutex<SyncStatusJson>,
    notices: Mutex<VecDeque<Notice>>,
    notice_seq: Mutex<u64>,
    pub commands: Mutex<Sender<Command>>,
    pub settings: SettingsJson,
    /// The secret every API request carries, made fresh each run.
    pub token: String,
    /// The `Host` values a request may name: this server, by any name the
    /// browser could have used for it.
    pub hosts: Vec<String>,
    /// The `Origin` values a write may come from.
    pub origins: Vec<String>,
    /// The database, for the marks the page sets.
    pub database: PathBuf,
    /// Where hours are logged, and the `[timelog]` table that says how.
    pub timelog: Box<dyn crate::timelog::TimeLog>,
    pub timelog_config: crate::timelog::TimelogConfig,
    /// Who the Team screen has a row for: `[serve] people`, else the
    /// configured team's members when `[devops] team` names one, else whoever
    /// holds open work. The manager, `@me`, is always among them.
    pub roster: Roster,
    /// Whether a sync worker is there to read what the database lacks, such
    /// as a work item's comments and history. Without one, the page is told
    /// nothing is coming rather than left waiting.
    pub online: bool,
}

impl Shared {
    pub fn notify(&self, kind: &'static str, text: impl Into<String>, item: Option<i64>) {
        let mut seq = self.notice_seq.lock().expect("notice counter");
        *seq += 1;
        let mut notices = self.notices.lock().expect("notices");
        notices.push_back(Notice {
            seq: *seq,
            kind,
            text: text.into(),
            item,
        });
        while notices.len() > 100 {
            notices.pop_front();
        }
    }

    /// The notices after `since`, and the number of the newest.
    #[must_use]
    pub fn notices_since(&self, since: u64) -> Vec<Notice> {
        self.notices
            .lock()
            .expect("notices")
            .iter()
            .filter(|notice| notice.seq > since)
            .cloned()
            .collect()
    }

    pub fn send(&self, command: Command) {
        let _ = self.commands.lock().expect("command channel").send(command);
    }
}

/// Runs the server until the process is stopped.
pub fn run(cli: &Cli, options: &ServeOptions) -> Result<()> {
    let database = cli
        .database
        .clone()
        .unwrap_or_else(db::default_database_path);
    let file = crate::config::load(&crate::config::default_path())?;
    let settings = settings_of(&file.serve)?;
    let mut repository = SqliteTicketRepository::open(&database)?;
    if repository.local_state(NEW_BASELINE_KEY)?.is_none() {
        repository.set_local_state(NEW_BASELINE_KEY, &Timestamp::now().to_rfc3339())?;
    }
    let mut loaded = load(&repository, None)?;
    loaded.blocked_tag.clone_from(&settings.blocked_tag);
    let stored = repository
        .meta(db::ORGANIZATION_KEY)?
        .zip(repository.meta(db::PROJECT_KEY)?);
    drop(repository);

    let config = if options.no_sync || options.demo {
        None
    } else {
        match AzureConfig::resolve(
            cli.org.clone(),
            cli.project.clone(),
            cli.code_project.clone(),
            cli.query.clone(),
            cli.team.clone(),
        ) {
            Ok(config) => Some(config),
            Err(error) => {
                eprintln!("serving offline: {error:#}");
                None
            }
        }
    };
    if let (Some(config), Some((organization, project))) = (&config, &stored)
        && (organization != &config.organization || project != &config.project)
    {
        bail!(
            "database holds {organization}/{project}, not {}/{}; pass --database for another project",
            config.organization,
            config.project
        );
    }
    let lock = match &config {
        Some(_) => lock::SyncLock::take(&database)?,
        None => None,
    };
    let follower = config.is_some() && lock.is_none();
    let online = config.is_some() || options.demo;
    if follower {
        eprintln!(
            "another ticket-tui is syncing {}; serving its rows and sending edits, without pulling",
            database.display()
        );
    }

    // With no `[timelog]` of its own, a `<database>.hours.json` beside the
    // database is a fixture time log: the synthetic team's hours.
    let mut timelog_config = file.timelog.clone();
    let sibling = hours_fixture_for(&database);
    if timelog_config.kind.is_none()
        && timelog_config.list.is_empty()
        && timelog_config.fixture.is_none()
        && sibling.exists()
    {
        timelog_config.fixture = Some(sibling);
    }

    let server = http::bind(options.bind, options.port)?;
    let port = server.port();
    let token = std::env::var("TICKET_TUI_SERVE_TOKEN")
        .ok()
        .filter(|token| token.len() >= 16)
        .map_or_else(http::new_token, Ok)?;
    let (sender, receiver) = mpsc::channel();
    let shared = Arc::new(Shared {
        board: RwLock::new(Board::new(loaded)),
        sync: Mutex::new(SyncStatusJson {
            state: if options.demo {
                "demo"
            } else if config.is_none() {
                "offline"
            } else if follower {
                "follower"
            } else {
                "idle"
            },
            last_synced_at: None,
            message: None,
        }),
        notices: Mutex::new(VecDeque::new()),
        notice_seq: Mutex::new(0),
        commands: Mutex::new(sender),
        settings,
        token,
        database: database.clone(),
        timelog: crate::timelog::open(&timelog_config),
        timelog_config,
        roster: if !file.serve.people.is_empty() {
            Roster::Named(file.serve.people.clone())
        } else if cli.team.is_empty() {
            Roster::Holders
        } else {
            Roster::Team
        },
        hosts: http::host_names(options.bind, port),
        origins: http::origins(options.bind, port, &options.allow_origins),
        online,
    });

    let worker = match &config {
        Some(config) => Some(SyncHandle::spawn(
            database.clone(),
            Box::new(AzureConnector::new(config.clone())),
        )?),
        None if options.demo => Some(SyncHandle::spawn(
            database.clone(),
            Box::new(demo::DemoConnector::new(database.clone())),
        )?),
        None => None,
    };
    let coordinator_shared = Arc::clone(&shared);
    let pulls = !follower && !options.demo;
    let refresh = options.refresh;
    let coordinator_database = database.clone();
    thread::Builder::new()
        .name("serve-coordinator".into())
        .spawn(move || {
            coordinate(
                &coordinator_shared,
                &coordinator_database,
                worker,
                pulls,
                refresh,
                &receiver,
            );
        })
        .context("failed to start the serve coordinator")?;

    let address = http::display_address(options.bind, port);
    println!("ticket-tui serve: http://{address}/");
    if !http::has_page() {
        println!(
            "(no built page in this binary: run `vp build` in ui/, then build ticket-tui again)"
        );
    }
    let _lock = lock;
    http::serve(server, &shared);
    Ok(())
}

fn settings_of(serve: &ServeConfig) -> Result<SettingsJson> {
    let landing = match serve.landing.as_deref().unwrap_or("today") {
        "today" => "today",
        "team" => "team",
        "items" => "items",
        other => bail!("serve.landing is {other:?}; write \"today\", \"team\" or \"items\""),
    };
    Ok(SettingsJson {
        landing,
        wip_limit: serve.wip_limit.unwrap_or(2),
        blocked_tag: serve
            .blocked_tag
            .clone()
            .unwrap_or_else(|| "Blocked".into()),
        stale_days: 14,
    })
}

/// Everything the page needs, read from the database in one go.
pub fn load(repository: &SqliteTicketRepository, me: Option<String>) -> Result<Loaded> {
    let me = me.or_else(|| {
        resolve_me(
            repository.meta(db::ME_DISPLAY_NAME_KEY).ok().flatten(),
            std::env::var("TICKET_TUI_ME").ok(),
        )
    });
    Ok(Loaded {
        tickets: repository.load_all()?,
        graph: repository.load_graph()?,
        states: repository.load_type_states()?,
        repos: repository.load_repos()?,
        pull_requests: repository.load_pull_requests()?,
        nodes: repository.load_classification_nodes()?,
        team_iterations: db::team_iterations(repository.meta(db::TEAM_ITERATION_KEY)?),
        identities: repository
            .load_identities()?
            .iter()
            .map(|identity| identity.display_name.clone())
            .collect(),
        identity_addresses: repository
            .load_identities()?
            .into_iter()
            .filter_map(|identity| {
                identity
                    .unique_name
                    .map(|address| (identity.display_name, address))
            })
            .collect(),
        me,
        organization: repository.meta(db::ORGANIZATION_KEY)?.unwrap_or_default(),
        project: repository.meta(db::PROJECT_KEY)?.unwrap_or_default(),
        revisions: repository.load_revisions()?,
        blocked_tag: String::new(),
        marks: repository.load_marks()?,
        views: repository.load_views()?,
        new_baseline: repository
            .local_state(NEW_BASELINE_KEY)?
            .and_then(|raw| Timestamp::parse(&raw).ok()),
        capacity: repository
            .meta(db::TEAM_CAPACITY_KEY)?
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default(),
    })
}

/// `local_state`'s key for when the board first ran: work assigned before it is
/// not new to me, or the first run would list everything I hold.
pub const NEW_BASELINE_KEY: &str = "new_baseline";

/// How often the clock-dependent parts of the rows are drawn again.
const REDRAW_EVERY: Duration = Duration::from_secs(600);
/// How often the database file is looked at for another writer.
const WATCH_EVERY: Duration = Duration::from_secs(1);

/// The coordinator's loop: pulls when they are due, the worker's answers onto
/// the board, the page's commands to the worker, and the file read again when
/// somebody else wrote it.
fn coordinate(
    shared: &Shared,
    database: &Path,
    worker: Option<SyncHandle>,
    pulls: bool,
    refresh: Option<Duration>,
    commands: &Receiver<Command>,
) {
    let mut scheduler = SyncScheduler::new(refresh);
    if worker.is_some() && pulls {
        scheduler.schedule_now(Instant::now());
    }
    let mut signature = db::data_signature(database);
    let mut last_watch = Instant::now();
    let mut last_redraw = Instant::now();
    let mut asked_details: std::collections::HashSet<i64> = std::collections::HashSet::new();
    let mut user_pull = false;
    let mut pending = Pending::default();
    loop {
        match commands.recv_timeout(Duration::from_millis(50)) {
            Ok(Command::Details(id)) => {
                if let Some(worker) = &worker
                    && asked_details.insert(id)
                {
                    let key = shared
                        .board
                        .read()
                        .expect("board")
                        .data
                        .organization
                        .clone();
                    let _ = worker.send(SyncRequest::Details(TicketKey {
                        organization: key,
                        id,
                    }));
                }
            }
            Ok(Command::Pull) => {
                if worker.is_some() && pulls && scheduler.request_user_pull() {
                    user_pull = true;
                    set_sync(shared, "syncing", None);
                    if let Some(worker) = &worker {
                        let _ = worker.send(SyncRequest::Pull(PullOrigin::User));
                    }
                }
            }
            Ok(Command::Edit {
                key,
                expected_revision,
                edit,
                before,
                then,
            }) => {
                if let Some(worker) = &worker {
                    // An edit to a work item with one still out waits for it
                    // to land, then goes tested against the revision that
                    // left: sent now, its revision would already be stale.
                    let busy = pending
                        .edits
                        .get(&key.id)
                        .is_some_and(|queue| !queue.is_empty());
                    if busy {
                        let follow = pending.follow.entry(key.id).or_default();
                        follow.push_back(edit);
                        follow.extend(then);
                    } else {
                        if !then.is_empty() {
                            pending.follow.entry(key.id).or_default().extend(then);
                        }
                        pending.push(key.id, edit.clone(), *before);
                        let _ = worker.send(SyncRequest::Edit(EditRequest {
                            key,
                            expected_revision,
                            edit,
                        }));
                    }
                }
            }
            Ok(Command::Comment { key, text }) => {
                if let Some(worker) = &worker {
                    let _ = worker.send(SyncRequest::Comment { key, text });
                }
            }
            Ok(Command::Create {
                work_item_type,
                patch,
                parent,
            }) => {
                if let Some(worker) = &worker {
                    let _ = worker.send(SyncRequest::Create {
                        work_item_type,
                        patch,
                        parent,
                    });
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        let now = Instant::now();
        if let Some(worker) = &worker {
            if pulls && scheduler.due(now) {
                scheduler.start();
                set_sync(shared, "syncing", None);
                let _ = worker.send(SyncRequest::Pull(PullOrigin::Timer));
            }
            while let Some(event) = worker.try_event() {
                let mut outbox = Vec::new();
                let unhandled = handle_write(
                    shared,
                    database,
                    &mut pending,
                    event,
                    &mut scheduler,
                    &mut signature,
                    &mut outbox,
                );
                for request in outbox {
                    let _ = worker.send(SyncRequest::Edit(request));
                }
                if let Some(event) = unhandled {
                    handle_event(
                        shared,
                        database,
                        &mut scheduler,
                        event,
                        &mut signature,
                        &mut asked_details,
                        &mut user_pull,
                    );
                }
            }
        }
        if now.duration_since(last_watch) >= WATCH_EVERY {
            last_watch = now;
            let current = db::data_signature(database);
            if current != signature && !scheduler.in_flight() && pending.is_empty() {
                signature = current;
                reload(shared, database);
            }
        }
        if now.duration_since(last_redraw) >= REDRAW_EVERY {
            last_redraw = now;
            shared.board.write().expect("board").redraw();
        }
    }
}

/// The edits sent and not yet answered, per work item, oldest first, each with
/// the work item as it was before it. The worker answers in the order it was
/// asked, so the oldest is the one an answer is about.
#[derive(Debug, Default)]
struct Pending {
    edits: std::collections::HashMap<i64, VecDeque<(FieldEdit, Ticket)>>,
    /// Edits waiting for the one before them on the same work item to land.
    follow: std::collections::HashMap<i64, VecDeque<FieldEdit>>,
}

impl Pending {
    fn push(&mut self, id: i64, edit: FieldEdit, before: Ticket) {
        self.edits.entry(id).or_default().push_back((edit, before));
    }

    fn is_empty(&self) -> bool {
        self.edits.values().all(VecDeque::is_empty)
    }

    /// The oldest edit of `id`, now answered, and the edits still out after it.
    fn answered(&mut self, id: i64) -> (Option<(FieldEdit, Ticket)>, Vec<FieldEdit>) {
        let queue = self.edits.entry(id).or_default();
        let first = queue.pop_front();
        let rest = queue.iter().map(|(edit, _)| edit.clone()).collect();
        (first, rest)
    }
}

/// Folds the answer to a write into the board, or hands any other event back.
fn handle_write(
    shared: &Shared,
    database: &Path,
    pending: &mut Pending,
    event: SyncEvent,
    scheduler: &mut SyncScheduler,
    signature: &mut u128,
    outbox: &mut Vec<EditRequest>,
) -> Option<SyncEvent> {
    match event {
        SyncEvent::Edited(result) => {
            *signature = db::data_signature(database);
            let (id, settled, relations) = match *result {
                Ok(applied) => (
                    applied.ticket.key.id,
                    Some(applied.ticket),
                    Some(applied.relations),
                ),
                Err(rejection) => {
                    shared.notify("error", rejection.notification(), Some(rejection.key.id));
                    if rejection.conflict {
                        scheduler.schedule_now(Instant::now());
                    }
                    (rejection.key.id, None, None)
                }
            };
            let (first, mut rest) = pending.answered(id);
            // A chained edit goes now, tested against the revision the one
            // before it left; a refusal drops the chain.
            match &settled {
                Some(landed) => {
                    if let Some(next) = pending.follow.get_mut(&id).and_then(VecDeque::pop_front) {
                        pending.push(id, next.clone(), landed.clone());
                        outbox.push(EditRequest {
                            key: landed.key.clone(),
                            expected_revision: landed.revision,
                            edit: next.clone(),
                        });
                        rest.push(next);
                    }
                    // What still waits is on the board too.
                    rest.extend(pending.follow.get(&id).into_iter().flatten().cloned());
                }
                None => {
                    let dropped = pending.follow.remove(&id).map_or(0, |follow| follow.len());
                    if dropped > 0 {
                        shared.notify(
                            "error",
                            format!("#{id}: {dropped} later edit(s) not sent, since the one before was refused"),
                            Some(id),
                        );
                    }
                }
            }
            // What Azure DevOps kept, or on a refusal what the work item was
            // before, with every edit still out laid over it again.
            let mut base = settled.or_else(|| first.map(|(_, before)| before))?;
            for edit in &rest {
                edit.apply(&mut base);
            }
            shared.board.write().expect("board").update(|data| {
                if let Some(relations) = relations {
                    data.graph.replace_relations_from(&base.key, relations);
                }
                if let Some(stored) = data.tickets.iter_mut().find(|t| t.key == base.key) {
                    *stored = base;
                }
            });
            None
        }
        SyncEvent::Commented(result) => {
            match *result {
                Ok(comment) => {
                    shared.notify(
                        "success",
                        format!("Commented on #{}", comment.ticket.id),
                        Some(comment.ticket.id),
                    );
                    reload(shared, database);
                }
                Err(rejection) => shared.notify(
                    "error",
                    format!(
                        "#{} comment not posted: {}",
                        rejection.key.id, rejection.message
                    ),
                    Some(rejection.key.id),
                ),
            }
            *signature = db::data_signature(database);
            None
        }
        SyncEvent::Created(result) => {
            match *result {
                Ok(created) => {
                    shared.notify(
                        "success",
                        format!(
                            "Created #{} {}",
                            created.ticket.key.id, created.ticket.title
                        ),
                        Some(created.ticket.key.id),
                    );
                    reload(shared, database);
                }
                Err(rejection) => shared.notify(
                    "error",
                    format!("Work item not created: {}", rejection.message),
                    None,
                ),
            }
            *signature = db::data_signature(database);
            None
        }
        other => Some(other),
    }
}

fn set_sync(shared: &Shared, state: &'static str, message: Option<String>) {
    let mut sync = shared.sync.lock().expect("sync status");
    sync.state = state;
    if state == "idle" {
        sync.last_synced_at = Some(Timestamp::now().to_rfc3339());
    }
    sync.message = message;
}

fn reload(shared: &Shared, database: &Path) {
    let me = shared.board.read().expect("board").data.me.clone();
    match SqliteTicketRepository::open_existing(database)
        .and_then(|repository| load(&repository, me))
    {
        Ok(mut loaded) => {
            loaded.blocked_tag.clone_from(&shared.settings.blocked_tag);
            shared.board.write().expect("board").replace(loaded);
        }
        Err(error) => shared.notify(
            "error",
            format!("Could not read the database: {error:#}"),
            None,
        ),
    }
}

fn handle_event(
    shared: &Shared,
    database: &Path,
    scheduler: &mut SyncScheduler,
    event: SyncEvent,
    signature: &mut u128,
    asked_details: &mut std::collections::HashSet<i64>,
    user_pull: &mut bool,
) {
    let now = Instant::now();
    match event {
        SyncEvent::DisplayName(name) => {
            shared.board.write().expect("board").update(|data| {
                if data.me.is_none() {
                    data.me = Some(name);
                }
            });
        }
        SyncEvent::Finished { outcome, pause, .. } => {
            let throttled = matches!(outcome, SyncOutcome::Throttled { .. });
            if !throttled {
                scheduler.finish(now);
            }
            let reported = std::mem::take(user_pull);
            match outcome {
                SyncOutcome::Pulled { count, .. } => {
                    reload(shared, database);
                    *signature = db::data_signature(database);
                    set_sync(shared, "idle", None);
                    if reported {
                        shared.notify("success", format!("Synced {count} changes"), None);
                    }
                }
                SyncOutcome::Unchanged => {
                    set_sync(shared, "idle", None);
                    if reported {
                        shared.notify("info", "Nothing changed", None);
                    }
                }
                SyncOutcome::Failed(error) => {
                    set_sync(shared, "failed", Some(error.clone()));
                    if reported {
                        shared.notify("error", format!("Sync failed: {error}"), None);
                    }
                }
                SyncOutcome::Throttled { retry_after } => {
                    let wait = retry_after.max(pause.unwrap_or_default());
                    scheduler.pause(now, wait);
                    set_sync(
                        shared,
                        "paused",
                        Some(format!("Azure DevOps asked for {}s", wait.as_secs())),
                    );
                }
            }
            if !throttled && let Some(wait) = pause {
                scheduler.pause(now, wait);
            }
        }
        SyncEvent::Details(outcome) => match *outcome {
            DetailsOutcome::Fetched(update) => {
                asked_details.remove(&update.key.id);
                *signature = db::data_signature(database);
                shared.board.write().expect("board").update(|data| {
                    if let Some(ticket) = data.tickets.iter_mut().find(|t| t.key == update.key) {
                        ticket.details_rev = update.revision;
                    }
                    data.graph.replace_details(&update.key, update.details);
                });
            }
            DetailsOutcome::Failed { key, message } => {
                shared.notify(
                    "error",
                    format!("#{} comments and history not read: {message}", key.id),
                    Some(key.id),
                );
            }
        },
        SyncEvent::Warning(message) => shared.notify("info", message, None),
        SyncEvent::CacheMissed(message) => {
            shared.notify("error", message, None);
            scheduler.schedule_now(now);
        }
        SyncEvent::Stopped => {
            scheduler.stop();
            set_sync(shared, "failed", Some("the sync worker stopped".into()));
        }
        _ => {}
    }
}

/// `<database>.hours.json`: the fixture time log a database may carry beside
/// it.
#[must_use]
pub fn hours_fixture_for(database: &Path) -> PathBuf {
    let mut name = database
        .file_name()
        .map_or_else(|| "tickets.sqlite3".into(), |name| name.to_os_string());
    name.push(".hours.json");
    database.with_file_name(name)
}

/// The path of the database the CLI would open, for messages.
#[must_use]
pub fn database_of(cli: &Cli) -> PathBuf {
    cli.database
        .clone()
        .unwrap_or_else(db::default_database_path)
}

#[cfg(test)]
mod tests;
