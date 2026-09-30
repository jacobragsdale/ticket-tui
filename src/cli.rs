//! The command line: the flags every run takes, and the three subcommands
//! that serve the TUI from a shell — `sync` fills its database, `status`
//! prints its tab badges, and `agent` is its `w` launch without the screen.
//!
//! A bare invocation still opens the TUI, which is what `ticket-tui` has
//! always been. Reading and changing Azure DevOps from a script or an agent is
//! agent-cli's `ado` domain, which reads the service live rather than this
//! database.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use clap::{Parser, Subcommand, ValueHint};
use serde::Serialize;

use crate::agents;
use crate::azure::AzureConfig;
use crate::config::Config;
use crate::db::{self, SqliteTicketRepository, default_database_path};
use crate::local;
use crate::model::{Repo, Ticket, same_text};
use crate::status;
use crate::sync::{self, AzureConnector, SyncMode, SyncOutcome};
use crate::timestamp::Timestamp;

#[derive(Debug, Parser)]
#[command(version, about)]
pub struct Cli {
    /// SQLite database to open instead of the platform data-directory default
    #[arg(long, global = true, value_name = "PATH", value_hint = ValueHint::FilePath)]
    pub database: Option<PathBuf>,
    /// Azure DevOps organization (slug or URL); defaults to TICKET_TUI_ORG,
    /// then config.toml, then `az devops configure`
    #[arg(long, global = true, value_name = "ORG")]
    pub org: Option<String>,
    /// Azure DevOps project the work items live in; defaults to
    /// TICKET_TUI_PROJECT, then config.toml, then `az devops configure`
    #[arg(long, global = true, value_name = "PROJECT")]
    pub project: Option<String>,
    /// Azure DevOps project the repositories, pull requests and pipelines live
    /// in; defaults to TICKET_TUI_CODE_PROJECT, then config.toml, then
    /// whatever --project settled on
    #[arg(long, global = true, value_name = "PROJECT")]
    pub code_project: Option<String>,
    /// Seconds between background pulls from Azure DevOps, 0 to turn the timer
    /// off; defaults to TICKET_TUI_REFRESH or 60
    #[arg(long, global = true, value_name = "SECONDS")]
    pub refresh: Option<u64>,
    /// Extra WIQL condition ANDed into every pull, narrowing a large project;
    /// defaults to TICKET_TUI_QUERY, then config.toml. Write it before the
    /// subcommand
    #[arg(long, value_name = "WIQL")]
    pub query: Option<String>,
    /// A team whose slice of the project to work in, repeatable: their areas
    /// narrow every pull, their members fill the assignee picker, and their
    /// sprints are what `@current` means; defaults to TICKET_TUI_TEAM (comma
    /// separated), then config.toml
    #[arg(long, global = true, value_name = "TEAM", value_delimiter = ',')]
    pub team: Vec<String>,
    /// Days a work item may sit untouched before the details pane's Changed
    /// line flags it as stale; defaults to TICKET_TUI_STALE_DAYS, then
    /// whatever the session remembers, then 14
    #[arg(long, global = true, value_name = "DAYS")]
    pub stale_days: Option<u16>,
    /// Colour theme: terminal, terminal-light, mono, or custom (the palette in
    /// config.toml); defaults to TICKET_TUI_THEME, then what config.toml says
    #[arg(long, value_name = "NAME")]
    pub theme: Option<String>,
    /// Directory the Repos tab looks for clones in and makes new ones under;
    /// defaults to TICKET_TUI_WORKSPACE, then config.toml, then ~/dev
    #[arg(long, global = true, value_name = "PATH", value_hint = ValueHint::DirPath)]
    pub workspace: Option<PathBuf>,
    #[command(subcommand)]
    pub command: Option<Command>,
}

