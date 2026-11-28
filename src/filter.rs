use std::collections::{BTreeMap, BTreeSet};

use crate::classification::{SprintBucket, SprintCalendar};
use crate::model::{ArtifactKind, ArtifactLink, StateCategory, Ticket, path_leaf, same_text};
use crate::timestamp::Timestamp;

/// What one screen's filter grammar is: the fields it offers, and how to read
/// them off one of its rows. The grammar itself — quoting, date comparisons,
/// sentinels, facet counting — is written once against this.
pub trait FilterSchema: Clone + Copy + std::fmt::Debug + Default + Eq + 'static {
    /// The fields this screen filters on.
    type Field: Copy + std::fmt::Debug + Eq + Ord + std::hash::Hash + 'static;

    /// What a filter is tested against: a work item here, a pull request or a
    /// pipeline run on the tabs that follow.
    type Row;

    /// Every field, in the order chips and the Filters overlay list them.
    fn all() -> &'static [Self::Field];

    /// The fields the facet bar shows before `More`.
    fn bar() -> &'static [Self::Field];

    /// The field a `name:` in the search box asks for, including any spelling
    /// the screen also accepts.
    fn parse(name: &str) -> Option<Self::Field>;

    /// How the field is written in a query.
    fn key(field: Self::Field) -> &'static str;

    /// How it is written in the overlay.
    fn label(field: Self::Field) -> &'static str;

    /// Whether the field is compared as a date rather than drawn from a list
    /// of values.
    fn is_date(_field: Self::Field) -> bool {
        false
    }

    /// The values one row carries for a field: usually one, several for a
    /// field like tags, none for a date. The context is for a value the row
    /// does not carry itself, such as the repositories a work item is linked
    /// to.
    fn values(field: Self::Field, row: &Self::Row, context: &MatchContext) -> Vec<String>;

    /// The instant a date field compares against, and `None` for the rest.
    fn date_value(_field: Self::Field, _row: &Self::Row) -> Option<Timestamp> {
        None
    }

    /// The sentinel a value asks for on a field, if that field has one.
    fn sentinel(_field: Self::Field, _value: &str) -> Option<Sentinel> {
        None
    }

    /// Whether the field is compared as a number — `>5`, `<=2`, `3` — rather
    /// than drawn from a list of values.
    fn is_number(_field: Self::Field) -> bool {
        false
    }

    /// The number a number field compares, and `None` when the row has none
    /// (an age for work not started), which no comparison matches.
    fn number_value(_field: Self::Field, _row: &Self::Row, _context: &MatchContext) -> Option<i64> {
        None
    }

    /// What a bound such as `p85` stands for on a number field, read from the
    /// context; `None` for a bound the field does not know.
    fn named_bound(_field: Self::Field, _name: &str, _context: &MatchContext) -> Option<i64> {
        None
    }

    /// Whether `prefix:name` (`is:stuck`, `has:pr`, `no:pr`) is a flag this
    /// screen knows, beside `is:bookmarked`, which every screen reads.
    fn knows_flag(_prefix: &str, _name: &str) -> bool {
        false
    }

    /// Whether a row has the flag `prefix:name`. `no:x` is the opposite of
    /// `has:x`.
    fn flag_matches(_prefix: &str, _name: &str, _row: &Self::Row, _context: &MatchContext) -> bool {
        false
    }

    /// Whether a row satisfies a sentinel on one field. Each screen decides
    /// what `@me` means, and the field is part of that: on pull requests
    /// `author:@me` and `reviewer:@me` are the same sentinel asking two
    /// different questions.
    fn matches_sentinel(
        _field: Self::Field,
        _sentinel: Sentinel,
        _row: &Self::Row,
        _context: &MatchContext,
    ) -> bool {
        false
    }
}

/// Case-insensitive substring match used by the tabs that do not run nucleo.
#[must_use]
pub fn contains_ignore_case(haystack: &str, needle: &str) -> bool {
    let needle = needle.trim();
    needle.is_empty() || haystack.to_lowercase().contains(&needle.to_lowercase())
}

/// The work items screen's grammar, which is the one the CLI reads too.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct WorkItemSchema;

impl FilterSchema for WorkItemSchema {
    type Field = FilterField;
    type Row = Ticket;

    fn all() -> &'static [Self::Field] {
        &FilterField::ALL
    }

    fn bar() -> &'static [Self::Field] {
        &FilterField::BAR
    }

    fn parse(name: &str) -> Option<Self::Field> {
        FilterField::parse(name)
    }

    fn key(field: Self::Field) -> &'static str {
        field.key()
    }

    fn label(field: Self::Field) -> &'static str {
        field.label()
    }

    fn is_date(field: Self::Field) -> bool {
        field.is_date()
    }

    fn is_number(field: Self::Field) -> bool {
        field.is_number()
    }

    fn number_value(field: Self::Field, row: &Self::Row, context: &MatchContext) -> Option<i64> {
        let signals = context.signals.of(row.key.id)?;
        match field {
            FilterField::Age => signals.age.map(i64::from),
            FilterField::Moved => signals.moved.map(i64::from),
            FilterField::Quiet => signals.quiet.map(i64::from),
            FilterField::Carried => Some(i64::from(signals.carried)),
            _ => None,
        }
    }

    fn named_bound(field: Self::Field, name: &str, context: &MatchContext) -> Option<i64> {
        let nn: u32 = name.strip_prefix(['p', 'P'])?.parse().ok()?;
        (field == FilterField::Age)
            .then(|| context.signals.percentile(nn))
            .flatten()
            .map(i64::from)
    }

    fn knows_flag(prefix: &str, name: &str) -> bool {
        match prefix.to_ascii_lowercase().as_str() {
            "is" => matches!(
                name.to_ascii_lowercase().as_str(),
                "untouched"
                    | "stuck"
                    | "blocked"
                    | "quiet"
                    | "carried"
                    | "new"
                    | "started"
                    | "open"
                    | "finished"
            ),
            "has" | "no" => matches!(
                name.to_ascii_lowercase().as_str(),
                "pr" | "parent"
                    | "children"
                    | "assignee"
                    | "sprint"
                    | "branch"
                    | "tags"
                    | "estimate"
            ),
            _ => false,
        }
    }

    fn flag_matches(prefix: &str, name: &str, row: &Self::Row, context: &MatchContext) -> bool {
        let prefix = prefix.to_ascii_lowercase();
        let name = name.to_ascii_lowercase();
        if prefix == "no" {
            return !Self::flag_matches("has", &name, row, context);
        }
        let signals = context.signals.of(row.key.id);
        let open = !StateCategory::of(&row.state).is_done();
        match (prefix.as_str(), name.as_str()) {
            ("is", "untouched") => signals.is_some_and(|s| s.untouched),
            ("is", "stuck") => signals.is_some_and(|s| s.stuck),
            ("is", "blocked") => signals.is_some_and(|s| s.blocked),
            ("is", "quiet") => signals
                .and_then(|s| s.quiet)
                .is_some_and(|q| q >= crate::signals::QUIET_DAYS),
            ("is", "carried") => signals.is_some_and(|s| s.carried > 0),
            ("is", "new") => context.new_to_me.contains(&row.key.id),
            ("is", "started") => signals.is_some_and(|s| s.age.is_some()),
            ("is", "open") => open,
            ("is", "finished") => !open,
            ("has", "pr") => signals.is_some_and(|s| !s.pull_requests.is_empty()),
            ("has", "branch") => signals.is_some_and(|s| s.code != "none"),
            ("has", "parent") => signals.is_some_and(|s| s.parent.is_some()),
            ("has", "children") => signals.is_some_and(|s| s.children > 0),
            ("has", "assignee") => row.assigned_to.is_some(),
            ("has", "tags") => !row.tags.is_empty(),
            ("has", "estimate") => {
                row.planning.original_estimate.is_some() || row.planning.remaining_work.is_some()
            }
            ("has", "sprint") => !matches!(
                context
                    .sprints
                    .bucket(&row.iteration_path, context.now.local_date()),
                Some(SprintBucket::Backlog) | None
            ),
            _ => false,
        }
    }

    fn values(field: Self::Field, row: &Self::Row, context: &MatchContext) -> Vec<String> {
        match field {
            FilterField::Id => vec![row.key.id.to_string()],
            FilterField::State => vec![row.state.clone()],
            FilterField::Type => vec![row.work_item_type.clone()],
            FilterField::Assignee => vec![
                row.assigned_to
                    .clone()
                    .unwrap_or_else(|| "Unassigned".into()),
            ],
            FilterField::Priority => vec![
                row.priority
                    .map_or_else(|| "—".into(), |priority| priority.to_string()),
            ],
            FilterField::Area => vec![row.area_path.clone()],
            FilterField::Iteration => vec![row.iteration_path.clone()],
            FilterField::Tags => row.tags.clone(),
            FilterField::Repo => context
                .repos_by_item
                .get(&row.key.id)
                .cloned()
                .unwrap_or_default(),
            // Dates are compared rather than enumerated: `field_matches`
            // answers for them before reaching here, and the overlay offers
            // presets.
            FilterField::Changed | FilterField::Created => Vec::new(),
            FilterField::Code => vec![
                context
                    .signals
                    .of(row.key.id)
                    .map_or("none", |signals| {
                        if signals.code.is_empty() {
                            "none"
                        } else {
                            signals.code
                        }
                    })
                    .to_owned(),
            ],
            FilterField::Parent => context
                .signals
                .of(row.key.id)
                .and_then(|signals| signals.parent)
                .map(|parent| vec![parent.to_string()])
                .unwrap_or_default(),
            // Compared rather than enumerated, like the dates.
            FilterField::Age | FilterField::Moved | FilterField::Quiet | FilterField::Carried => {
                Vec::new()
            }
        }
    }

    fn date_value(field: Self::Field, row: &Self::Row) -> Option<Timestamp> {
        match field {
            FilterField::Changed => Some(row.changed_at),
            FilterField::Created => Some(row.created_at),
            _ => None,
        }
    }

    fn sentinel(field: Self::Field, value: &str) -> Option<Sentinel> {
        let name = value.strip_prefix('@')?.to_ascii_lowercase();
        match (field, name.as_str()) {
            (FilterField::Assignee, "me") => Some(Sentinel::Me),
            (FilterField::Assignee, "none") => Some(Sentinel::Nobody),
            (FilterField::Iteration, "current") => Some(Sentinel::CurrentIteration),
            (FilterField::Iteration, "past") => Some(Sentinel::PastIteration),
            (FilterField::Iteration, "future") => Some(Sentinel::FutureIteration),
            (FilterField::Iteration, "backlog") => Some(Sentinel::Backlog),
            (FilterField::State, "open") => Some(Sentinel::Open),
            _ => None,
        }
    }

    fn matches_sentinel(
        _field: Self::Field,
        sentinel: Sentinel,
        row: &Self::Row,
        context: &MatchContext,
    ) -> bool {
        let in_bucket = |bucket: SprintBucket| {
            context
                .sprints
                .bucket(&row.iteration_path, context.now.local_date())
                == Some(bucket)
        };
        match sentinel {
            Sentinel::Me => context.me.as_deref().is_some_and(|me| {
                row.assigned_to
                    .as_deref()
                    .is_some_and(|assignee| same_text(assignee, me))
            }),
            Sentinel::Nobody => row.assigned_to.is_none(),
            Sentinel::CurrentIteration => context.sprints.is_current(&row.iteration_path),
            Sentinel::PastIteration => in_bucket(SprintBucket::Past),
            Sentinel::FutureIteration => in_bucket(SprintBucket::Future),
            Sentinel::Backlog => in_bucket(SprintBucket::Backlog),
            Sentinel::Open => !StateCategory::of(&row.state).is_done(),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub enum FilterField {
    /// The work item's own number. Exact, and ORed like any other field, so
    /// `id:613 id:614` is the two of them and nothing else. Typed or arrived
    /// at by a jump rather than picked from a facet list.
    Id,
    State,
    Type,
    Assignee,
    Priority,
    Area,
    Iteration,
    Tags,
    /// The repositories the work item is linked to, by name: its branch links
    /// first, then whatever its pull requests and commits are in. Not on the
    /// work item itself, so the [`MatchContext`] carries it.
    Repo,
    Changed,
    Created,
    /// Working days in progress, from the web board's signals.
    Age,
    /// Working days since the state last changed.
    Moved,
    /// Working days since anything meaningful happened.
    Quiet,
    /// Past sprints sat in while open.
    Carried,
    /// How far the code has got: none, branch, draft, open, approved, merged,
    /// failing.
    Code,
    /// The work item a row hangs under, by id.
    Parent,
}

impl FilterField {
    pub const ALL: [Self; 17] = [
        Self::Id,
        Self::State,
        Self::Type,
        Self::Assignee,
        Self::Priority,
        Self::Area,
        Self::Iteration,
        Self::Tags,
        Self::Repo,
        Self::Changed,
        Self::Created,
        Self::Age,
        Self::Moved,
        Self::Quiet,
        Self::Carried,
        Self::Code,
        Self::Parent,
    ];

    /// The facet pills the bar offers, most-reached-for first. The bar draws
    /// as many as the width holds and leaves the rest to the Filters overlay.
    pub const BAR: [Self; 10] = [
        Self::State,
        Self::Assignee,
        Self::Iteration,
        Self::Type,
        Self::Priority,
        Self::Tags,
        Self::Repo,
        Self::Area,
        Self::Changed,
        Self::Created,
    ];

    /// The fields the Filters overlay lists: every one whose values are worth
    /// offering. `id:` is typed or jumped to, never picked off a list as long
    /// as the database.
    pub const OVERLAY: [Self; 10] = [
        Self::State,
        Self::Type,
        Self::Assignee,
        Self::Priority,
        Self::Area,
        Self::Iteration,
        Self::Tags,
        Self::Repo,
        Self::Changed,
        Self::Created,
    ];

    #[must_use]
    pub const fn key(self) -> &'static str {
        match self {
            Self::Id => "id",
            Self::State => "state",
            Self::Type => "type",
            Self::Assignee => "assignee",
            Self::Priority => "priority",
            Self::Area => "area",
            Self::Iteration => "iteration",
            Self::Tags => "tag",
            Self::Repo => "repo",
            Self::Changed => "changed",
            Self::Created => "created",
            Self::Age => "age",
            Self::Moved => "moved",
            Self::Quiet => "quiet",
            Self::Carried => "carried",
            Self::Code => "code",
            Self::Parent => "parent",
        }
    }

    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Id => "ID",
            Self::State => "State",
            Self::Type => "Type",
            Self::Assignee => "Assignee",
            Self::Priority => "Priority",
            Self::Area => "Area",
            Self::Iteration => "Iteration",
            Self::Tags => "Tags",
            Self::Repo => "Repo",
            Self::Changed => "Changed",
            Self::Created => "Created",
            Self::Age => "Age",
            Self::Moved => "In state",
            Self::Quiet => "Quiet",
            Self::Carried => "Carried",
            Self::Code => "Code",
            Self::Parent => "Parent",
        }
    }

    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        match name.to_ascii_lowercase().as_str() {
            "id" => Some(Self::Id),
            "state" => Some(Self::State),
            "type" => Some(Self::Type),
            "assignee" | "assigned" => Some(Self::Assignee),
            "priority" | "pri" => Some(Self::Priority),
            "area" => Some(Self::Area),
            "iteration" | "sprint" => Some(Self::Iteration),
            "tag" | "tags" => Some(Self::Tags),
            "repo" | "repository" => Some(Self::Repo),
            "changed" | "updated" => Some(Self::Changed),
            "created" => Some(Self::Created),
            "age" => Some(Self::Age),
            "moved" | "instate" => Some(Self::Moved),
            "quiet" => Some(Self::Quiet),
            "carried" => Some(Self::Carried),
            "code" => Some(Self::Code),
            "parent" => Some(Self::Parent),
            _ => None,
        }
    }

    /// Whether this field holds a date comparison rather than a value drawn
    /// from the tickets themselves. A date has no enumerable list of values,
    /// so the overlay offers presets where the other fields offer facets.
    #[must_use]
    pub const fn is_date(self) -> bool {
        matches!(self, Self::Changed | Self::Created)
    }

    /// Whether this field is a number compared with `>`, `<` or `=`: a count
    /// of working days, or of sprints.
    #[must_use]
    pub const fn is_number(self) -> bool {
        matches!(self, Self::Age | Self::Moved | Self::Quiet | Self::Carried)
    }
}

