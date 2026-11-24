//! Everything the interactive run does, from claiming the terminal to
//! putting it back. `main` opens the database and hands over to `run`.

use std::collections::HashSet;
use std::env;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use clap::Parser;
use crossterm::event::{
    self, DisableBracketedPaste, DisableMouseCapture, EnableBracketedPaste, EnableMouseCapture,
    Event, KeyEventKind,
};
use crossterm::execute;
use crossterm::terminal::{EnterAlternateScreen, enable_raw_mode};
use serde_json::Value;
use ticket_tui::agent_context::{self, AgentContext};
use ticket_tui::agents::{self, AgentEvent, AgentHandle, AgentRequest, AgentSettings};
use ticket_tui::app::{
    App, AppAction, CopiedContent, DividerOrientation, NotificationLevel, PointerTarget, Snapshot,
    SyncTarget, TabId,
};
use ticket_tui::azure::AzureConfig;
use ticket_tui::cli::{self, Cli, resolve_me, resolve_refresh, resolve_stale_days};
use ticket_tui::db::{self, SqliteTicketRepository, default_database_path};
use ticket_tui::edit::{EditRejection, EditRequest, FieldEdit};
use ticket_tui::local::{self, LocalEvent, LocalHandle, LocalRequest};
use ticket_tui::markdown;
use ticket_tui::model::{GitJob, Run, RunResult, Ticket, TicketKey};
use ticket_tui::notify::{self, Notifier};
use ticket_tui::session;
use ticket_tui::sync::{
    self, AzureConnector, DetailsOutcome, PullOrigin, PulledExtras, ReparentRejection, SyncEvent,
    SyncHandle, SyncMode, SyncOutcome, SyncRequest, SyncScheduler,
};
use ticket_tui::timestamp::Timestamp;
use ticket_tui::ui::{ThemeChoice, chosen_theme, set_theme};
use ticket_tui::watch::{LIVE_RUNS_CADENCE, LogTarget, WatchEvent, WatchHandle, WatchRequest};
use url::Url;

mod desktop;
mod dispatch;
mod editor;
mod engines;
mod events;
mod pointer;
mod polling;

use desktop::*;
use dispatch::*;
use editor::*;
use engines::*;
use events::*;
use pointer::*;
use polling::*;

#[cfg(test)]
mod tests;

