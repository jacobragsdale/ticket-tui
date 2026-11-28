//! What `serve` holds in memory: every row the database has, as the page
//! draws it, numbered by the change that last touched it so the page can ask
//! for what moved since it last looked.
//!
//! A row is a [`RowJson`], everything the page needs to draw a card or a list
//! line, worked out here once — the state's category, the code chip, the
//! child progress — so the browser never has a second copy of the rules.
//! Rebuilding the board compares each new row with the one it replaces, and
//! only a row that reads differently takes a new sequence number. That is
//! what makes `GET /api/changes` cheap: a pull that moved three work items
//! sends three rows.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

use serde::Serialize;

use crate::classification::{ClassificationNode, NodeKind, SprintBucket, SprintCalendar};
use crate::filter::{self, MatchContext};
use crate::model::{
    PullRequest, RelationKind, Repo, StateCatalog, StateCategory, Ticket, TicketGraph, TicketKey,
    path_leaf,
};
use crate::search::SearchDocuments;
use crate::signals::{self, SignalSet, Signals};
use crate::timestamp::Timestamp;

/// Everything the database holds that the page reads, loaded in one go.
#[derive(Debug, Default)]
pub struct Loaded {
    pub tickets: Vec<Ticket>,
    pub graph: TicketGraph,
    pub states: StateCatalog,
    pub repos: Vec<Repo>,
    pub pull_requests: Vec<PullRequest>,
    pub nodes: Vec<ClassificationNode>,
    pub team_iterations: Vec<String>,
    pub identities: Vec<String>,
    /// Each person's sign-in address, by display name, which an assignment is
    /// sent as when it is known.
    pub identity_addresses: Vec<(String, String)>,
    pub me: Option<String>,
    pub organization: String,
    pub project: String,
    /// The reporting-revisions feed's history, which the signals read.
    pub revisions: Vec<crate::model::Revision>,
    /// The tag that marks a work item blocked, from `[serve]`.
    pub blocked_tag: String,
    /// This machine's marks: acknowledged, snoozed, seen.
    pub marks: Vec<crate::model::Mark>,
    /// When the board first ran here: nothing assigned before it is new.
    pub new_baseline: Option<Timestamp>,
    /// The saved views, shared with the TUI, by name, with their bodies.
    pub views: Vec<(String, serde_json::Value)>,
    /// The teams' capacity for the sprints around the current one.
    pub capacity: Vec<crate::model::SprintCapacity>,
}

/// One work item as the page draws it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RowJson {
    pub id: i64,
    pub rev: i64,
    #[serde(rename = "type")]
    pub work_item_type: String,
    pub title: String,
    pub state: String,
    pub category: &'static str,
    pub assignee: Option<String>,
    pub priority: Option<i64>,
    pub area: String,
    pub iteration: String,
    pub tags: Vec<String>,
    pub created_at: String,
    pub changed_at: String,
    pub parent: Option<i64>,
    pub children_done: usize,
    pub children_total: usize,
    pub code: &'static str,
    pub pull_requests: Vec<i64>,
    pub url: String,
    pub details_rev: i64,
    pub age: Option<u32>,
    pub age_band: u8,
    pub moved: Option<u32>,
    pub quiet: Option<u32>,
    pub untouched: bool,
    pub carried: u32,
    pub stuck: bool,
    pub blocked: bool,
    pub remaining: Option<f64>,
}

/// A row and the sequence number of the change that last made it read the
/// way it does.
#[derive(Clone, Debug)]
struct Entry {
    row: RowJson,
    seq: u64,
}

/// How many removals are remembered for `changes`. A page further behind than
/// that is told to reload the snapshot, which is what a page that has been
/// asleep for a day should do anyway.
const REMOVALS_KEPT: usize = 10_000;