impl Cli {
    /// What `config.toml` says, for everything the flags and the environment
    /// left unsaid: flag, then `TICKET_TUI_*`, then the file, and whatever
    /// none of the three name is left for the Azure CLI to answer. `env` is
    /// handed in rather than read here, so the order can be tested without an
    /// environment to set.
    #[must_use]
    pub fn with_file_defaults(
        mut self,
        file: &Config,
        env: impl Fn(&str) -> Option<String>,
    ) -> Self {
        let variable = |key: &str| {
            env(key)
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty())
        };
        let settled = |flag: Option<String>, key: &str, file: Option<&String>| {
            flag.or_else(|| variable(key)).or_else(|| file.cloned())
        };
        self.org = settled(self.org, "TICKET_TUI_ORG", file.devops.org.as_ref());
        self.project = settled(
            self.project,
            "TICKET_TUI_PROJECT",
            file.devops.project.as_ref(),
        );
        self.code_project = settled(
            self.code_project,
            "TICKET_TUI_CODE_PROJECT",
            file.devops.code_project.as_ref(),
        );
        self.query = settled(self.query, "TICKET_TUI_QUERY", file.devops.query.as_ref());
        if self.team.is_empty() {
            self.team = match variable("TICKET_TUI_TEAM") {
                Some(teams) => teams.split(',').map(str::to_owned).collect(),
                None => file.devops.team.clone(),
            };
        }
        self.workspace = self
            .workspace
            .or_else(|| variable("TICKET_TUI_WORKSPACE").map(PathBuf::from))
            .or_else(|| file.devops.workspace.clone());
        self
    }
}

/// One thing to do and then exit. The flags above still apply: all of them but
/// `--query` and `--theme` may be written either side of the subcommand, and
/// what none of them says `config.toml` answers for.
#[derive(Clone, Debug, Subcommand)]
pub enum Command {
    /// Pull work items from Azure DevOps into the database and exit
    Sync {
        /// Replace every stored work item rather than pulling only what has
        /// changed since the last pull
        #[arg(long)]
        full: bool,
    },
    /// Print the tab badges as one line, for a status bar or a shell prompt
    Status {
        /// Print every figure as a JSON object, zeros and all, rather than as
        /// the line
        #[arg(long)]
        json: bool,
    },
    /// Launch a coding agent on a work item in Herdr, print the prompt for
    /// one, or list the agents on file
    #[command(subcommand)]
    Agent(AgentCommand),
}

/// `w` without the TUI: the same launch, from a shell inside a Herdr pane.
#[derive(Clone, Debug, Subcommand)]
pub enum AgentCommand {
    /// Launch an agent on a work item in a Herdr pane, or return to the one
    /// already on it
    Launch {
        /// The work item
        id: i64,
        /// The repository, by name; left out, the one the work item is
        /// linked to
        #[arg(long, value_name = "NAME")]
        repo: Option<String>,
        /// The Herdr workspace; left out, what config.toml routes the
        /// repository to. (`--workspace` is the clone root, as everywhere.)
        #[arg(long, value_name = "NAME")]
        herdr_workspace: Option<String>,
        /// `copilot` or `cursor`; left out, config.toml's default
        #[arg(long, value_name = "KIND")]
        provider: Option<String>,
        /// Start another agent beside the one already on the work item
        #[arg(long)]
        new: bool,
        /// A line for the agent from you, carried in the handoff
        #[arg(long, value_name = "TEXT")]
        note: Option<String>,
        /// Print the outcome as a JSON object rather than as lines
        #[arg(long)]
        json: bool,
    },
    /// Write the handoff for a work item and print the opening prompt, for
    /// a terminal you already have open
    Prompt {
        /// The work item
        id: i64,
        /// The repository, by name; left out, the one the work item is linked to
        #[arg(long, value_name = "NAME")]
        repo: Option<String>,
        /// A line for the agent from you, carried in the handoff
        #[arg(long, value_name = "TEXT")]
        note: Option<String>,
    },
    /// Print the agent sessions on file
    List {
        /// Print the rows as a JSON array rather than as a table
        #[arg(long)]
        json: bool,
    },
}

/// Runs one subcommand to completion and prints what it did. Everything it
/// reports goes to standard output; a failure comes back as an error, which
/// the caller prints and exits non-zero on.
pub fn run(cli: &Cli, command: &Command) -> Result<()> {
    let database = cli.database.clone().unwrap_or_else(default_database_path);
    match command {
        Command::Sync { full } => run_sync(cli, database, *full),
        Command::Status { json } => run_status(cli, &database, *json),
        Command::Agent(command) => run_agent(cli, &database, command),
    }
}

/// One agent session as `agent list --json` prints it.
#[derive(Debug, Serialize)]
struct AgentSessionJson<'a> {
    id: &'a str,
    work_item: i64,
    organization: &'a str,
    project: &'a str,
    repo: &'a str,
    provider: &'static str,
    workspace: &'a str,
    workspace_id: Option<&'a str>,
    tab_id: Option<&'a str>,
    pane_id: Option<&'a str>,
    agent: Option<&'a str>,
    workdir: String,
    branch: &'a str,
    checkout: &'static str,
    complete: bool,
    context: Option<String>,
    started_at: &'a str,
}