pub(super) fn run() -> Result<()> {
    // One file behind every run, read once the command line is parsed so that
    // --help and --version answer whatever state it is in. The flags and the
    // TICKET_TUI_* variables still win over it, and a file that will not
    // parse stops the TUI and every subcommand alike rather than starting
    // somewhere nobody asked for. The mid-run reload keeps reporting a broken
    // file in the footer instead.
    let cli = Cli::parse();
    let file = ticket_tui::config::load(&ticket_tui::config::default_path())?;
    let cli = cli.with_file_defaults(&file, |key| std::env::var(key).ok());
    // Every subcommand does its one thing and exits; only a bare invocation
    // opens the TUI.
    if let Some(command) = &cli.command {
        return cli::run(&cli, command);
    }
    let refresh = resolve_refresh(cli.refresh, std::env::var("TICKET_TUI_REFRESH").ok())?;
    let stale_days =
        resolve_stale_days(cli.stale_days, std::env::var("TICKET_TUI_STALE_DAYS").ok())?;
    let theme_choice = chosen_theme(
        cli.theme.as_deref(),
        std::env::var("TICKET_TUI_THEME").ok().as_deref(),
    )?;
    let database_path = cli.database.clone().unwrap_or_else(default_database_path);
    let mut repository = SqliteTicketRepository::open(&database_path)?;
    let schema_was_rebuilt = repository.schema_was_rebuilt();
    // Which project the database already holds, read before this run can write
    // over it.
    let stored_project = repository
        .meta(db::ORGANIZATION_KEY)?
        .zip(repository.meta(db::PROJECT_KEY)?);
    // An unresolved organization is not a reason to refuse to start: the TUI
    // browses the database offline and says why it cannot sync.
    let (config, offline_reason) = match AzureConfig::resolve(
        cli.org.clone(),
        cli.project.clone(),
        cli.code_project.clone(),
        cli.query.clone(),
        cli.team.clone(),
    ) {
        Ok(config) => (Some(config), None),
        Err(error) => (None, Some(format!("{error:#}"))),
    };

    let tickets = repository.load_all()?;
    let graph = repository.load_graph()?;
    let database_is_empty = tickets.is_empty();
    // A database filled from another project is browsed, never synced into: the
    // first pull would replace every row in it, and only `ticket-tui sync
    // --full` asks for that.
    let wrong_project = config.as_ref().and_then(|config| {
        project_mismatch(
            stored_project
                .as_ref()
                .map(|(organization, project)| (organization.as_str(), project.as_str())),
            config,
            database_is_empty,
        )
    });
    let offline_reason = wrong_project.clone().or(offline_reason);
    let mut app = App::new(tickets);
    app.work_items.set_workspace_graph(&mut app.shell, graph);
    app.work_items
        .set_state_catalog(repository.load_type_states()?);
    app.shell.set_repos(repository.load_repos()?);
    app.shell
        .set_workspace(local::workspace_root(cli.workspace.clone()));
    // Which repositories are cloned here decides what the Pull requests and
    // Pipelines tabs show, so it is read before the first frame — the cheap
    // read, one `git remote get-url` a directory — rather than a moment
    // after it.
    let clones = local::verified(app.shell.workspace(), app.shell.repos());
    app.shell.set_clones(clones);
    let (pipelines, runs) = (repository.load_pipelines()?, repository.load_runs()?);
    let shell = &app.shell;
    app.pipelines.set_pipelines(pipelines, runs, shell);
    let pull_requests = repository.load_pull_requests()?;
    let shell = &app.shell;
    app.pull_requests
        .set_pull_requests(pull_requests.clone(), shell);
    app.shell.set_pull_request_sources(
        pull_requests
            .iter()
            .map(|request| (request.id, request.source_ref.clone(), request.url.clone()))
            .collect(),
    );
    app.relate_repos(&pull_requests);
    app.work_items.set_identities(repository.load_identities()?);
    app.work_items
        .set_work_item_types(repository.load_work_item_types()?);
    app.work_items.set_classification_nodes(
        repository.load_classification_nodes()?,
        repository
            .meta(db::CLASSIFICATION_FETCHED_KEY)?
            .and_then(|raw| Timestamp::parse(&raw).ok()),
    );
    app.work_items.set_team_iterations(db::team_iterations(
        repository.meta(db::TEAM_ITERATION_KEY)?,
    ));
    app.shell.set_me(resolve_me(
        repository.meta(db::ME_DISPLAY_NAME_KEY)?,
        std::env::var("TICKET_TUI_ME").ok(),
    ));
    // After `me` is known, since the marks say which votes are mine.
    app.seed_pull_request_marks(&pull_requests);
    stamp_database(&mut app, &repository);
    app.shell.set_offline_reason(offline_reason.clone());
    let session_path = session::path_for(repository.path());
    // A run with no session yet opens on Mine — after `me` is known, so
    // `@me` matches — or, with a team, on its sprint; one that remembers a
    // query, an empty one included, reopens on that instead.
    let has_team = config
        .as_ref()
        .is_some_and(|config| !config.teams.is_empty());
    if session_path.exists() {
        match session::load(&session_path) {
            Ok(loaded) => app.restore_session(loaded),
            Err(error) => app
                .shell
                .set_error(format!("Could not load session: {error:#}")),
        }
    } else {
        let view = if has_team { "Current sprint" } else { "Mine" };
        app.work_items.open_on(&mut app.shell, view);
    }
    // The saved views live in the database, which the web board shares. A
    // database with none yet takes the session file's, once, so nobody loses
    // a view on upgrade.
    if repository
        .load_views()
        .map(|views| views.is_empty())
        .unwrap_or(false)
        && !app.work_items.session_views().is_empty()
    {
        let carried = app.work_items.session_views().to_vec();
        if let Err(error) = store_views(&repository, &carried, &[]) {
            app.shell
                .set_error(format!("Could not carry the views over: {error:#}"));
        }
    }
    app.work_items.set_stored_views(stored_views(&repository));
    // After the session, so a threshold asked for on this run beats the one
    // the last run left behind.
    if let Some(days) = stale_days {
        app.work_items.override_stale_days(days);
    }

    let interval = (refresh > 0).then(|| Duration::from_secs(refresh));
    // Where the rows come from, for the database overlay: the project, how
    // often it is pulled, and whatever narrows it.
    app.shell
        .set_sync_source(config.as_ref().map(|config| sync_source(config, refresh)));
    app.shell
        .set_sync_target(config.as_ref().map(|config| SyncTarget {
            organization: config.organization.clone(),
            project: config.project.clone(),
            code_project: config.code_project.clone(),
            teams: config.teams.clone(),
            refresh_seconds: refresh,
        }));
    let mut runtime = SyncRuntime {
        worker: None,
        scheduler: SyncScheduler::new(interval),
        config: config.clone(),
        offline_reason,
        details: DetailsEngine::default(),
        pipelines: None,
        watching_tab: false,
        watching_run: (None, None),
        watched_runs: Vec::new(),
        approvals_seen: None,
        local: LocalRuntime {
            worker: LocalHandle::spawn().ok(),
            // The workspace was read above; the thread's fuller read waits
            // for the Repos tab, a git command or `r`.
            scanned: Some(Instant::now()),
            ..LocalRuntime::default()
        },
        agents: AgentRuntime {
            worker: AgentHandle::spawn(
                agents::store_path(&database_path),
                Box::new(agents::herdr::HerdrCli::default()),
            )
            .ok(),
        },
    };
    // The sessions on file are checked against Herdr once, so a `w` on a
    // work item whose agent has since gone starts one rather than pointing
    // at an empty pane. Outside Herdr there is nothing to check against.
    if agents::herdr::inside_herdr()
        && let Some(worker) = runtime.agents.worker.as_ref()
    {
        let _ = worker.send(AgentRequest::Refresh);
    }
    // Held for the whole run, so a `ticket-tui serve` started beside this TUI
    // follows its pulls rather than pulling too. A lock another process holds
    // changes nothing here: the TUI pulls as it always has.
    let mut _sync_lock = None;
    if let Some(config) = config.filter(|_| wrong_project.is_none()) {
        _sync_lock = ticket_tui::serve::lock::SyncLock::take(&database_path)
            .ok()
            .flatten();
        runtime.worker = Some(SyncHandle::spawn(
            database_path.clone(),
            Box::new(AzureConnector::new(config.clone())),
        )?);
        runtime.pipelines = WatchHandle::spawn(config).ok();
        app.shell
            .set_watch_state(runtime.pipelines.as_ref().map(|_| {
                format!(
                    "idle · every {}s while showing",
                    LIVE_RUNS_CADENCE.as_secs()
                )
            }));
        app.shell.enable_sync();
        // The TUI opens from the database and the first pull runs behind it
        // straight away — even with the timer off, when the database was just
        // rebuilt or holds nothing to browse.
        let now = Instant::now();
        if interval.is_some() || schema_was_rebuilt || database_is_empty {
            runtime.scheduler.schedule_now(now);
        } else {
            runtime.scheduler.schedule_next(now);
        }
    } else if let Some(status) = offline_status(database_is_empty) {
        app.shell.set_status(status);
    }
    // Said last, because a database held by another project is a more specific
    // reason to be offline than having no organization at all.
    if let Some(message) = wrong_project {
        app.shell.set_error(message);
    }

    app.shell.set_launch_environment(
        agents::herdr::inside_herdr(),
        ticket_tui::config::default_path(),
    );
    // The theme is painted from the file last, so a file that cannot be read
    // is the newest thing in the footer when the screen first appears.
    let mut config_watch = ConfigWatch::new(ticket_tui::config::default_path(), theme_choice);
    config_watch.reload(&mut app, false);

    let mut context_publisher = AgentContextPublisher::new(repository.path());
    let result = run_terminal(
        &mut app,
        &mut repository,
        &mut runtime,
        &mut context_publisher,
        &mut config_watch,
    );
    let remove_context = context_publisher.remove();
    if let Err(error) = session::save(&session_path, &app.snapshot_session()) {
        eprintln!("warning: could not save session: {error:#}");
    }
    if let Err(error) = remove_context {
        if result.is_ok() {
            return Err(error.context("failed to remove agent context on exit"));
        }
        eprintln!("warning: could not remove agent context: {error:#}");
    }
    result
}