/// The rows, the data they were drawn from, and the counter that numbers every
/// change.
#[derive(Debug, Default)]
pub struct Board {
    pub data: Arc<Loaded>,
    entries: BTreeMap<i64, Entry>,
    /// Ids taken off the board, with the sequence number that took them.
    removed: Vec<(i64, u64)>,
    /// The oldest sequence number `changes` can still answer from: below it,
    /// removals have been forgotten and the page must reload.
    floor: u64,
    seq: u64,
    /// Where each work item sits in `data.tickets`.
    index: HashMap<i64, usize>,
    /// What words are ranked against, prepared from `data.tickets` in the same
    /// order whenever the rows change.
    pub documents: Arc<SearchDocuments>,
    /// Every row's signals, computed when the rows change or the clock moves.
    pub signals: Arc<SignalSet>,
    /// The work items new to me, which `is:new` reads.
    pub new_to_me: Arc<std::collections::HashSet<i64>>,
}

impl Board {
    /// A board over freshly loaded data, every row numbered 1.
    #[must_use]
    pub fn new(data: Loaded) -> Self {
        let mut board = Self::default();
        board.replace(data);
        board.floor = board.seq;
        board
    }

    #[must_use]
    pub const fn seq(&self) -> u64 {
        self.seq
    }

    /// Swaps in newly loaded data, giving a new number to every row that now
    /// reads differently and to every one that is gone.
    pub fn replace(&mut self, data: Loaded) {
        let signals = Arc::new(signals_of(&data, Timestamp::now()));
        let rows = rows_of(&data, &signals);
        self.signals = signals;
        self.new_to_me = Arc::new(
            super::attention::new_to_me(&data, data.new_baseline)
                .into_iter()
                .map(|entry| entry.id)
                .collect(),
        );
        self.data = Arc::new(data);
        self.index = self
            .data
            .tickets
            .iter()
            .enumerate()
            .map(|(position, ticket)| (ticket.key.id, position))
            .collect();
        self.documents = Arc::new(SearchDocuments::prepare(&self.data.tickets));
        self.settle(rows);
    }

    /// Redraws every row from the data already held, for what changes with
    /// the clock rather than with the data: the sprint a row is in, and its
    /// age. Only rows that now read differently move.
    pub fn redraw(&mut self) {
        self.signals = Arc::new(signals_of(&self.data, Timestamp::now()));
        let rows = rows_of(&self.data, &self.signals);
        self.settle(rows);
    }

    /// Applies a change to the data in place — an edit landing, details being
    /// read — and redraws.
    pub fn update(&mut self, change: impl FnOnce(&mut Loaded)) {
        let mut data = Arc::try_unwrap(std::mem::take(&mut self.data))
            .unwrap_or_else(|shared| clone_loaded(&shared));
        change(&mut data);
        self.replace(data);
    }

    fn settle(&mut self, rows: Vec<RowJson>) {
        let next = self.seq + 1;
        let mut moved = false;
        let mut seen = BTreeSet::new();
        for row in rows {
            seen.insert(row.id);
            match self.entries.get_mut(&row.id) {
                Some(entry) if entry.row == row => {}
                Some(entry) => {
                    entry.row = row;
                    entry.seq = next;
                    moved = true;
                }
                None => {
                    self.entries.insert(row.id, Entry { row, seq: next });
                    moved = true;
                }
            }
        }
        let gone: Vec<i64> = self
            .entries
            .keys()
            .filter(|id| !seen.contains(id))
            .copied()
            .collect();
        for id in gone {
            self.entries.remove(&id);
            self.removed.push((id, next));
            moved = true;
        }
        if self.removed.len() > REMOVALS_KEPT {
            let cut = self.removed.len() - REMOVALS_KEPT;
            self.floor = self.removed[cut - 1].1;
            self.removed.drain(..cut);
        }
        if moved {
            self.seq = next;
        }
    }

    /// Every row, in id order.
    pub fn rows(&self) -> impl Iterator<Item = &RowJson> {
        self.entries.values().map(|entry| &entry.row)
    }