impl<'a> AgentSessionJson<'a> {
    fn of(session: &'a agents::AgentSession) -> Self {
        Self {
            id: &session.id,
            work_item: session.work_item,
            organization: &session.organization,
            project: &session.project,
            repo: &session.repo_name,
            provider: session.provider.kind(),
            workspace: &session.workspace,
            workspace_id: session.workspace_id.as_deref(),
            tab_id: session.tab_id.as_deref(),
            pane_id: session.pane_id.as_deref(),
            agent: session.agent_name.as_deref(),
            workdir: session.workdir.display().to_string(),
            branch: &session.branch,
            checkout: session.policy.as_str(),
            complete: session.is_complete(),
            context: session
                .context_path
                .as_ref()
                .map(|path| path.display().to_string()),
            started_at: &session.started_at,
        }
    }
}

fn run_agent(cli: &Cli, database: &Path, command: &AgentCommand) -> Result<()> {
    match command {
        AgentCommand::List { json } => {
            let store = agents::SessionStore::load(&agents::store_path(database))?;
            if *json {
                emit(&to_json(
                    &store
                        .sessions
                        .iter()
                        .map(AgentSessionJson::of)
                        .collect::<Vec<_>>(),
                )?);
            } else if store.sessions.is_empty() {
                emit("no agent sessions on file");
            } else {
                emit(&columns(
                    &store
                        .sessions
                        .iter()
                        .map(|session| {
                            vec![
                                format!("#{}", session.work_item),
                                session.provider.label().to_owned(),
                                format!("{} \u{203a} {}", session.workspace, session.repo_name),
                                session.branch.clone(),
                                session.pane_id.clone().unwrap_or_default(),
                                if session.is_complete() {
                                    "live".to_owned()
                                } else {
                                    "unfinished".to_owned()
                                },
                            ]
                        })
                        .collect::<Vec<_>>(),
                ));
            }
            Ok(())
        }
        AgentCommand::Prompt { id, repo, note } => {
            let plan = agent_plan(
                cli,
                database,
                *id,
                repo.as_deref(),
                None,
                None,
                false,
                note.clone(),
                false,
            )?;
            let (prompt, context) = agents::prompt_only(&plan).map_err(|failure| {
                anyhow::anyhow!(
                    "#{id}: {} failed: {:#}",
                    failure.stage.label(),
                    failure.error
                )
            })?;
            eprintln!("context: {}", context.display());
            emit(&prompt);
            Ok(())
        }
        AgentCommand::Launch {
            id,
            repo,
            herdr_workspace,
            provider,
            new,
            note,
            json,
        } => {
            if !agents::herdr::inside_herdr() {
                bail!(
                    "not inside Herdr: run this in a Herdr pane, where HERDR_ENV=1, or use `ticket-tui agent prompt {id}`"
                );
            }
            let plan = agent_plan(
                cli,
                database,
                *id,
                repo.as_deref(),
                herdr_workspace.as_deref(),
                provider.as_deref(),
                *new,
                note.clone(),
                true,
            )?;
            let herdr = agents::herdr::Herdr::new(Box::new(agents::herdr::HerdrCli::default()));
            let mut store = agents::SessionStore::load(&agents::store_path(database))?;
            if !new
                && let Some(session) = store
                    .sessions
                    .iter()
                    .rev()
                    .find(|held| {
                        held.is_complete()
                            && held.work_item == *id
                            && held.organization == plan.ticket.organization
                    })
                    .cloned()
            {
                match agents::return_to(&herdr, &mut store, &session.id) {
                    Ok(_) => {
                        if *json {
                            emit(&to_json(&AgentSessionJson::of(&session))?);
                        } else {
                            emit(&format!(
                                "back to the {} agent on #{id} in {} \u{203a} {} (pane {})",
                                session.provider.label(),
                                session.workspace,
                                session.repo_name,
                                session.pane_id.as_deref().unwrap_or("?")
                            ));
                        }
                        return Ok(());
                    }
                    Err(agents::Returned::Stale { reason, .. }) => {
                        eprintln!("the agent on #{id} is gone ({reason}); launching another");
                    }
                    Err(agents::Returned::Failed(error)) => return Err(error),
                }
            }
            match agents::launch(&herdr, &mut store, &plan) {
                Ok((session, note)) => {
                    if *json {
                        emit(&to_json(&AgentSessionJson::of(&session))?);
                    } else {
                        emit(&format!(
                            "{} on #{id} in {} \u{203a} {} (pane {}) \u{2014} {note}",
                            session.provider.label(),
                            session.workspace,
                            session.repo_name,
                            session.pane_id.as_deref().unwrap_or("?")
                        ));
                    }
                    Ok(())
                }
                Err(failure) => {
                    let resume = if failure.session.is_some() {
                        "; run it again to carry on from there"
                    } else {
                        ""
                    };
                    bail!(
                        "#{id}: {} failed: {:#}{resume}",
                        failure.stage.label(),
                        failure.error
                    )
                }
            }
        }
    }
}