/// Records the database as it stands, so the watcher does not reload a file
/// our own worker just wrote.
fn stamp_database(app: &mut App, repository: &SqliteTicketRepository) {
    app.shell.configure_database(
        repository.path().to_path_buf(),
        db::data_signature(repository.path()),
    );
}

/// What a run without a configured organization opens with. A database
/// with something in it opens with nothing: the footer already says
/// `Offline`, and a notification saying it again with a tick reads as news.
/// An empty one says how to fill it.
fn offline_status(database_is_empty: bool) -> Option<String> {
    database_is_empty.then(|| {
        format!(
            "Database is empty and offline; set devops.org and devops.project in {}, or run `ticket-tui sync --org ORG --project PROJECT` to pull work items",
            ticket_tui::config::default_path().display()
        )
    })
}

/// Why the resolved project must not sync into this database, if it must not.
/// A database another project filled would be emptied by the first pull, so
/// the run browses it offline instead; `ticket-tui sync --full` is how a
/// database is deliberately pointed at another project. A database with
/// nothing in it, or one from before this was recorded, adopts whatever the
/// next pull brings.
fn project_mismatch(
    stored: Option<(&str, &str)>,
    config: &AzureConfig,
    database_is_empty: bool,
) -> Option<String> {
    let (organization, project) = stored?;
    if database_is_empty || (organization == config.organization && project == config.project) {
        return None;
    }
    Some(format!(
        "Database holds {organization}/{project}; pass --database for another project or run `ticket-tui sync --full` to replace it"
    ))
}