/// The windows the filter overlay offers for `changed:` and `created:`, in
/// place of the facet list a comparison cannot have. Anything else is typed
/// into the query.
pub const DATE_PRESETS: [&str; 4] = ["<24h", "<7d", "<14d", "<30d"];

/// A comparison a `changed:` or `created:` value asks for, parsed out of the
/// text as typed so the filter set carries on holding plain strings.
///
/// The operator reads against the value written after it, which turns its
/// meaning around between the two forms: `<7d` is an age below seven days and
/// so keeps the *recently* touched items, while `<2026-08-01` keeps the
/// instants falling before that date. Relative bounds are measured from the
/// instant handed to `matches` rather than from when the query was written, so
/// a view saved as `changed:<7d` still means the last seven days tomorrow.
///
/// A span written with a `+` in front of it reaches the other way, into dates
/// that have not arrived: `<+30d` is everything falling before the instant
/// thirty days from now, which is how a field like a certificate's expiry is
/// asked about. An age cannot say that — nothing has an age below zero — so
/// the two directions are separate bounds.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DatePredicate {
    operator: Comparison,
    bound: DateBound,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Comparison {
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum DateBound {
    /// A span reaching back from now, in whole seconds.
    Age(i64),
    /// A span reaching forward from now, written `+30d`: the instant that far
    /// ahead, which is what a date still to come is compared against.
    Ahead(i64),
    /// A fixed instant, which a bare `YYYY-MM-DD` reads as UTC midnight.
    Instant(Timestamp),
}

impl DatePredicate {
    /// Reads a value such as `<7d`, `>=2h`, `<+30d`, or `>2026-08-01`, and
    /// `None` for anything that is not a comparison: a bare duration carries no
    /// direction and so is not one.
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        let (operator, rest) = Comparison::take(value.trim())?;
        let rest = rest.trim();
        rest.strip_prefix('+')
            .and_then(parse_age)
            .map(DateBound::Ahead)
            .or_else(|| parse_age(rest).map(DateBound::Age))
            .or_else(|| Timestamp::parse(rest).ok().map(DateBound::Instant))
            .map(|bound| Self { operator, bound })
    }

    /// Whether an instant satisfies the comparison, with `now` standing in for
    /// the clock so a relative bound can be tested against a fixed moment.
    #[must_use]
    pub fn matches(self, instant: Timestamp, now: Timestamp) -> bool {
        match self.bound {
            DateBound::Age(seconds) => self.operator.holds(instant.seconds_until(now), seconds),
            DateBound::Ahead(seconds) => self.operator.holds(instant, now.plus_seconds(seconds)),
            DateBound::Instant(bound) => self.operator.holds(instant, bound),
        }
    }
}

impl Comparison {
    /// Splits the operator off the front of a value, longer forms first so
    /// `<=` is not read as a `<` with a stray character behind it.
    pub(crate) fn take(value: &str) -> Option<(Self, &str)> {
        [
            ("<=", Self::LessOrEqual),
            (">=", Self::GreaterOrEqual),
            ("<", Self::Less),
            (">", Self::Greater),
        ]
        .into_iter()
        .find_map(|(prefix, operator)| value.strip_prefix(prefix).map(|rest| (operator, rest)))
    }

    pub(crate) fn holds<T: Ord>(self, left: T, right: T) -> bool {
        match self {
            Self::Less => left < right,
            Self::LessOrEqual => left <= right,
            Self::Greater => left > right,
            Self::GreaterOrEqual => left >= right,
        }
    }
}

/// A span such as `7d` in seconds, over the units a work item's age is talked
/// about in: minutes, hours, days, and weeks.
fn parse_age(value: &str) -> Option<i64> {
    let split = value.find(|character: char| !character.is_ascii_digit())?;
    let (count, unit) = value.split_at(split);
    let count: i64 = count.parse().ok()?;
    let seconds = match unit.to_ascii_lowercase().as_str() {
        "m" => 60,
        "h" => 60 * 60,
        "d" => 24 * 60 * 60,
        "w" => 7 * 24 * 60 * 60,
        _ => return None,
    };
    count.checked_mul(seconds)
}