/// The plan `agent launch` and `agent prompt` hand over: the work item off
/// the database, the repository named or linked, and the routing and provider
/// the file settles when the flags do not.
#[allow(clippy::too_many_arguments)]
fn agent_plan(
    cli: &Cli,
    database: &Path,
    id: i64,
    repo: Option<&str>,
    workspace: Option<&str>,
    provider: Option<&str>,
    force_new: bool,
    note: Option<String>,
    for_launch: bool,
) -> Result<agents::LaunchPlan> {
    let settings =
        agents::AgentSettings::from_config(&crate::config::load(&crate::config::default_path())?);
    let repository = open_database(database)?;
    let ticket = find_work_item(&repository, database, id)?;
    let graph = repository.load_graph()?;
    let tickets = repository.load_all()?;
    let repos = repository.load_repos()?;
    let pull_requests = repository.load_pull_requests()?;
    let artifacts = graph.artifacts_for(&ticket.key);
    let target = match repo {
        Some(name) => repos
            .iter()
            .find(|held| same_text(&held.name, name))
            .cloned()
            .with_context(|| format!("no repository called {name} is in the database"))?,
        None => {
            let linked = agents::linked_repositories(&artifacts);
            let candidates: Vec<&Repo> = repos
                .iter()
                .filter(|held| linked.contains(&held.id) && !held.is_disabled)
                .collect();
            match candidates.as_slice() {
                [one] => (*one).clone(),
                [] => bail!("#{id} is linked to no repository; pass --repo"),
                several => bail!(
                    "#{id} is linked to {} repositories: {}; pass --repo",
                    several.len(),
                    several
                        .iter()
                        .map(|held| held.name.as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                ),
            }
        }
    };
    // Only a launch needs somewhere in Herdr to go; a prompt for the
    // clipboard names no workspace at all.
    let workspace = match (workspace, for_launch) {
        (Some(name), _) => name.to_owned(),
        (None, false) => String::new(),
        (None, true) => settings
            .herdr
            .workspace_for(&target.name)
            .map(str::to_owned)
            .with_context(|| {
                format!(
                    "config.toml routes {} to no Herdr workspace; pass --herdr-workspace, add it under [[herdr.workspaces]], or set herdr.unmapped_workspace",
                    target.name
                )
            })?,
    };
    let provider = match provider {
        Some(word) => agents::Provider::parse(word)
            .with_context(|| format!("{word} is not a provider; it is one of copilot, cursor"))?,
        None => settings.default,
    };
    let config = AzureConfig::resolve(
        cli.org.clone(),
        cli.project.clone(),
        cli.code_project.clone(),
        cli.query.clone(),
        cli.team.clone(),
    )?;
    let repo_name = |repo_id: &str| {
        repos
            .iter()
            .find(|held| held.id == repo_id)
            .map_or_else(|| repo_id.to_owned(), |held| held.name.clone())
    };
    let (linked_branch, pull_request) = agents::repository_links(&artifacts, &target.id, &|pr| {
        pull_requests
            .iter()
            .find(|held| held.id == pr)
            .map(|held| (held.status, held.source_ref.clone(), held.url.clone()))
    });
    let brief = agents::TicketBrief::from_graph(
        &ticket,
        &graph,
        &|key| {
            tickets
                .iter()
                .find(|held| held.key == *key)
                .map(|relative| agents::RelatedBrief {
                    id: relative.key.id,
                    work_item_type: relative.work_item_type.clone(),
                    title: relative.title.clone(),
                    state: relative.state.clone(),
                })
        },
        &repo_name,
        &|pr| {
            pull_requests
                .iter()
                .find(|held| held.id == pr)
                .map(|held| (held.title.clone(), held.status.as_str().to_owned()))
        },
    );
    Ok(agents::LaunchPlan {
        ticket: brief,
        repo: agents::RepoBrief {
            id: target.id.clone(),
            name: target.name.clone(),
            remote_url: target.remote_url.clone(),
            ssh_url: target.ssh_url.clone(),
            web_url: target.web_url.clone(),
            default_branch: target.default_branch.clone(),
        },
        linked_branch,
        pull_request,
        provider,
        args: settings.args_for(provider).to_vec(),
        policy: settings.policy,
        workspace,
        workspace_root: local::workspace_root(cli.workspace.clone()),
        path_override: settings.herdr.path_for(&target.name).map(Path::to_path_buf),
        invocation: agents::Invocation {
            organization: config.organization,
            project: config.project,
            code_project: config.code_project,
        },
        handoff_dir: database
            .parent()
            .map_or_else(|| PathBuf::from("handoffs"), |dir| dir.join("handoffs")),
        force_new,
        note,
        prompt: None,
    })
}

/// The tab badges on one line, from SQLite and the context file beside it and
/// nothing else. It prints nothing when there is nothing to say, so a shell
/// prompt can call it every time it draws.
fn run_status(cli: &Cli, database: &Path, json: bool) -> Result<()> {
    let repository = open_database(database)?;
    let me = resolve_me(
        repository.meta(db::ME_DISPLAY_NAME_KEY)?,
        std::env::var("TICKET_TUI_ME").ok(),
    );
    let asked = resolve_stale_days(cli.stale_days, std::env::var("TICKET_TUI_STALE_DAYS").ok())?;
    let clones = verified_clones(cli, &repository)?;
    let status = status::collect(
        &repository,
        &clones,
        me.as_deref(),
        status::stale_days(asked, database),
        resolve_refresh(cli.refresh, std::env::var("TICKET_TUI_REFRESH").ok())?,
        Timestamp::now(),
    )?;
    if let Some(line) = status::report(&status, json)? {
        emit(&line);
    }
    Ok(())
}

/// Who `@me` is: the display name the last sync recorded, overridden by
/// `TICKET_TUI_ME` for anyone whose profile name differs from the name their
/// work items are assigned to. Blank values count as unset.
#[must_use]
pub fn resolve_me(stored: Option<String>, env: Option<String>) -> Option<String> {
    [env, stored]
        .into_iter()
        .flatten()
        .map(|name| name.trim().to_owned())
        .find(|name| !name.is_empty())
}

/// How often the background pull runs when nothing says otherwise.
pub const DEFAULT_REFRESH_SECONDS: u64 = 60;

/// How often the background pull runs: `--refresh`, then `TICKET_TUI_REFRESH`,
/// then a minute. A variable that is not a number of seconds is a startup
/// error rather than a silent fall back to the default, because a typo there
/// would otherwise change how often the TUI reaches Azure DevOps and say
/// nothing about it. `status` reads it the same way, so the age it calls stale
/// is the age this run calls stale.
pub fn resolve_refresh(flag: Option<u64>, env: Option<String>) -> Result<u64> {
    if let Some(seconds) = flag {
        return Ok(seconds);
    }
    let Some(raw) = env else {
        return Ok(DEFAULT_REFRESH_SECONDS);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(DEFAULT_REFRESH_SECONDS);
    }
    trimmed
        .parse()
        .with_context(|| format!("TICKET_TUI_REFRESH is not a number of seconds: {trimmed}"))
}

/// How long a work item may sit untouched before the details pane flags it:
/// `--stale-days`, then `TICKET_TUI_STALE_DAYS`, and `None` when neither was
/// given, which leaves whatever the session remembers standing. A variable
/// that is not a number of days is a startup error naming it, the way
/// `TICKET_TUI_REFRESH` is: a typo there would otherwise change which rows are
/// flagged and say nothing about it.
pub fn resolve_stale_days(flag: Option<u16>, env: Option<String>) -> Result<Option<u16>> {
    if let Some(days) = flag {
        return Ok(Some(days));
    }
    let Some(raw) = env else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    trimmed
        .parse()
        .map(Some)
        .with_context(|| format!("TICKET_TUI_STALE_DAYS is not a number of days: {trimmed}"))
}

/// One pull, run to completion, reporting what moved. The database is opened
/// here first so a file that does not exist yet is created and given its
/// schema; the pull itself takes its own connection.
fn run_sync(cli: &Cli, database: PathBuf, full: bool) -> Result<()> {
    let config = AzureConfig::resolve(
        cli.org.clone(),
        cli.project.clone(),
        cli.code_project.clone(),
        cli.query.clone(),
        cli.team.clone(),
    )?;
    let repository = SqliteTicketRepository::open(&database)?;
    guard_stored_project(
        repository
            .meta(db::ORGANIZATION_KEY)?
            .zip(repository.meta(db::PROJECT_KEY)?),
        &config,
        full,
    )?;
    drop(repository);
    let outcome = sync::pull_once(
        database,
        Box::new(AzureConnector::new(config.clone())),
        full,
    );
    emit(&sync_report(&outcome, &config)?);
    Ok(())
}

/// Refuses to pull into a database another project filled, unless the pull is
/// the full one that replaces every row: an incremental pull would leave two
/// projects' work items side by side, and a full pull is how a database is
/// deliberately pointed somewhere else. It is the guard the TUI puts on the
/// database it opens, made to hold for a pull with no TUI behind it. A database
/// from before the project was recorded adopts whatever pulls it.
fn guard_stored_project(
    stored: Option<(String, String)>,
    config: &AzureConfig,
    full: bool,
) -> Result<()> {
    let Some((organization, project)) = stored else {
        return Ok(());
    };
    if full || (organization == config.organization && project == config.project) {
        return Ok(());
    }
    bail!(
        "database holds {organization}/{project}; pass --database for another project or --full to replace it"
    )
}

/// What one pull says for itself. A pull that reached Azure DevOps and found
/// nothing is not a failure and does not read like one; anything that stopped
/// it is an error, so the exit status says so too.
fn sync_report(outcome: &SyncOutcome, config: &AzureConfig) -> Result<String> {
    let summary = match outcome {
        SyncOutcome::Pulled {
            mode,
            count,
            snapshot,
        } => sync::pull_summary(*mode, *count, sync::PulledExtras::of(snapshot)),
        SyncOutcome::Unchanged => {
            sync::pull_summary(SyncMode::Incremental, 0, sync::PulledExtras::default())
        }
        SyncOutcome::Failed(message) => bail!("{message}"),
        SyncOutcome::Throttled { retry_after } => bail!(
            "Azure DevOps is throttling requests; try again in {}s",
            retry_after.as_secs()
        ),
    };
    Ok(format!(
        "{summary} from {}/{}",
        config.organization, config.project
    ))
}

fn find_work_item(repository: &SqliteTicketRepository, database: &Path, id: i64) -> Result<Ticket> {
    repository
        .load_all()?
        .into_iter()
        .find(|ticket| ticket.key.id == id)
        .with_context(|| {
            format!(
                "work item {id} is not in {}; run `ticket-tui sync`",
                database.display()
            )
        })
}

/// The database `status` and `agent` read. It is opened without touching its
/// schema: a one-shot read has no business rebuilding — and so emptying — a
/// file a running TUI owns. A file that is not there is said so plainly rather
/// than created empty and reported as a project with no work in it.
fn open_database(database: &Path) -> Result<SqliteTicketRepository> {
    if !database.exists() {
        bail!(
            "no database at {}; run `ticket-tui sync` to pull one",
            database.display()
        );
    }
    SqliteTicketRepository::open_existing(database)
}

fn to_json(value: &impl Serialize) -> Result<String> {
    serde_json::to_string_pretty(value).context("failed to write the agent sessions as JSON")
}

/// The repositories with a verified clone in the workspace, which is what the
/// Pull requests and Pipelines tabs are narrowed to and so what `status` is
/// narrowed to: one `git remote get-url` a directory, and no network.
fn verified_clones(cli: &Cli, repository: &SqliteTicketRepository) -> Result<HashSet<String>> {
    Ok(local::verified(
        local::workspace_root(cli.workspace.clone()).as_deref(),
        &repository.load_repos()?,
    ))
}

/// Pads every column but the last, which is the title.
fn columns(cells: &[Vec<String>]) -> String {
    let width = cells.first().map_or(0, Vec::len);
    let mut widths = vec![0usize; width];
    for row in cells {
        for (width, cell) in widths.iter_mut().zip(row) {
            *width = (*width).max(cell.chars().count());
        }
    }
    cells
        .iter()
        .map(|row| {
            let mut line = String::new();
            for (index, cell) in row.iter().enumerate() {
                if index + 1 == row.len() {
                    line.push_str(cell);
                } else {
                    line.push_str(cell);
                    line.push_str(&" ".repeat(widths[index] - cell.chars().count() + 2));
                }
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn emit(text: &str) {
    use std::io::Write;
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{}", printable(text));
}

/// `text` without the control characters a terminal would act on, keeping
/// only newlines and tabs. A description can carry `&#27;`, which decodes to a
/// real escape, and printed as it is that could set the clipboard or retitle
/// the window.
fn printable(text: &str) -> String {
    text.chars()
        .filter(|&c| !c.is_control() || c == '\n' || c == '\t')
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn config() -> AzureConfig {
        AzureConfig {
            organization: "demo".into(),
            project: "atlas".into(),
            code_project: "atlas".into(),
            scope: None,
            teams: Vec::new(),
        }
    }

    #[test]
    fn the_environment_overrides_the_display_name_recorded_by_the_last_sync() {
        assert_eq!(
            resolve_me(Some("Jacob Ragsdale".into()), None).as_deref(),
            Some("Jacob Ragsdale")
        );
        assert_eq!(
            resolve_me(Some("Jacob Ragsdale".into()), Some("  Avery Chen ".into())).as_deref(),
            Some("Avery Chen"),
            "TICKET_TUI_ME wins over the cached profile name"
        );
        assert_eq!(
            resolve_me(Some("Jacob Ragsdale".into()), Some("   ".into())).as_deref(),
            Some("Jacob Ragsdale"),
            "a blank override is not an override"
        );
        assert_eq!(
            resolve_me(None, Some("Avery Chen".into())).as_deref(),
            Some("Avery Chen")
        );
        assert_eq!(resolve_me(None, None), None);
        assert_eq!(resolve_me(Some(String::new()), None), None);
    }

    #[test]
    fn a_bare_invocation_opens_the_tui_and_the_flags_around_it_reach_every_subcommand() {
        let bare = Cli::parse_from(["ticket-tui"]);
        assert!(bare.command.is_none(), "a bare run still opens the TUI");

        let flagged = Cli::parse_from(["ticket-tui", "--refresh", "300"]);
        assert!(flagged.command.is_none());
        assert_eq!(flagged.refresh, Some(300));

        let after = Cli::try_parse_from(["ticket-tui", "status", "--stale-days", "3"])
            .expect("--stale-days may follow the subcommand");
        assert_eq!(after.stale_days, Some(3));
        assert!(matches!(
            after.command,
            Some(Command::Status { json: false })
        ));

        let before = Cli::parse_from([
            "ticket-tui",
            "--database",
            "tickets.sqlite3",
            "--org",
            "demo",
            "--project",
            "atlas",
            "sync",
            "--full",
        ]);
        assert_eq!(
            before.database.as_deref(),
            Some(Path::new("tickets.sqlite3"))
        );
        assert_eq!(before.org.as_deref(), Some("demo"));
        assert_eq!(before.project.as_deref(), Some("atlas"));
        assert!(matches!(before.command, Some(Command::Sync { full: true })));

        let after = Cli::parse_from([
            "ticket-tui",
            "sync",
            "--database",
            "tickets.sqlite3",
            "--org",
            "demo",
        ]);
        assert_eq!(
            after.database.as_deref(),
            Some(Path::new("tickets.sqlite3")),
            "the global flags may be written after the subcommand too"
        );
        assert_eq!(after.org.as_deref(), Some("demo"));
        assert!(matches!(after.command, Some(Command::Sync { full: false })));
    }

    #[test]
    fn the_file_answers_for_what_no_flag_and_no_variable_did() {
        let file = crate::config::parse(
            "[devops]\norg = \"file-org\"\nproject = \"ISTO\"\ncode_project = \"Fiquants\"\n\
             query = \"[System.Id] > 1\"\nworkspace = \"/srv/code\"\n",
        )
        .unwrap();
        let env = |key: &str| match key {
            "TICKET_TUI_PROJECT" => Some("env-project".to_owned()),
            "TICKET_TUI_CODE_PROJECT" => Some("env-code".to_owned()),
            "TICKET_TUI_QUERY" => Some("env query".to_owned()),
            "TICKET_TUI_WORKSPACE" => Some("/env/code".to_owned()),
            "TICKET_TUI_TEAM" => Some("Payments,Platform".to_owned()),
            _ => None,
        };

        // The flag wins over the variable, which wins over the file.
        let flagged = Cli::parse_from([
            "ticket-tui",
            "--org",
            "flag-org",
            "--query",
            "flag query",
            "--workspace",
            "/flag/code",
        ])
        .with_file_defaults(&file, env);
        assert_eq!(flagged.org.as_deref(), Some("flag-org"));
        assert_eq!(flagged.query.as_deref(), Some("flag query"));
        assert_eq!(flagged.workspace.as_deref(), Some(Path::new("/flag/code")));
        assert_eq!(flagged.project.as_deref(), Some("env-project"));
        assert_eq!(flagged.code_project.as_deref(), Some("env-code"));
        assert_eq!(
            flagged.team,
            vec!["Payments", "Platform"],
            "the variable lists teams with commas"
        );
        let two_flags = Cli::parse_from(["ticket-tui", "--team", "A", "--team", "B"])
            .with_file_defaults(&file, env);
        assert_eq!(two_flags.team, vec!["A", "B"], "the flag repeats");

        // With neither flag nor variable, every one of them comes from the file.
        let from_file = Cli::parse_from(["ticket-tui"]).with_file_defaults(&file, |_| None);
        assert_eq!(from_file.org.as_deref(), Some("file-org"));
        assert_eq!(from_file.project.as_deref(), Some("ISTO"));
        assert_eq!(from_file.code_project.as_deref(), Some("Fiquants"));
        assert_eq!(from_file.query.as_deref(), Some("[System.Id] > 1"));
        assert_eq!(from_file.workspace.as_deref(), Some(Path::new("/srv/code")));

        // And with no file either, everything is left for `az` to answer.
        let bare = Cli::parse_from(["ticket-tui"]).with_file_defaults(&Config::default(), |_| None);
        assert_eq!(bare.org, None);
        assert_eq!(bare.code_project, None);
    }

    #[test]
    fn one_pull_reports_what_moved_and_anything_that_stopped_it_is_an_error() {
        assert_eq!(
            sync_report(
                &SyncOutcome::Pulled {
                    snapshot: Box::new(crate::app::Snapshot::with_graph(
                        Vec::new(),
                        crate::model::TicketGraph::default(),
                    )),
                    mode: SyncMode::Full,
                    count: 59,
                },
                &config(),
            )
            .unwrap(),
            "Synced 59 work items from demo/atlas"
        );
        assert_eq!(
            sync_report(&SyncOutcome::Unchanged, &config()).unwrap(),
            "Synced 0 changes from demo/atlas",
            "a pull that reached Azure DevOps and found nothing is not a failure"
        );
        assert_eq!(
            format!(
                "{:#}",
                sync_report(&SyncOutcome::Failed("no network".into()), &config()).unwrap_err()
            ),
            "no network"
        );
        let throttled = sync_report(
            &SyncOutcome::Throttled {
                retry_after: std::time::Duration::from_secs(45),
            },
            &config(),
        )
        .unwrap_err();
        assert!(
            format!("{throttled:#}").contains("try again in 45s"),
            "{throttled:#}"
        );
    }

    #[test]
    fn a_pull_refuses_a_database_another_project_filled_unless_it_replaces_every_row() {
        let stored = || Some(("other-org".to_owned(), "borealis".to_owned()));

        let refused = guard_stored_project(stored(), &config(), false).unwrap_err();
        assert_eq!(
            format!("{refused:#}"),
            "database holds other-org/borealis; pass --database for another \
             project or --full to replace it"
        );
        assert!(
            guard_stored_project(stored(), &config(), true).is_ok(),
            "--full is how the replacement is asked for"
        );
        assert!(
            guard_stored_project(
                Some(("demo".to_owned(), "atlas".to_owned())),
                &config(),
                false
            )
            .is_ok()
        );
        assert!(
            guard_stored_project(None, &config(), false).is_ok(),
            "a database from a build that recorded nothing adopts the project that pulls it"
        );
    }

    #[test]
    fn a_database_that_is_not_there_is_said_so_rather_than_created_empty() {
        let directory = tempdir().unwrap();
        let missing = directory.path().join("tickets.sqlite3");
        let error = open_database(&missing).unwrap_err();
        assert!(
            format!("{error:#}").contains("run `ticket-tui sync` to pull one"),
            "{error:#}"
        );
        assert!(!missing.exists(), "and no empty file is left behind");
    }

    #[test]
    fn printed_text_keeps_no_control_characters_but_newlines_and_tabs() {
        let decoded = crate::html::html_to_text("a&#27;]52;c;eA==&#7;b");
        assert!(
            decoded.contains('\u{1b}'),
            "the entity decodes to an escape"
        );
        assert_eq!(printable(&decoded), "a]52;c;eA==b");
        assert_eq!(printable("one\ttwo\nthree\r"), "one\ttwo\nthree");
    }
}