    #[must_use]
    pub fn row(&self, id: i64) -> Option<&RowJson> {
        self.entries.get(&id).map(|entry| &entry.row)
    }

    #[must_use]
    pub fn ticket(&self, id: i64) -> Option<&Ticket> {
        self.index
            .get(&id)
            .map(|position| &self.data.tickets[*position])
    }

    /// What changed after `since`: the rows, and the ids removed. `None` when
    /// `since` is from before what the board remembers, or from a board that
    /// has never existed, and the page has to reload.
    #[must_use]
    pub fn changes_since(&self, since: u64) -> Option<(Vec<&RowJson>, Vec<i64>)> {
        if since < self.floor || since > self.seq {
            return None;
        }
        let rows = self
            .entries
            .values()
            .filter(|entry| entry.seq > since)
            .map(|entry| &entry.row)
            .collect();
        let removed = self
            .removed
            .iter()
            .filter(|(_, seq)| *seq > since)
            .map(|(id, _)| *id)
            .collect();
        Some((rows, removed))
    }

    /// What a query's sentinels and relative dates mean right now.
    #[must_use]
    pub fn match_context(&self) -> MatchContext {
        let data = &self.data;
        let name_of = |id: &str| {
            data.repos
                .iter()
                .find(|repo| repo.id == id)
                .map(|repo| repo.name.as_str())
        };
        MatchContext::now()
            .with_me(data.me.clone())
            .with_sprints(calendar_of(data))
            .with_repos(filter::repos_by_item(&data.graph.artifacts, name_of))
            .with_signals(Arc::clone(&self.signals))
            .with_new_to_me(Arc::clone(&self.new_to_me))
    }
}

/// A deep copy, for the rare update that lands while a reader still holds the
/// old data.
fn clone_loaded(data: &Loaded) -> Loaded {
    Loaded {
        tickets: data.tickets.clone(),
        graph: data.graph.clone(),
        states: data.states.clone(),
        repos: data.repos.clone(),
        pull_requests: data.pull_requests.clone(),
        nodes: data.nodes.clone(),
        team_iterations: data.team_iterations.clone(),
        identities: data.identities.clone(),
        identity_addresses: data.identity_addresses.clone(),
        me: data.me.clone(),
        organization: data.organization.clone(),
        project: data.project.clone(),
        revisions: data.revisions.clone(),
        blocked_tag: data.blocked_tag.clone(),
        marks: data.marks.clone(),
        new_baseline: data.new_baseline,
        capacity: data.capacity.clone(),
        views: data.views.clone(),
    }
}

/// The sprint calendar the data's sprints and the team's current one make.
#[must_use]
pub fn calendar_of(data: &Loaded) -> SprintCalendar {
    let today = Timestamp::now().local_date();
    let current = if data.team_iterations.is_empty() {
        crate::classification::current_iteration(&data.nodes, today)
            .map(|node| node.path.clone())
            .into_iter()
            .collect()
    } else {
        data.team_iterations.clone()
    };
    SprintCalendar::new(&data.nodes, current)
}

/// Every row's signals, against `now`.
#[must_use]
pub fn signals_of(data: &Loaded, now: Timestamp) -> SignalSet {
    let sprints = calendar_of(data);
    signals::compute(&signals::Inputs {
        tickets: &data.tickets,
        revisions: &data.revisions,
        graph: &data.graph,
        pull_requests: &data.pull_requests,
        states: &data.states,
        sprints: &sprints,
        blocked_tag: if data.blocked_tag.is_empty() {
            "Blocked"
        } else {
            &data.blocked_tag
        },
        now,
    })
}

/// The category a work item's state is in: the one Azure DevOps listed for
/// its type when the database holds that, else the one its name suggests.
#[must_use]
pub fn category_of(states: &StateCatalog, work_item_type: &str, state: &str) -> StateCategory {
    states
        .states_for(work_item_type)
        .iter()
        .find(|option| option.name.eq_ignore_ascii_case(state))
        .map_or_else(|| StateCategory::of(state), |option| option.category)
}