/// What the database overlay says about where the rows come from: the project,
/// the timer, and the condition narrowing the project when one is configured.
fn sync_source(config: &AzureConfig, refresh: u64) -> String {
    let timer = if refresh > 0 {
        format!("every {refresh}s")
    } else {
        "on request".to_owned()
    };
    let mut source = format!("{}/{} {timer}", config.organization, config.project);
    // Said only when the code is somewhere else: one project in one place is
    // what the line has always meant.
    if config.code_project != config.project {
        source.push_str(&format!(" · code {}", config.code_project));
    }
    if let Some(scope) = &config.scope {
        source.push_str(&format!(" · scope ({scope})"));
    }
    if !config.teams.is_empty() {
        source.push_str(&format!(" · team {}", config.teams.join(", ")));
    }
    source
}

/// Runs `body` with the terminal handed back to the shell, and takes it back
/// however `body` went. The caller repaints: [`handle_action`] says so on the
/// way out, because ratatui's idea of what is on screen died with the frame
/// the editor drew over.
fn released_terminal<T>(body: impl FnOnce() -> T) -> T {
    release_terminal();
    let outcome = body();
    if let Err(error) = claim_terminal() {
        // Nothing can be reported through a TUI that is not there, so this
        // goes where the editor's own output went.
        eprintln!("ticket-tui could not take the terminal back: {error:#}");
    }
    outcome
}

struct TerminalRestore;

impl Drop for TerminalRestore {
    fn drop(&mut self) {
        release_terminal();
    }
}

/// Puts the terminal back the way the TUI found it: the pointer shape, then
/// the input features, then raw mode and the alternate screen. The end of a
/// run and the editor hand-off both leave this way, so what the editor gets is
/// exactly what the shell gets.
fn release_terminal() {
    let _ = write_mouse_pointer_shape(&mut io::stdout(), MousePointerShape::Default);
    let _ = execute!(io::stdout(), DisableBracketedPaste, DisableMouseCapture);
    ratatui::restore();
}

/// Takes the terminal back after [`release_terminal`] gave it away, in the
/// same order `ratatui::init` and the TUI's own startup take it.
fn claim_terminal() -> Result<()> {
    enable_raw_mode().context("failed to take raw mode back")?;
    execute!(io::stdout(), EnterAlternateScreen).context("failed to take the screen back")?;
    enable_terminal_input()
}

/// Turns on the input the TUI reads beyond the keyboard. Raw mode and the
/// alternate screen are already taken by the time this is called.
fn enable_terminal_input() -> Result<()> {
    execute!(io::stdout(), EnableMouseCapture, EnableBracketedPaste)
        .context("failed to enable terminal input features")
}