/// A value written with a leading `@`, standing for something only the running
/// app knows: who is signed in, which sprint contains today, whether a state
/// counts as finished. Which fields carry which sentinel, and what satisfies
/// one, is each schema's [`FilterSchema::sentinel`] and
/// [`FilterSchema::matches_sentinel`]; one the context cannot fill in — nobody
/// signed in, no sprint scheduled — matches nothing rather than everything, so
/// a query never quietly widens to the whole project.
///
/// A sentinel is stored in the query exactly as it was typed and read at match
/// time, so a view saved as `assignee:@me` still means whoever is signed in
/// tomorrow and `iteration:@current` follows the sprint over its rollover.
/// This is the shape relative date bounds already take.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Sentinel {
    /// `assignee:@me`, the display name the session is signed in under.
    Me,
    /// `assignee:@none`, work nobody owns.
    Nobody,
    /// `iteration:@current`, the sprint whose dates contain today.
    CurrentIteration,
    /// `iteration:@past`, a scheduled sprint that finished before today,
    /// which is where leftovers sit.
    PastIteration,
    /// `iteration:@future`, a scheduled sprint that has not started.
    FutureIteration,
    /// `iteration:@backlog`, an iteration nobody scheduled: the project root
    /// and every undated node, which is where unplanned work waits.
    Backlog,
    /// `state:@open`, anything the workflow has not finished with. Read by
    /// state category rather than by name, because every process template
    /// spells its finished states differently.
    Open,
}

impl Sentinel {
    /// How the sentinel is written in a query, which is how a rule the app
    /// applies on its own — hiding finished work — is spelled in the grammar
    /// the search box already reads.
    #[must_use]
    pub const fn as_value(self) -> &'static str {
        match self {
            Self::Me => "@me",
            Self::Nobody => "@none",
            Self::CurrentIteration => "@current",
            Self::PastIteration => "@past",
            Self::FutureIteration => "@future",
            Self::Backlog => "@backlog",
            Self::Open => "@open",
        }
    }
}

/// What a query means at the moment it runs: the clock its relative date
/// bounds are measured from, and the values its sentinels stand for.
///
/// Everything here is resolved as the filter runs rather than as the query is
/// parsed, which is what lets a saved view follow the person and the calendar
/// instead of freezing whatever they meant the day it was written.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MatchContext {
    /// The instant `changed:<7d` and its like are measured back from.
    pub now: Timestamp,
    /// The display name `@me` stands for, and `None` when nobody is signed in.
    pub me: Option<String>,
    /// The iteration tree read against today: the paths `@current` stands
    /// for — one a team, or the one the calendar names, and none when no
    /// sprint is scheduled around today — and the buckets `@past`, `@future`
    /// and `@backlog` sort every other path into.
    pub sprints: SprintCalendar,
    /// The repositories each work item is linked to, by name, which
    /// [`repos_by_item`] reads off the artifact links.
    pub repos_by_item: BTreeMap<i64, Vec<String>>,
    /// The web board's signals for every row — age, quiet, code and the rest —
    /// which `age:`, `quiet:`, `is:stuck` and their like read. Empty where
    /// nobody computed them, and then those match nothing.
    pub signals: std::sync::Arc<crate::signals::SignalSet>,
    /// The work items assigned to me that I have not marked seen, which
    /// `is:new` reads.
    pub new_to_me: std::sync::Arc<std::collections::HashSet<i64>>,
}

impl MatchContext {
    /// A context reading the wall clock, knowing nobody and no sprint.
    #[must_use]
    pub fn now() -> Self {
        Self::at(Timestamp::now())
    }

    /// The same against a fixed instant, which is how a relative bound is
    /// tested without reaching for the clock.
    #[must_use]
    pub fn at(now: Timestamp) -> Self {
        Self {
            now,
            me: None,
            sprints: SprintCalendar::default(),
            repos_by_item: BTreeMap::new(),
            signals: std::sync::Arc::default(),
            new_to_me: std::sync::Arc::default(),
        }
    }

    #[must_use]
    pub fn with_signals(mut self, signals: std::sync::Arc<crate::signals::SignalSet>) -> Self {
        self.signals = signals;
        self
    }

    #[must_use]
    pub fn with_new_to_me(
        mut self,
        new_to_me: std::sync::Arc<std::collections::HashSet<i64>>,
    ) -> Self {
        self.new_to_me = new_to_me;
        self
    }

    #[must_use]
    pub fn with_me(mut self, me: Option<String>) -> Self {
        self.me = me;
        self
    }

    /// Names the sprint without a tree, which is all `@current` needs.
    #[must_use]
    pub fn with_current_iterations(mut self, iterations: Vec<String>) -> Self {
        self.sprints = self.sprints.with_current(iterations);
        self
    }

    #[must_use]
    pub fn with_sprints(mut self, sprints: SprintCalendar) -> Self {
        self.sprints = sprints;
        self
    }

    #[must_use]
    pub fn with_repos(mut self, repos: BTreeMap<i64, Vec<String>>) -> Self {
        self.repos_by_item = repos;
        self
    }
}

/// The repositories each work item is linked to, named through `name_of`:
/// the ones its branches are in first, then the ones its pull requests and
/// commits are in, each once. This is what `repo:` matches and the Repo
/// column shows. A repository `name_of` does not know goes by its id.
#[must_use]
pub fn repos_by_item<'n>(
    artifacts: &[ArtifactLink],
    name_of: impl Fn(&str) -> Option<&'n str>,
) -> BTreeMap<i64, Vec<String>> {
    let mut repos: BTreeMap<i64, Vec<String>> = BTreeMap::new();
    let branches = artifacts
        .iter()
        .filter(|link| matches!(link.kind, ArtifactKind::Branch { .. }));
    let rest = artifacts
        .iter()
        .filter(|link| !matches!(link.kind, ArtifactKind::Branch { .. }));
    for link in branches.chain(rest) {
        let Some(repo_id) = link.kind.repo_id() else {
            continue;
        };
        let name = name_of(repo_id).unwrap_or(repo_id);
        let names = repos.entry(link.work_item.id).or_default();
        if !names.iter().any(|known| known == name) {
            names.push(name.to_owned());
        }
    }
    repos
}

/// The `changed:` comparison a stale-item highlight is, written the way the
/// query language spells it: `>14d`, an age of more than fourteen days.
///
/// The highlight and the filter cannot disagree about which items are old,
/// because this is the text they both parse.
#[must_use]
pub fn stale_bound(days: u16) -> String {
    format!(">{days}d")
}

/// The whole query a stale-item highlight stands for, which is what the
/// palette reports back after moving the threshold and what the built-in
/// **Stale** view asks for.
#[must_use]
pub fn stale_query(days: u16) -> String {
    format!(
        "{}:{} {}:@open",
        FilterField::Changed.key(),
        stale_bound(days),
        FilterField::State.key()
    )
}

/// Whether nobody has touched a work item for longer than `days` and the
/// workflow is still expecting somebody to.
///
/// Finished work is never stale however long it has sat: nothing is waiting on
/// a work item that is done or removed, so the state category is asked before
/// the clock is. The age half is [`DatePredicate`] reading [`stale_bound`], so
/// a flagged row is exactly a row `changed:>14d` lists.
///
/// The bound is exclusive, as `>` is everywhere else: a work item touched
/// exactly `days` ago has not yet crossed it.
#[must_use]
pub fn is_stale(ticket: &Ticket, days: u16, now: Timestamp) -> bool {
    !StateCategory::of(&ticket.state).is_done()
        && DatePredicate::parse(&stale_bound(days))
            .is_some_and(|predicate| predicate.matches(ticket.changed_at, now))
}