/// Every row of the data, with its signals.
fn rows_of(data: &Loaded, signals: &SignalSet) -> Vec<RowJson> {
    let categories: HashMap<i64, StateCategory> = data
        .tickets
        .iter()
        .map(|ticket| {
            (
                ticket.key.id,
                category_of(&data.states, &ticket.work_item_type, &ticket.state),
            )
        })
        .collect();
    let mut parents: HashMap<i64, i64> = HashMap::new();
    let mut children: HashMap<i64, Vec<i64>> = HashMap::new();
    for relation in &data.graph.relations {
        match relation.kind {
            RelationKind::Parent => {
                parents.entry(relation.from.id).or_insert(relation.to.id);
            }
            RelationKind::Child => children
                .entry(relation.from.id)
                .or_default()
                .push(relation.to.id),
            _ => {}
        }
    }
    let none = Signals::default();
    data.tickets
        .iter()
        .map(|ticket| {
            let id = ticket.key.id;
            let kids: BTreeSet<i64> = children
                .get(&id)
                .map(|ids| {
                    ids.iter()
                        .copied()
                        .filter(|child| categories.contains_key(child))
                        .collect()
                })
                .unwrap_or_default();
            let done = kids
                .iter()
                .filter(|child| {
                    categories
                        .get(child)
                        .is_some_and(|category| category.is_done())
                })
                .count();
            let signal = signals.of(id).unwrap_or(&none);
            RowJson {
                id,
                rev: ticket.revision,
                work_item_type: ticket.work_item_type.clone(),
                title: ticket.title.clone(),
                state: ticket.state.clone(),
                category: categories[&id].as_str(),
                assignee: ticket.assigned_to.clone(),
                priority: ticket.priority,
                area: ticket.area_path.clone(),
                iteration: ticket.iteration_path.clone(),
                tags: ticket.tags.clone(),
                created_at: ticket.created_at.to_rfc3339(),
                changed_at: ticket.changed_at.to_rfc3339(),
                parent: parents.get(&id).copied(),
                children_done: done,
                children_total: kids.len(),
                code: if signal.code.is_empty() {
                    "none"
                } else {
                    signal.code
                },
                pull_requests: signal.pull_requests.clone(),
                url: ticket.web_url.clone(),
                details_rev: ticket.details_rev,
                age: signal.age,
                age_band: signal.age_band,
                moved: signal.moved,
                quiet: signal.quiet,
                untouched: signal.untouched,
                carried: signal.carried,
                stuck: signal.stuck,
                blocked: signal.blocked,
                remaining: crate::model::Planning::hours(ticket.planning.remaining_work),
            }
        })
        .collect()
}

/// The iteration nodes as the page lists them, with the bucket each sits in
/// today.
#[must_use]
pub fn iterations_of(data: &Loaded, calendar: &SprintCalendar) -> Vec<IterationJson> {
    let today = Timestamp::now().local_date();
    let mut seen = BTreeSet::new();
    let mut out: Vec<IterationJson> = data
        .nodes
        .iter()
        .filter(|node| node.kind == NodeKind::Iteration)
        .map(|node| {
            seen.insert(node.path.clone());
            IterationJson {
                path: node.path.clone(),
                name: path_leaf(&node.path).to_owned(),
                start: node.start_date.map(Timestamp::to_rfc3339),
                finish: node.finish_date.map(Timestamp::to_rfc3339),
                bucket: calendar.bucket(&node.path, today).map(bucket_name),
            }
        })
        .collect();
    let used: BTreeSet<&String> = data.tickets.iter().map(|t| &t.iteration_path).collect();
    for path in used {
        if !seen.contains(path) {
            out.push(IterationJson {
                path: path.clone(),
                name: path_leaf(path).to_owned(),
                start: None,
                finish: None,
                bucket: calendar.bucket(path, today).map(bucket_name),
            });
        }
    }
    out
}