/// Whole days since a work item was last touched, which is the number the
/// details pane reports beside the instant. An item changed in the future —
/// clocks disagree — reads as zero rather than as a negative age.
#[must_use]
pub fn days_untouched(ticket: &Ticket, now: Timestamp) -> i64 {
    ticket.changed_at.seconds_until(now) / (24 * 60 * 60)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FacetTarget {
    /// A field's pill, named by [`FilterSchema::key`] so the target does not
    /// have to know whose field it is.
    Field(&'static str),
    More,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum FilterToken<S: FilterSchema> {
    Field {
        field: S::Field,
        value: String,
    },
    /// `-field:value`: rows the value does not match.
    Excluded {
        field: S::Field,
        value: String,
    },
    /// `is:stuck`, `has:pr`, `no:pr`, with a leading `-` when negated.
    Flag(String),
    Bookmarked,
}

impl<S: FilterSchema> FilterToken<S> {
    #[must_use]
    pub fn chip_label(&self) -> String {
        match self {
            Self::Field { field, value } => format!("{}:{value}", S::key(*field)),
            Self::Excluded { field, value } => format!("-{}:{value}", S::key(*field)),
            Self::Flag(flag) => flag.clone(),
            Self::Bookmarked => "is:bookmarked".into(),
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FilterSet<S: FilterSchema> {
    values: BTreeMap<S::Field, BTreeSet<String>>,
    /// `-field:value`: a row matching any of a field's values here is out.
    excluded: BTreeMap<S::Field, BTreeSet<String>>,
    /// `is:x`, `has:x`, `no:x`, each with a leading `-` when negated; every one
    /// must hold.
    flags: BTreeSet<String>,
    pub bookmarked: bool,
}

/// An empty set, whatever the fields are: the derive would ask the field type
/// for a default it has no reason to have.
impl<S: FilterSchema> Default for FilterSet<S> {
    fn default() -> Self {
        Self {
            values: BTreeMap::new(),
            excluded: BTreeMap::new(),
            flags: BTreeSet::new(),
            bookmarked: false,
        }
    }
}

impl<S: FilterSchema> FilterSet<S> {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        !self.bookmarked
            && self.values.values().all(BTreeSet::is_empty)
            && self.excluded.values().all(BTreeSet::is_empty)
            && self.flags.is_empty()
    }

    /// Leaves out rows a field's value matches: `-field:value`.
    pub fn exclude(&mut self, field: S::Field, value: impl Into<String>) {
        let value = value.into();
        if !value.is_empty() {
            self.excluded.entry(field).or_default().insert(value);
        }
    }

    /// Takes one `-field:value` off.
    pub fn unexclude(&mut self, field: S::Field, value: &str) {
        if let Some(values) = self.excluded.get_mut(&field) {
            values.retain(|entry| !entry.eq_ignore_ascii_case(value));
            if values.is_empty() {
                self.excluded.remove(&field);
            }
        }
    }

    /// Takes one flag off.
    pub fn remove_flag(&mut self, flag: &str) {
        self.flags.remove(&flag.to_ascii_lowercase());
    }

    /// Adds a flag, `is:stuck` or `-has:pr`, written as it reads.
    pub fn insert_flag(&mut self, flag: impl Into<String>) {
        self.flags.insert(flag.into().to_ascii_lowercase());
    }

    /// Whether the rows the flags and exclusions leave include this one.
    fn passes_flags_and_exclusions(&self, row: &S::Row, context: &MatchContext) -> bool {
        self.flags.iter().all(|flag| {
            let (negated, flag) = flag
                .strip_prefix('-')
                .map_or((false, flag.as_str()), |rest| (true, rest));
            let Some((prefix, name)) = flag.split_once(':') else {
                return true;
            };
            S::flag_matches(prefix, name, row, context) != negated
        }) && self.excluded.iter().all(|(field, values)| {
            !values
                .iter()
                .any(|value| field_matches::<S>(*field, row, value, context))
        })
    }

    #[must_use]
    pub fn selected_count(&self, field: S::Field) -> usize {
        self.values.get(&field).map_or(0, BTreeSet::len)
    }

    #[must_use]
    pub fn selected_values(&self, field: S::Field) -> Vec<String> {
        self.values
            .get(&field)
            .map(|values| values.iter().cloned().collect())
            .unwrap_or_default()
    }

    #[must_use]
    pub fn contains(&self, field: S::Field, value: &str) -> bool {
        self.values
            .get(&field)
            .is_some_and(|values| values.iter().any(|entry| entry.eq_ignore_ascii_case(value)))
    }

    pub fn insert(&mut self, field: S::Field, value: impl Into<String>) {
        let value = value.into();
        if value.is_empty() {
            return;
        }
        if self.contains(field, &value) {
            return;
        }
        self.values.entry(field).or_default().insert(value);
    }

    pub fn remove(&mut self, field: S::Field, value: &str) {
        if let Some(values) = self.values.get_mut(&field) {
            values.retain(|entry| !entry.eq_ignore_ascii_case(value));
            if values.is_empty() {
                self.values.remove(&field);
            }
        }
    }

    pub fn toggle(&mut self, field: S::Field, value: &str) {
        if self.contains(field, value) {
            self.remove(field, value);
        } else {
            self.insert(field, value);
        }
    }

    #[must_use]
    pub fn tokens(&self) -> Vec<FilterToken<S>> {
        let mut tokens = Vec::new();
        if self.bookmarked {
            tokens.push(FilterToken::Bookmarked);
        }
        tokens.extend(self.flags.iter().cloned().map(FilterToken::Flag));
        for field in S::all().iter().copied() {
            if let Some(values) = self.values.get(&field) {
                for value in values {
                    tokens.push(FilterToken::Field {
                        field,
                        value: value.clone(),
                    });
                }
            }
        }
        for field in S::all().iter().copied() {
            if let Some(values) = self.excluded.get(&field) {
                for value in values {
                    tokens.push(FilterToken::Excluded {
                        field,
                        value: value.clone(),
                    });
                }
            }
        }
        tokens
    }

    /// Whether a row passes every field of the query, read against the
    /// current instant and against nobody in particular.
    #[must_use]
    pub fn matches(&self, row: &S::Row, is_bookmarked: bool) -> bool {
        self.matches_in(row, is_bookmarked, &MatchContext::now())
    }

    /// `matches` with everything a sentinel needs to stand for something: the
    /// clock, the signed-in name, and the sprint containing today.
    #[must_use]
    pub fn matches_in(&self, row: &S::Row, is_bookmarked: bool, context: &MatchContext) -> bool {
        if self.bookmarked && !is_bookmarked {
            return false;
        }
        self.values.iter().all(|(field, values)| {
            values
                .iter()
                .any(|value| field_matches::<S>(*field, row, value, context))
        }) && self.passes_flags_and_exclusions(row, context)
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ParsedQuery<S: FilterSchema> {
    pub fuzzy: String,
    pub filters: FilterSet<S>,
}

impl<S: FilterSchema> Default for ParsedQuery<S> {
    fn default() -> Self {
        Self {
            fuzzy: String::new(),
            filters: FilterSet::default(),
        }
    }
}

impl<S: FilterSchema> ParsedQuery<S> {
    #[must_use]
    pub fn is_active(&self) -> bool {
        !self.fuzzy.is_empty() || !self.filters.is_empty()
    }
}

#[must_use]
pub fn parse_query<S: FilterSchema>(input: &str) -> ParsedQuery<S> {
    let mut filters = FilterSet::<S>::default();
    let mut fuzzy = Vec::new();
    let mut rest = input.trim_start();
    while !rest.is_empty() {
        if let Some(remaining) = take_special_filter::<S>(rest, &mut filters) {
            rest = remaining.trim_start();
            continue;
        }
        let (negated, candidate) = rest
            .strip_prefix('-')
            .map_or((false, rest), |after| (true, after));
        if let Some((field, value, remaining)) = take_field_filter::<S>(candidate) {
            // A comma between values is or, within the field: `state:doing,review`.
            // A quoted value is taken whole.
            let quoted = candidate
                .split_once(':')
                .is_some_and(|(_, after)| after.starts_with(['"', '\'']));
            let values: Vec<String> = if quoted || S::is_date(field) {
                vec![value]
            } else {
                value
                    .split(',')
                    .map(str::trim)
                    .filter(|v| !v.is_empty())
                    .map(str::to_owned)
                    .collect()
            };
            for value in values {
                if negated {
                    filters.exclude(field, value);
                } else {
                    filters.insert(field, value);
                }
            }
            rest = remaining.trim_start();
            continue;
        }
        let (term, remaining) = take_term(rest);
        if !term.is_empty() {
            fuzzy.push(term);
        }
        rest = remaining.trim_start();
    }
    ParsedQuery {
        fuzzy: fuzzy.join(" "),
        filters,
    }
}

#[must_use]
pub fn format_query<S: FilterSchema>(filters: &FilterSet<S>, fuzzy: &str) -> String {
    let mut parts: Vec<String> = filters
        .tokens()
        .into_iter()
        .map(|token| match token {
            FilterToken::Bookmarked => "is:bookmarked".into(),
            FilterToken::Flag(flag) => flag,
            FilterToken::Field { field, value } => {
                format!("{}:{}", S::key(field), quote_if_needed(&value))
            }
            FilterToken::Excluded { field, value } => {
                format!("-{}:{}", S::key(field), quote_if_needed(&value))
            }
        })
        .collect();
    let fuzzy = fuzzy.trim();
    if !fuzzy.is_empty() {
        parts.push(fuzzy.to_owned());
    }
    parts.join(" ")
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FacetValue {
    pub value: String,
    pub count: usize,
    pub selected: bool,
}

#[must_use]
pub fn facet_values<S: FilterSchema>(
    rows: &[S::Row],
    filters: &FilterSet<S>,
    field: S::Field,
    bookmarked: impl Fn(&S::Row) -> bool,
    context: &MatchContext,
) -> Vec<FacetValue> {
    if S::is_date(field) {
        return date_facets::<S>(rows, filters, field, bookmarked, context);
    }
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for ticket in rows {
        if !matches_excluding::<S>(ticket, filters, field, bookmarked(ticket), context) {
            continue;
        }
        for value in S::values(field, ticket, context) {
            *counts.entry(value).or_default() += 1;
        }
    }
    let mut facets: Vec<_> = counts
        .into_iter()
        .map(|(value, count)| FacetValue {
            selected: filters.contains(field, &value),
            value,
            count,
        })
        .collect();
    facets.sort_by(|left, right| {
        right.count.cmp(&left.count).then_with(|| {
            left.value
                .to_ascii_lowercase()
                .cmp(&right.value.to_ascii_lowercase())
        })
    });
    facets
}

/// The overlay rows for a date field: the fixed presets, followed by whatever
/// else the query already asks for, since a comparison typed into the search
/// bar has to be un-checkable from the same list it shows up in. The presets
/// keep their written order rather than sorting by count, so the windows read
/// shortest first. Counts are of the tickets the rest of the query leaves,
/// which is how the enumerated facets count too.
fn date_facets<S: FilterSchema>(
    rows: &[S::Row],
    filters: &FilterSet<S>,
    field: S::Field,
    bookmarked: impl Fn(&S::Row) -> bool,
    context: &MatchContext,
) -> Vec<FacetValue> {
    let mut values: Vec<String> = DATE_PRESETS
        .iter()
        .map(|preset| (*preset).to_owned())
        .collect();
    for selected in filters.selected_values(field) {
        if !values
            .iter()
            .any(|value| value.eq_ignore_ascii_case(&selected))
        {
            values.push(selected);
        }
    }
    let remaining: Vec<&S::Row> = rows
        .iter()
        .filter(|row| matches_excluding::<S>(row, filters, field, bookmarked(row), context))
        .collect();
    values
        .into_iter()
        .map(|value| FacetValue {
            selected: filters.contains(field, &value),
            count: remaining
                .iter()
                .filter(|row| field_matches::<S>(field, row, &value, context))
                .count(),
            value,
        })
        .collect()
}

fn matches_excluding<S: FilterSchema>(
    row: &S::Row,
    filters: &FilterSet<S>,
    excluded: S::Field,
    is_bookmarked: bool,
    context: &MatchContext,
) -> bool {
    if filters.bookmarked && !is_bookmarked {
        return false;
    }
    filters.values.iter().all(|(field, values)| {
        *field == excluded
            || values
                .iter()
                .any(|value| field_matches::<S>(*field, row, value, context))
    }) && filters.passes_flags_and_exclusions(row, context)
}

fn field_matches<S: FilterSchema>(
    field: S::Field,
    row: &S::Row,
    needle: &str,
    context: &MatchContext,
) -> bool {
    if let Some(instant) = S::date_value(field, row) {
        return DatePredicate::parse(needle)
            .is_some_and(|predicate| predicate.matches(instant, context.now));
    }
    if S::is_number(field) {
        return S::number_value(field, row, context)
            .is_some_and(|value| number_matches::<S>(field, needle, value, context));
    }
    if let Some(sentinel) = S::sentinel(field, needle) {
        return S::matches_sentinel(field, sentinel, row, context);
    }
    S::values(field, row, context)
        .iter()
        .any(|value| value.eq_ignore_ascii_case(needle) || path_segment_matches(value, needle))
}

/// Whether `value` satisfies a number comparison written as `>5`, `>=5`,
/// `<3`, `<=3` or `5`, a `d` after the number allowed (`moved:>5d`), and a
/// bound the field names (`age:>p85`).
fn number_matches<S: FilterSchema>(
    field: S::Field,
    needle: &str,
    value: i64,
    context: &MatchContext,
) -> bool {
    let (operator, rest) = Comparison::take(needle.trim())
        .map_or((None, needle.trim()), |(op, rest)| (Some(op), rest));
    let rest = rest.trim().trim_end_matches(['d', 'D']);
    let Some(bound) = rest
        .parse::<i64>()
        .ok()
        .or_else(|| S::named_bound(field, rest, context))
    else {
        return false;
    };
    operator.map_or(value == bound, |operator| operator.holds(value, bound))
}

/// Whether a value reads as a number comparison: an operator or none, then a
/// number or a named bound such as `p85`.
fn is_number_value(value: &str) -> bool {
    let rest = Comparison::take(value.trim())
        .map_or(value.trim(), |(_, rest)| rest)
        .trim();
    let rest = rest.trim_end_matches(['d', 'D']);
    !rest.is_empty()
        && (rest.chars().all(|c| c.is_ascii_digit())
            || rest.strip_prefix(['p', 'P']).is_some_and(|digits| {
                !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit())
            }))
}

fn path_segment_matches(value: &str, needle: &str) -> bool {
    path_leaf(value).eq_ignore_ascii_case(needle)
}

fn take_special_filter<'a, S: FilterSchema>(
    input: &'a str,
    filters: &mut FilterSet<S>,
) -> Option<&'a str> {
    let (negated, input) = input
        .strip_prefix('-')
        .map_or((false, input), |rest| (true, rest));
    let (key, after_colon) = take_key(input)?;
    let is_flag = ["is", "has", "no"]
        .iter()
        .any(|prefix| key.eq_ignore_ascii_case(prefix));
    if !is_flag {
        return None;
    }
    let (value, rest) = take_value(after_colon)?;
    if !negated
        && key.eq_ignore_ascii_case("is")
        && (value.eq_ignore_ascii_case("bookmarked") || value.eq_ignore_ascii_case("bookmark"))
    {
        filters.bookmarked = true;
        return Some(rest);
    }
    if S::knows_flag(key, &value) {
        let flag = format!("{}{}:{}", if negated { "-" } else { "" }, key, value);
        filters.insert_flag(flag);
        return Some(rest);
    }
    None
}

fn take_field_filter<S: FilterSchema>(input: &str) -> Option<(S::Field, String, &str)> {
    let (key, after_colon) = take_key(input)?;
    let field = S::parse(key)?;
    let (value, rest) = take_value(after_colon)?;
    if value.is_empty() {
        return None;
    }
    if S::is_date(field) && DatePredicate::parse(&value).is_none() {
        return None;
    }
    if S::is_number(field) && !value.split(',').all(is_number_value) {
        return None;
    }
    Some((field, value, rest))
}

/// The `key:` a `field:value` pair opens with, and the input after the colon.
/// `None` when the input does not start with a word and a colon.
fn take_key(input: &str) -> Option<(&str, &str)> {
    let len = input
        .chars()
        .take_while(|character| character.is_ascii_alphabetic())
        .count();
    if len == 0 {
        return None;
    }
    let (key, rest) = input.split_at(len);
    rest.strip_prefix(':').map(|after_colon| (key, after_colon))
}

/// One value: quoted, or bare up to the next space. `None` for an empty one.
fn take_value(input: &str) -> Option<(String, &str)> {
    let (value, rest) = take_term(input);
    (!value.is_empty()).then_some((value, rest))
}

/// One term: quoted, or bare up to the next space, which for an input that
/// opens with a space is the empty term.
fn take_term(input: &str) -> (String, &str) {
    take_quoted(input).unwrap_or_else(|| {
        let len = input
            .chars()
            .take_while(|character| !character.is_whitespace())
            .map(char::len_utf8)
            .sum();
        (input[..len].to_owned(), &input[len..])
    })
}

/// One quoted value, with the quotes taken off and the escapes undone, and the
/// rest of the input after the closing quote. `None` when the input does not
/// open with a quote or never closes it, which is what sends the caller to the
/// bare reader.
///
/// A backslash escapes only another backslash or the quote that opened the
/// value. Before anything else it is a literal backslash, because every area
/// and iteration path Azure DevOps hands back is backslash-separated and
/// `iteration:"development\Sprint 1"` is what somebody types. The escaped
/// spelling keeps its meaning, so what [`quote_if_needed`] writes still reads
/// back unchanged.
fn take_quoted(input: &str) -> Option<(String, &str)> {
    let quote = input.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let mut output = String::new();
    let mut escaped = false;
    for (index, character) in input.char_indices().skip(1) {
        if escaped {
            if character != '\\' && character != quote {
                output.push('\\');
            }
            output.push(character);
            escaped = false;
            continue;
        }
        if character == '\\' {
            escaped = true;
            continue;
        }
        if character == quote {
            let rest = &input[index + character.len_utf8()..];
            return Some((output, rest));
        }
        output.push(character);
    }
    None
}

/// One filter value, written so [`take_value`] reads it back unchanged.
///
/// A value is quoted when leaving it bare would split it or read as something
/// else, and inside the quotes a backslash and the quote character are both
/// escaped, because that is what [`take_quoted`] undoes. Escaping the
/// backslash first matters: doing it second would escape the ones just written
/// in front of the quotes. Outside quotes nothing is escaped, and nothing needs
/// to be — the bare reader takes every character up to the next space, the
/// backslash in an unspaced area path included.
fn quote_if_needed(value: &str) -> String {
    if value
        .chars()
        .any(|character| character.is_whitespace() || character == ':' || character == '"')
    {
        format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
    } else {
        value.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::timestamp::ts;

    fn ticket(state: &str, work_item_type: &str, assignee: Option<&str>, tag: &str) -> Ticket {
        Ticket {
            work_item_type: work_item_type.into(),
            title: "Fix search".into(),
            state: state.into(),
            assigned_to: assignee.map(str::to_owned),
            priority: Some(1),
            area_path: "Atlas\\Platform".into(),
            tags: vec![tag.into()],
            changed_at: ts("2026-01-02T00:00:00Z"),
            ..Ticket::fixture(1, "Fix search")
        }
    }

    fn dated(created: &str, changed: &str) -> Ticket {
        Ticket {
            created_at: ts(created),
            changed_at: ts(changed),
            ..ticket("Active", "Bug", Some("Avery"), "rust")
        }
    }

    #[test]
    fn the_query_grammar_parses_filters_and_formats_them_back() {
        let parsed =
            parse_query::<WorkItemSchema>("state:active type:bug assignee:\"Avery Chen\" search");

        assert_eq!(parsed.fuzzy, "search");
        assert!(parsed.filters.contains(FilterField::State, "active"));
        assert!(parsed.filters.contains(FilterField::Type, "bug"));
        assert!(parsed.filters.contains(FilterField::Assignee, "Avery Chen"));

        let unknown = parse_query::<WorkItemSchema>("foo:bar state:new");
        assert_eq!(unknown.fuzzy, "foo:bar");
        assert!(unknown.filters.contains(FilterField::State, "new"));

        let bookmarked = parse_query::<WorkItemSchema>("is:bookmarked priority:1");
        assert!(bookmarked.filters.bookmarked);
        assert_eq!(
            format_query(&bookmarked.filters, "alpha"),
            "is:bookmarked priority:1 alpha"
        );
    }

    #[test]
    fn a_value_holding_a_backslash_or_a_quote_round_trips_through_the_query_text() {
        // Every area and iteration path Azure DevOps hands back is
        // backslash-separated, so the writer and the reader have to agree about
        // what a backslash inside quotes means.
        for value in [
            "Atlas\\Sprint 1",
            "Atlas\\Sub\\Sprint 1",
            "say \"when\" now",
            "Atlas\\say \"when\"",
            "Atlas\\Sprint 1\\",
            "Atlas\\Sprint1",
            "Atlas\\Sprint1\\",
        ] {
            let mut filters = FilterSet::<WorkItemSchema>::default();
            filters.insert(FilterField::Iteration, value.to_owned());

            let written = format_query(&filters, "");
            let read = parse_query::<WorkItemSchema>(&written);

            assert_eq!(
                read.filters, filters,
                "{value:?} did not survive the round trip through {written:?}"
            );
            assert!(read.fuzzy.is_empty(), "{value:?} leaked into {written:?}");
        }
    }

    #[test]
    fn a_backslash_typed_once_in_a_quoted_value_is_kept() {
        // What somebody types by hand, and what the writer emits for the same
        // value, both have to land on the path itself.
        for typed in [
            "iteration:\"Atlas\\Sprint 1\"",
            "iteration:\"Atlas\\\\Sprint 1\"",
        ] {
            let parsed = parse_query::<WorkItemSchema>(typed);
            assert!(
                parsed
                    .filters
                    .contains(FilterField::Iteration, "Atlas\\Sprint 1"),
                "{typed} should select the Sprint 1 path, got {:?}",
                parsed.filters
            );
            assert!(parsed.fuzzy.is_empty(), "{typed} left fuzzy text behind");
        }

        // The quote character keeps its escape, so a value can still hold one.
        let quoted = parse_query::<WorkItemSchema>("state:\"say \\\"when\\\"\"");
        assert!(quoted.filters.contains(FilterField::State, "say \"when\""));

        // A quote that never closes is not a quoted value at all, and the bare
        // reader takes it as written.
        let unterminated = parse_query::<WorkItemSchema>("state:\"Atlas\\Sprint");
        assert!(
            unterminated
                .filters
                .contains(FilterField::State, "\"Atlas\\Sprint"),
            "{:?}",
            unterminated.filters
        );

        // take_term shares the reader, so a fuzzy term behaves the same way.
        assert_eq!(
            parse_query::<WorkItemSchema>("\"Atlas\\Sprint 1\"").fuzzy,
            "Atlas\\Sprint 1"
        );
    }

    #[test]
    fn toggling_an_iteration_facet_selects_the_rows_it_was_built_from() {
        let here = ticket("Active", "Bug", Some("Avery"), "rust");
        let elsewhere = Ticket {
            iteration_path: "Atlas\\Sprint 2".into(),
            ..here.clone()
        };
        let tickets = [here.clone(), elsewhere.clone()];
        let now = ts("2026-02-01T00:00:00Z");
        let context = MatchContext::at(now);

        // The facet lists the full path, which is what a toggle writes.
        let facets = facet_values::<WorkItemSchema>(
            &tickets,
            &FilterSet::<WorkItemSchema>::default(),
            FilterField::Iteration,
            |_| false,
            &context,
        );
        let paths: Vec<&str> = facets.iter().map(|facet| facet.value.as_str()).collect();
        assert_eq!(paths, ["Atlas\\Sprint 1", "Atlas\\Sprint 2"]);

        let mut filters = FilterSet::<WorkItemSchema>::default();
        filters.toggle(FilterField::Iteration, "Atlas\\Sprint 1");
        let reread = parse_query::<WorkItemSchema>(&format_query(&filters, "")).filters;

        assert!(
            reread.matches_in(&here, false, &MatchContext::at(now)),
            "the row the facet was built from is still selected"
        );
        assert!(
            !reread.matches_in(&elsewhere, false, &MatchContext::at(now)),
            "a sibling sprint is not"
        );
    }

    #[test]
    fn same_field_values_are_or_and_different_fields_are_and() {
        let parsed = parse_query::<WorkItemSchema>("state:active state:new type:bug");
        let active = ticket("Active", "Bug", Some("Avery"), "rust");
        let news = ticket("New", "Bug", Some("Avery"), "rust");
        let task = ticket("Active", "Task", Some("Avery"), "rust");

        assert!(parsed.filters.matches(&active, false));
        assert!(parsed.filters.matches(&news, false));
        assert!(!parsed.filters.matches(&task, false));
    }

    #[test]
    fn unassigned_and_path_segments_and_tags_match() {
        let parsed = parse_query::<WorkItemSchema>("assignee:unassigned area:Platform tag:rust");
        let matching = ticket("Active", "Bug", None, "rust");
        let other = ticket("Active", "Bug", Some("Avery"), "docs");

        assert!(parsed.filters.matches(&matching, false));
        assert!(!parsed.filters.matches(&other, false));
    }

    #[test]
    fn repo_matches_the_repositories_the_context_says_a_work_item_is_linked_to() {
        use crate::model::TicketKey;

        let key = |id| TicketKey {
            organization: "demo".into(),
            id,
        };
        let link = |id, kind| ArtifactLink {
            work_item: key(id),
            kind,
            name: String::new(),
        };
        let repos = repos_by_item(
            &[
                link(
                    1,
                    ArtifactKind::PullRequest {
                        repo_id: "bbb".into(),
                        id: 7,
                    },
                ),
                link(
                    1,
                    ArtifactKind::Branch {
                        repo_id: "aaa".into(),
                        name: "1-fix".into(),
                    },
                ),
                link(
                    1,
                    ArtifactKind::Commit {
                        repo_id: "aaa".into(),
                        sha: "abc".into(),
                    },
                ),
                link(2, ArtifactKind::Build(3)),
            ],
            |id| match id {
                "aaa" => Some("repo-aaa"),
                "bbb" => Some("repo-bbb"),
                _ => None,
            },
        );
        assert_eq!(
            repos.get(&1).map(Vec::as_slice),
            Some(["repo-aaa".to_owned(), "repo-bbb".to_owned()].as_slice()),
            "the branch's repository leads, and a repository is named once"
        );
        assert_eq!(repos.get(&2), None, "a build names no repository");

        let context = MatchContext::now().with_repos(repos);
        let parsed = parse_query::<WorkItemSchema>("repo:Repo-BBB");
        let linked = ticket("Active", "Bug", None, "rust");
        let other = Ticket::fixture(2, "Elsewhere");
        assert!(parsed.filters.matches_in(&linked, false, &context));
        assert!(!parsed.filters.matches_in(&other, false, &context));
        let facets = facet_values::<WorkItemSchema>(
            &[linked, other],
            &parsed.filters,
            FilterField::Repo,
            |_| false,
            &context,
        );
        assert_eq!(
            facets
                .iter()
                .map(|facet| (facet.value.as_str(), facet.count))
                .collect::<Vec<_>>(),
            vec![("repo-aaa", 1), ("repo-bbb", 1)]
        );
    }

    #[test]
    fn facet_counts_ignore_the_field_being_faceted() {
        let tickets = vec![
            ticket("Active", "Bug", Some("Avery"), "rust"),
            ticket("Active", "Task", Some("Avery"), "rust"),
            ticket("New", "Bug", Some("Avery"), "rust"),
        ];
        let filters = parse_query::<WorkItemSchema>("type:bug").filters;
        let facets = facet_values::<WorkItemSchema>(
            &tickets,
            &filters,
            FilterField::Type,
            |_| false,
            &MatchContext::now(),
        );

        let bug = facets.iter().find(|facet| facet.value == "Bug").unwrap();
        let task = facets.iter().find(|facet| facet.value == "Task").unwrap();
        assert_eq!(bug.count, 2);
        assert_eq!(task.count, 1);
        assert!(bug.selected);
        assert!(!task.selected);
    }

    #[test]
    fn date_values_parse_every_unit_and_both_comparison_directions() {
        let now = ts("2026-08-29T12:00:00Z");
        let holds = |value: &str, changed: &str| {
            DatePredicate::parse(value)
                .unwrap_or_else(|| panic!("{value} should parse"))
                .matches(ts(changed), now)
        };

        assert!(holds("<30m", "2026-08-29T11:45:00Z"));
        assert!(!holds("<30m", "2026-08-29T11:15:00Z"));
        assert!(holds("<2h", "2026-08-29T10:30:00Z"));
        assert!(holds(">2h", "2026-08-29T09:00:00Z"));
        assert!(holds("<7d", "2026-08-25T12:00:00Z"));
        assert!(holds(">14d", "2026-08-01T12:00:00Z"));
        assert!(holds("<2w", "2026-08-20T12:00:00Z"));
        assert!(!holds(">2w", "2026-08-20T12:00:00Z"));
        assert!(holds("<24H", "2026-08-29T00:00:00Z"), "units ignore case");

        assert_eq!(
            DatePredicate::parse("7d"),
            None,
            "a bare duration carries no direction"
        );
        assert_eq!(DatePredicate::parse("<7y"), None, "years are not a unit");
        assert_eq!(DatePredicate::parse("<"), None);
        assert_eq!(DatePredicate::parse("<d"), None);
    }

    #[test]
    fn a_span_written_forward_compares_against_a_date_still_to_come() {
        let now = ts("2026-08-29T12:00:00Z");
        let holds = |value: &str, expires: &str| {
            DatePredicate::parse(value)
                .unwrap_or_else(|| panic!("{value} should parse"))
                .matches(ts(expires), now)
        };

        // What "expiring within thirty days" is written as, and it takes in
        // what has expired already: both are past the instant thirty days out.
        assert!(holds("<+30d", "2026-09-10T12:00:00Z"));
        assert!(holds("<+30d", "2026-08-01T12:00:00Z"));
        assert!(!holds("<+30d", "2026-12-01T12:00:00Z"));
        assert!(holds(">+30d", "2026-12-01T12:00:00Z"));
        assert!(holds("<=+30d", "2026-09-28T12:00:00Z"), "the edge is taken");

        // An age cannot say the same thing: everything still to come has an
        // age of nought, whether it falls tomorrow or next year.
        assert!(holds("<30d", "2026-12-01T12:00:00Z"));
        assert_eq!(DatePredicate::parse("<+7y"), None, "years are not a unit");
        assert_eq!(DatePredicate::parse("<+"), None);
    }

    #[test]
    fn inclusive_bounds_take_the_edge_and_strict_ones_leave_it() {
        let now = ts("2026-08-29T12:00:00Z");
        let a_day_old = ts("2026-08-28T12:00:00Z");
        let holds = |value: &str| DatePredicate::parse(value).unwrap().matches(a_day_old, now);

        assert!(holds("<=24h"));
        assert!(holds(">=24h"));
        assert!(!holds("<24h"));
        assert!(!holds(">24h"));
    }

    #[test]
    fn absolute_date_values_compare_against_utc_midnight() {
        let now = ts("2026-08-29T12:00:00Z");
        let august = dated("2026-08-01T00:00:01Z", "2026-08-29T00:00:00Z");
        let july = dated("2026-07-30T00:00:00Z", "2026-08-29T00:00:00Z");

        let after = parse_query::<WorkItemSchema>("created:>2026-08-01").filters;
        assert!(after.matches_in(&august, false, &MatchContext::at(now)));
        assert!(!after.matches_in(&july, false, &MatchContext::at(now)));

        let before = parse_query::<WorkItemSchema>("created:<2026-08-01").filters;
        assert!(!before.matches_in(&august, false, &MatchContext::at(now)));
        assert!(before.matches_in(&july, false, &MatchContext::at(now)));
    }

    #[test]
    fn relative_date_filters_are_measured_from_the_instant_they_are_matched_against() {
        let today = parse_query::<WorkItemSchema>("changed:<24h").filters;
        let stale = parse_query::<WorkItemSchema>("changed:>14d").filters;
        let ticket = dated("2026-01-01T00:00:00Z", "2026-08-29T09:00:00Z");

        let same_day = ts("2026-08-29T12:00:00Z");
        assert!(today.matches_in(&ticket, false, &MatchContext::at(same_day)));
        assert!(!stale.matches_in(&ticket, false, &MatchContext::at(same_day)));

        let three_weeks_on = ts("2026-09-19T12:00:00Z");
        assert!(
            !today.matches_in(&ticket, false, &MatchContext::at(three_weeks_on)),
            "a saved query reads against the clock, not the day it was written"
        );
        assert!(stale.matches_in(&ticket, false, &MatchContext::at(three_weeks_on)));
    }

    #[test]
    fn the_stale_threshold_is_exclusive_so_the_boundary_day_is_not_yet_stale() {
        let now = ts("2026-08-29T12:00:00Z");
        let changed = |changed: &str| dated("2026-01-01T00:00:00Z", changed);

        assert!(
            !is_stale(&changed("2026-08-15T12:00:00Z"), 14, now),
            "exactly fourteen days is the bound, and > does not take its edge"
        );
        assert!(
            is_stale(&changed("2026-08-15T11:59:59Z"), 14, now),
            "a second past the bound crosses it"
        );
        assert!(is_stale(&changed("2026-08-14T12:00:00Z"), 14, now));
        assert!(!is_stale(&changed("2026-08-28T12:00:00Z"), 14, now));
    }

    #[test]
    fn finished_work_is_never_stale_however_long_it_has_sat() {
        let now = ts("2026-08-29T12:00:00Z");
        let ancient = |state: &str| Ticket {
            changed_at: ts("2025-01-01T00:00:00Z"),
            ..ticket(state, "Bug", Some("Avery"), "rust")
        };

        assert!(is_stale(&ancient("To Do"), 14, now));
        assert!(is_stale(&ancient("Active"), 14, now));
        assert!(is_stale(&ancient("Resolved"), 14, now));
        assert!(
            !is_stale(&ancient("Done"), 14, now),
            "nobody is waiting on completed work"
        );
        assert!(!is_stale(&ancient("Closed"), 14, now));
        assert!(!is_stale(&ancient("Removed"), 14, now));
    }

    #[test]
    fn the_stale_highlight_and_the_changed_filter_agree_on_the_same_data() {
        let now = ts("2026-08-29T12:00:00Z");
        let items = [
            dated("2026-01-01T00:00:00Z", "2026-08-29T11:00:00Z"),
            dated("2026-01-01T00:00:00Z", "2026-08-15T12:00:00Z"),
            dated("2026-01-01T00:00:00Z", "2026-08-14T12:00:00Z"),
            dated("2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z"),
        ];
        let age_only = parse_query::<WorkItemSchema>("changed:>14d").filters;
        let whole = parse_query::<WorkItemSchema>(&stale_query(14)).filters;

        for item in &items {
            assert_eq!(
                is_stale(item, 14, now),
                age_only.matches_in(item, false, &MatchContext::at(now)),
                "the highlight is the changed:>14d comparison for open work: {item:?}"
            );
            assert_eq!(
                is_stale(item, 14, now),
                whole.matches_in(item, false, &MatchContext::at(now)),
                "and the whole query for it is what the palette reports: {item:?}"
            );
        }

        let finished = Ticket {
            state: "Done".into(),
            ..dated("2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z")
        };
        assert!(
            age_only.matches_in(&finished, false, &MatchContext::at(now))
                && !is_stale(&finished, 14, now),
            "the age halves agree; only state:@open holds the finished item back"
        );
        assert!(!whole.matches_in(&finished, false, &MatchContext::at(now)));
    }

    #[test]
    fn the_stale_query_reads_as_the_built_in_view_writes_it() {
        assert_eq!(stale_bound(21), ">21d");
        assert_eq!(stale_query(21), "changed:>21d state:@open");
        assert!(
            DatePredicate::parse(&stale_bound(21)).is_some(),
            "the bound the highlight builds is one the query language parses"
        );
    }

    #[test]
    fn days_untouched_counts_whole_days_and_never_goes_negative() {
        let now = ts("2026-08-29T12:00:00Z");
        let changed = |changed: &str| dated("2026-01-01T00:00:00Z", changed);

        assert_eq!(days_untouched(&changed("2026-08-08T12:00:00Z"), now), 21);
        assert_eq!(
            days_untouched(&changed("2026-08-08T11:00:00Z"), now),
            21,
            "a part day does not round up to the next one"
        );
        assert_eq!(days_untouched(&changed("2026-08-29T11:00:00Z"), now), 0);
        assert_eq!(
            days_untouched(&changed("2026-09-30T12:00:00Z"), now),
            0,
            "a work item changed in the future has no age to report"
        );
    }

    #[test]
    fn several_date_values_in_one_field_or_together() {
        let now = ts("2026-08-29T12:00:00Z");
        let filters = parse_query::<WorkItemSchema>("changed:<24h changed:>14d").filters;
        let fresh = dated("2026-01-01T00:00:00Z", "2026-08-29T11:00:00Z");
        let stale = dated("2026-01-01T00:00:00Z", "2026-08-01T00:00:00Z");
        let middling = dated("2026-01-01T00:00:00Z", "2026-08-25T00:00:00Z");

        assert!(filters.matches_in(&fresh, false, &MatchContext::at(now)));
        assert!(filters.matches_in(&stale, false, &MatchContext::at(now)));
        assert!(!filters.matches_in(&middling, false, &MatchContext::at(now)));
    }

    #[test]
    fn date_chips_read_as_typed_and_round_trip_through_the_query_text() {
        let parsed = parse_query::<WorkItemSchema>("changed:<7d created:>2026-08-01 rust");
        let labels: Vec<String> = parsed
            .filters
            .tokens()
            .iter()
            .map(FilterToken::chip_label)
            .collect();

        assert_eq!(labels, vec!["changed:<7d", "created:>2026-08-01"]);

        let formatted = format_query(&parsed.filters, &parsed.fuzzy);
        assert_eq!(formatted, "changed:<7d created:>2026-08-01 rust");
        assert_eq!(parse_query::<WorkItemSchema>(&formatted), parsed);
    }

    #[test]
    fn a_date_value_that_is_not_a_comparison_stays_fuzzy_text() {
        let parsed = parse_query::<WorkItemSchema>("changed:soon state:active");

        assert_eq!(parsed.fuzzy, "changed:soon");
        assert!(
            parsed
                .filters
                .selected_values(FilterField::Changed)
                .is_empty()
        );
        assert!(parsed.filters.contains(FilterField::State, "active"));
    }

    #[test]
    fn the_filter_overlay_offers_date_presets_instead_of_an_enumerated_list() {
        let now = ts("2026-08-29T12:00:00Z");
        let tickets = vec![
            dated("2026-08-28T00:00:00Z", "2026-08-29T09:00:00Z"),
            dated("2026-01-01T00:00:00Z", "2026-08-01T00:00:00Z"),
        ];
        let filters = parse_query::<WorkItemSchema>("changed:>14d").filters;
        let facets = facet_values::<WorkItemSchema>(
            &tickets,
            &filters,
            FilterField::Changed,
            |_| false,
            &MatchContext::at(now),
        );
        let values: Vec<&str> = facets.iter().map(|facet| facet.value.as_str()).collect();

        assert_eq!(
            values,
            vec!["<24h", "<7d", "<14d", "<30d", ">14d"],
            "presets keep their order and a typed value stays un-checkable"
        );
        assert_eq!(facets[0].count, 1);
        assert_eq!(facets[3].count, 2);
        assert!(facets[4].selected);
        assert!(!facets[0].selected);
    }

    #[test]
    fn the_me_sentinel_stands_for_whoever_the_context_is_signed_in_as() {
        let now = ts("2026-08-29T12:00:00Z");
        let filters = parse_query::<WorkItemSchema>("assignee:@me").filters;
        let mine = ticket("Active", "Bug", Some("  avery CHEN "), "rust");
        let theirs = ticket("Active", "Bug", Some("Jordan Patel"), "rust");
        let nobodys = ticket("Active", "Bug", None, "rust");

        let signed_in = MatchContext::at(now).with_me(Some("Avery Chen".into()));
        assert!(
            filters.matches_in(&mine, false, &signed_in),
            "casing and padding do not make it somebody else"
        );
        assert!(!filters.matches_in(&theirs, false, &signed_in));
        assert!(!filters.matches_in(&nobodys, false, &signed_in));

        let signed_out = MatchContext::at(now);
        assert!(
            !filters.matches_in(&mine, false, &signed_out),
            "with no name known @me is nobody rather than everybody"
        );
        assert!(!filters.matches_in(&nobodys, false, &signed_out));
    }

    #[test]
    fn the_me_sentinel_follows_the_name_it_is_handed_rather_than_the_one_it_was_saved_beside() {
        let now = ts("2026-08-29T12:00:00Z");
        let filters = parse_query::<WorkItemSchema>("assignee:@me").filters;
        let jordans = ticket("Active", "Bug", Some("Jordan Patel"), "rust");

        assert!(!filters.matches_in(
            &jordans,
            false,
            &MatchContext::at(now).with_me(Some("Avery Chen".into()))
        ));
        assert!(
            filters.matches_in(
                &jordans,
                false,
                &MatchContext::at(now).with_me(Some("Jordan Patel".into()))
            ),
            "the same saved query means somebody else once somebody else is signed in"
        );
    }

    #[test]
    fn the_none_sentinel_keeps_only_the_work_nobody_owns() {
        let now = ts("2026-08-29T12:00:00Z");
        let filters = parse_query::<WorkItemSchema>("assignee:@none").filters;
        let context = MatchContext::at(now).with_me(Some("Avery Chen".into()));

        assert!(filters.matches_in(&ticket("Active", "Bug", None, "rust"), false, &context));
        assert!(!filters.matches_in(
            &ticket("Active", "Bug", Some("Avery Chen"), "rust"),
            false,
            &context
        ));
    }

    #[test]
    fn the_current_sentinel_follows_the_sprint_the_context_names() {
        let now = ts("2026-08-29T12:00:00Z");
        let filters = parse_query::<WorkItemSchema>("iteration:@current").filters;
        let sprint_one = ticket("Active", "Bug", Some("Avery"), "rust");
        let sprint_two = Ticket {
            iteration_path: "Atlas\\Sprint 2".into(),
            ..sprint_one.clone()
        };

        let first = MatchContext::at(now).with_current_iterations(vec!["Atlas\\Sprint 1".into()]);
        assert!(filters.matches_in(&sprint_one, false, &first));
        assert!(!filters.matches_in(&sprint_two, false, &first));

        let rolled_over =
            MatchContext::at(now).with_current_iterations(vec!["Atlas\\Sprint 2".into()]);
        assert!(!filters.matches_in(&sprint_one, false, &rolled_over));
        assert!(
            filters.matches_in(&sprint_two, false, &rolled_over),
            "the query is unchanged; the sprint under it moved on"
        );

        let two_teams = MatchContext::at(now)
            .with_current_iterations(vec!["Atlas\\Sprint 1".into(), "Atlas\\Sprint 2".into()]);
        assert!(
            filters.matches_in(&sprint_one, false, &two_teams)
                && filters.matches_in(&sprint_two, false, &two_teams),
            "two teams in different sprints are both current"
        );

        assert!(
            !filters.matches_in(&sprint_one, false, &MatchContext::at(now)),
            "with no sprint scheduled @current is no sprint at all"
        );
    }

    #[test]
    fn the_past_future_and_backlog_sentinels_read_the_tree_against_today() {
        use crate::classification::{ClassificationNode, NodeKind};

        let now = ts("2026-09-11T12:00:00Z");
        let sprint = |name: &str, start: &str, finish: &str| ClassificationNode {
            start_date: Some(ts(&format!("{start}T00:00:00Z"))),
            finish_date: Some(ts(&format!("{finish}T00:00:00Z"))),
            ..ClassificationNode::new(NodeKind::Iteration, format!("Atlas\\{name}"), 1)
        };
        let nodes = vec![
            ClassificationNode::new(NodeKind::Iteration, "Atlas", 0),
            sprint("Sprint 1", "2026-08-24", "2026-09-04"),
            sprint("Sprint 2", "2026-09-07", "2026-09-18"),
            sprint("Sprint 3", "2026-09-21", "2026-10-02"),
        ];
        let context = MatchContext::at(now)
            .with_sprints(SprintCalendar::new(&nodes, vec!["Atlas\\Sprint 2".into()]));
        let row = |path: &str| Ticket {
            iteration_path: path.into(),
            ..ticket("Active", "Bug", Some("Avery"), "rust")
        };
        let matches = |query: &str, path: &str, context: &MatchContext| {
            parse_query::<WorkItemSchema>(query)
                .filters
                .matches_in(&row(path), false, context)
        };

        assert!(matches("iteration:@past", "Atlas\\Sprint 1", &context));
        assert!(!matches("iteration:@past", "Atlas\\Sprint 2", &context));
        assert!(matches("iteration:@current", "Atlas\\Sprint 2", &context));
        assert!(matches("iteration:@future", "Atlas\\Sprint 3", &context));
        assert!(!matches("iteration:@future", "Atlas\\Sprint 1", &context));
        assert!(matches("iteration:@backlog", "Atlas", &context));
        assert!(!matches("iteration:@backlog", "Atlas\\Sprint 1", &context));
        assert!(
            matches("iteration:@past iteration:@backlog", "Atlas", &context)
                && matches(
                    "iteration:@past iteration:@backlog",
                    "Atlas\\Sprint 1",
                    &context
                ),
            "two values in one field are ORed, sentinels included"
        );
        assert!(
            matches("sprint:@past", "Atlas\\Sprint 1", &context),
            "`sprint:` is the same field"
        );

        let unread = MatchContext::at(now).with_current_iterations(vec!["Atlas\\Sprint 2".into()]);
        assert!(matches("iteration:@current", "Atlas\\Sprint 2", &unread));
        assert!(
            !matches("iteration:@past", "Atlas\\Sprint 1", &unread)
                && !matches("iteration:@backlog", "Atlas", &unread),
            "before the tree is read the other three name nothing rather than everything"
        );
    }

    #[test]
    fn the_open_sentinel_reads_the_state_category_rather_than_the_state_name() {
        let now = ts("2026-08-29T12:00:00Z");
        let filters = parse_query::<WorkItemSchema>("state:@open").filters;
        let context = MatchContext::at(now);
        let in_state = |state: &str| {
            filters.matches_in(
                &ticket(state, "Bug", Some("Avery"), "rust"),
                false,
                &context,
            )
        };

        assert!(in_state("To Do"));
        assert!(in_state("Doing"));
        assert!(in_state("Active"));
        assert!(in_state("Resolved"));
        assert!(
            in_state("Needs triage"),
            "an unclassified state is not over"
        );
        assert!(!in_state("Done"));
        assert!(!in_state("Closed"));
        assert!(!in_state("Removed"));
    }

    #[test]
    fn a_sentinel_written_on_a_field_that_has_none_stays_an_ordinary_value() {
        let now = ts("2026-08-29T12:00:00Z");
        let context = MatchContext::at(now).with_me(Some("Avery Chen".into()));
        let subject = ticket("Active", "Bug", Some("Avery Chen"), "rust");

        assert_eq!(WorkItemSchema::sentinel(FilterField::Type, "@me"), None);
        assert!(
            !parse_query::<WorkItemSchema>("type:@me")
                .filters
                .matches_in(&subject, false, &context),
            "no work item type is named @me"
        );
        assert_eq!(
            WorkItemSchema::sentinel(FilterField::Assignee, "@nobody"),
            None
        );
        assert_eq!(
            WorkItemSchema::sentinel(FilterField::Assignee, "@ME"),
            Some(Sentinel::Me),
            "a sentinel is read without regard to case"
        );
    }

    #[test]
    fn sentinel_chips_read_as_typed_and_round_trip_through_the_query_text() {
        let parsed = parse_query::<WorkItemSchema>(
            "assignee:@me iteration:@current state:@open changed:>14d rust",
        );
        let labels: Vec<String> = parsed
            .filters
            .tokens()
            .iter()
            .map(FilterToken::chip_label)
            .collect();

        assert_eq!(
            labels,
            vec![
                "state:@open",
                "assignee:@me",
                "iteration:@current",
                "changed:>14d"
            ]
        );

        let formatted = format_query(&parsed.filters, &parsed.fuzzy);
        assert_eq!(
            formatted,
            "state:@open assignee:@me iteration:@current changed:>14d rust"
        );
        assert_eq!(parse_query::<WorkItemSchema>(&formatted), parsed);
    }

    #[test]
    fn facet_counts_are_taken_against_the_sentinels_the_rest_of_the_query_holds() {
        let now = ts("2026-08-29T12:00:00Z");
        let tickets = vec![
            ticket("Active", "Bug", Some("Avery Chen"), "rust"),
            ticket("Active", "Task", Some("Avery Chen"), "rust"),
            ticket("Active", "Bug", Some("Jordan Patel"), "rust"),
        ];
        let filters = parse_query::<WorkItemSchema>("assignee:@me").filters;
        let facets = facet_values::<WorkItemSchema>(
            &tickets,
            &filters,
            FilterField::Type,
            |_| false,
            &MatchContext::at(now).with_me(Some("Avery Chen".into())),
        );

        let count = |value: &str| {
            facets
                .iter()
                .find(|facet| facet.value == value)
                .map_or(0, |facet| facet.count)
        };
        assert_eq!(count("Bug"), 1, "Jordan's bug is not mine");
        assert_eq!(count("Task"), 1);
    }
}

#[cfg(test)]
mod id_filter_tests {
    use super::*;
    use crate::model::Ticket;

    fn ticket(id: i64, title: &str) -> Ticket {
        Ticket {
            web_url: String::new(),
            ..Ticket::fixture(id, title)
        }
    }

    #[test]
    fn an_id_filter_lists_exactly_the_work_items_it_names() {
        let rows = [
            ticket(613, "First"),
            ticket(614, "Second"),
            ticket(615, "Third"),
        ];
        let parsed = parse_query::<WorkItemSchema>("id:613 id:614");
        let context = MatchContext::now();

        let matched: Vec<i64> = rows
            .iter()
            .filter(|row| parsed.filters.matches_in(row, false, &context))
            .map(|row| row.key.id)
            .collect();
        assert_eq!(matched, [613, 614], "ids are ORed the way any field is");

        assert_eq!(
            format_query(&parsed.filters, ""),
            "id:613 id:614",
            "and the query round-trips through the chips"
        );
        assert_eq!(
            parsed
                .filters
                .tokens()
                .iter()
                .map(FilterToken::chip_label)
                .collect::<Vec<_>>(),
            ["id:613", "id:614"]
        );
        assert!(
            !FilterField::OVERLAY.contains(&FilterField::Id),
            "the overlay does not offer a list as long as the database"
        );
    }

    fn with_signals(entries: Vec<(i64, crate::signals::Signals)>) -> MatchContext {
        MatchContext::at(crate::timestamp::ts("2026-11-24T12:00:00Z")).with_signals(
            std::sync::Arc::new(crate::signals::SignalSet {
                by_id: entries.into_iter().collect(),
                percentiles: Some([2, 4, 6]),
                history: 12,
                cycle_times: Vec::new(),
            }),
        )
    }

    #[test]
    fn signal_fields_compare_as_numbers_and_name_a_percentile() {
        let context = with_signals(vec![
            (
                1,
                crate::signals::Signals {
                    age: Some(8),
                    quiet: Some(6),
                    carried: 2,
                    ..Default::default()
                },
            ),
            (
                2,
                crate::signals::Signals {
                    age: Some(3),
                    quiet: Some(0),
                    ..Default::default()
                },
            ),
            (3, crate::signals::Signals::default()),
        ]);
        let rows = [
            Ticket::fixture(1, "a"),
            Ticket::fixture(2, "b"),
            Ticket::fixture(3, "c"),
        ];
        let ids = |query: &str| -> Vec<i64> {
            let parsed = parse_query::<WorkItemSchema>(query);
            assert!(
                parsed.fuzzy.is_empty(),
                "{query:?} left {:?} as words",
                parsed.fuzzy
            );
            rows.iter()
                .filter(|row| parsed.filters.matches_in(row, false, &context))
                .map(|row| row.key.id)
                .collect()
        };
        assert_eq!(ids("age:>5"), vec![1]);
        assert_eq!(ids("age:>p85"), vec![1], "past the 85th percentile, 6");
        assert_eq!(ids("quiet:>=6"), vec![1]);
        assert_eq!(
            ids("moved:>5d"),
            Vec::<i64>::new(),
            "no state change known matches nothing"
        );
        assert_eq!(ids("carried:2"), vec![1]);
        assert_eq!(ids("age:<4"), vec![2], "work not started has no age");
    }

    #[test]
    fn flags_negation_and_comma_lists_read_and_write_back() {
        let context = with_signals(vec![
            (
                1,
                crate::signals::Signals {
                    stuck: true,
                    pull_requests: vec![7],
                    ..Default::default()
                },
            ),
            (2, crate::signals::Signals::default()),
        ]);
        let one = Ticket {
            state: "Active".into(),
            ..Ticket::fixture(1, "a")
        };
        let two = Ticket {
            state: "Resolved".into(),
            ..Ticket::fixture(2, "b")
        };
        let matches = |query: &str, row: &Ticket| {
            parse_query::<WorkItemSchema>(query)
                .filters
                .matches_in(row, false, &context)
        };
        assert!(matches("is:stuck has:pr", &one));
        assert!(!matches("is:stuck", &two));
        assert!(matches("no:pr", &two) && !matches("no:pr", &one));
        assert!(matches("-is:stuck", &two) && !matches("-is:stuck", &one));
        assert!(matches("state:active,resolved", &one) && matches("state:active,resolved", &two));
        assert!(!matches("-state:active", &one) && matches("-state:active", &two));

        let parsed =
            parse_query::<WorkItemSchema>("-state:active is:stuck no:pr state:resolved,new words");
        assert_eq!(parsed.fuzzy, "words");
        let written = format_query(&parsed.filters, &parsed.fuzzy);
        assert_eq!(parse_query::<WorkItemSchema>(&written), parsed, "{written}");
        assert_eq!(
            parse_query::<WorkItemSchema>("is:nonsense").fuzzy,
            "is:nonsense"
        );
    }
}