const fn bucket_name(bucket: SprintBucket) -> &'static str {
    match bucket {
        SprintBucket::Past => "past",
        SprintBucket::Current => "current",
        SprintBucket::Future => "future",
        SprintBucket::Backlog => "backlog",
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct IterationJson {
    pub path: String,
    pub name: String,
    pub start: Option<String>,
    pub finish: Option<String>,
    pub bucket: Option<&'static str>,
}

/// The key a work item goes by in this board's organization.
#[must_use]
pub fn key_of(data: &Loaded, id: i64) -> TicketKey {
    TicketKey {
        organization: data.organization.clone(),
        id,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Identity, PrReviewer, PrStatus};

    fn loaded(tickets: Vec<Ticket>) -> Loaded {
        Loaded {
            tickets,
            organization: "demo".into(),
            project: "atlas".into(),
            ..Loaded::default()
        }
    }

    #[test]
    fn only_rows_that_read_differently_take_a_new_number() {
        let mut board = Board::new(loaded(vec![
            Ticket::fixture(1, "One"),
            Ticket::fixture(2, "Two"),
        ]));
        let start = board.seq();
        assert_eq!(board.changes_since(start).unwrap().0.len(), 0);

        board.replace(loaded(vec![
            Ticket::fixture(1, "One"),
            Ticket {
                title: "Two, renamed".into(),
                ..Ticket::fixture(2, "Two")
            },
            Ticket::fixture(3, "Three"),
        ]));
        let (rows, removed) = board.changes_since(start).unwrap();
        let ids: Vec<i64> = rows.iter().map(|row| row.id).collect();
        assert_eq!(ids, vec![2, 3]);
        assert!(removed.is_empty());

        let middle = board.seq();
        board.replace(loaded(vec![Ticket::fixture(1, "One")]));
        let (rows, removed) = board.changes_since(middle).unwrap();
        assert!(rows.is_empty());
        assert_eq!(removed, vec![2, 3]);

        let unchanged = board.seq();
        board.replace(loaded(vec![Ticket::fixture(1, "One")]));
        assert_eq!(
            board.seq(),
            unchanged,
            "nothing moved, so nothing is numbered"
        );
    }

    #[test]
    fn a_page_from_before_the_board_or_from_the_future_is_told_to_reload() {
        let board = Board::new(loaded(vec![Ticket::fixture(1, "One")]));
        assert!(board.changes_since(board.seq() + 5).is_none());
        assert!(board.changes_since(board.seq()).is_some());
    }

    #[test]
    fn the_code_chip_is_the_furthest_along_and_a_failure_beats_it() {
        let mut data = loaded(vec![Ticket::fixture(1, "One"), Ticket::fixture(2, "Two")]);
        let request = |id: i64, items: Vec<i64>, vote: i8| PullRequest {
            repo_id: "r".into(),
            id,
            title: "pr".into(),
            description: String::new(),
            status: PrStatus::Active,
            is_draft: false,
            created_by: Identity::new("Avery", None),
            created_at: None,
            closed_at: None,
            source_ref: String::new(),
            target_ref: String::new(),
            merge_status: String::new(),
            last_merge_source_commit: String::new(),
            auto_complete_set_by: None,
            url: String::new(),
            reviewers: vec![PrReviewer {
                id: "x".into(),
                display_name: "Blake".into(),
                unique_name: None,
                vote,
                is_required: true,
            }],
            work_items: items,
            build: None,
            threads: Vec::new(),
        };
        data.pull_requests = vec![request(7, vec![1], 10), request(8, vec![2], -10)];
        let board = Board::new(data);
        assert_eq!(board.row(1).unwrap().code, "approved");
        assert_eq!(board.row(1).unwrap().pull_requests, vec![7]);
        assert_eq!(board.row(2).unwrap().code, "failing");
    }
}
