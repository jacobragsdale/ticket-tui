//! The time interface: where hours are logged, read and changed, behind five
//! calls — a person's entries over a range of days, the hours a day requires,
//! and creating, changing and deleting an entry.
//!
//! Three implementations. `none` has no time system and says so. `fixture`
//! keeps entries in a JSON file, for a machine with no time system and for the
//! synthetic team. `command` runs the commands `config.toml`'s `[timelog]`
//! table names, in the shape team-skills' `shared/team.toml` already uses, so
//! one set of work commands serves both: each is a program and its arguments
//! with `{person}`, `{since}`, `{until}`, `{task}`, `{date}`, `{hours}` and
//! `{entry}` filled in, run without a shell, and `list` prints a JSON list of
//! entries whose keys `fields` names.

use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context, Result, anyhow, bail};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use time::Date;

/// One logged entry: so many hours on one work item on one day.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TimeEntry {
    pub id: String,
    pub person: String,
    /// The work item the time is logged to.
    pub task: i64,
    /// The day, `YYYY-MM-DD`.
    pub date: String,
    pub hours: f64,
}

/// The `[timelog]` table.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct TimelogConfig {
    /// `none`, `fixture` or `command`; left out, `command` when a `list`
    /// command is given, `fixture` when `fixture` names a file, else `none`.
    #[serde(default)]
    pub kind: Option<String>,
    /// The JSON file a fixture time log keeps its entries in.
    #[serde(default)]
    pub fixture: Option<PathBuf>,
    /// The program the commands run, such as `agent-cli`; left out, each
    /// command's first word is the program.
    #[serde(default)]
    pub program: Option<String>,
    #[serde(default)]
    pub list: Vec<String>,
    #[serde(default)]
    pub create: Vec<String>,
    #[serde(default)]
    pub update: Vec<String>,
    #[serde(default)]
    pub delete: Vec<String>,
    /// The keys of a listed entry that hold its id, task, date and hours, and
    /// optionally its person.
    #[serde(default)]
    pub fields: Fields,
    /// The hours every working day carries; 8 when left out.
    #[serde(default)]
    pub day_hours: Option<f64>,
    /// Entries are whole multiples of this; 1 when left out.
    #[serde(default)]
    pub block_hours: Option<f64>,
    /// The work item time off is logged to; a day logged there counts as off.
    #[serde(default)]
    pub time_off_task: Option<i64>,
    /// Whether `list` answers for people other than the one running it, which
    /// decides whether the team grid shows logged hours or only proposed ones.
    #[serde(default)]
    pub others_visible: Option<bool>,
}

// The hours are never NaN, so equality is total; `Config` asks for `Eq`.
impl Eq for TimelogConfig {}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct Fields {
    #[serde(default = "field_id")]
    pub id: String,
    #[serde(default = "field_task")]
    pub task: String,
    #[serde(default = "field_date")]
    pub date: String,
    #[serde(default = "field_hours")]
    pub hours: String,
    #[serde(default)]
    pub person: Option<String>,
}

impl Default for Fields {
    fn default() -> Self {
        Self {
            id: field_id(),
            task: field_task(),
            date: field_date(),
            hours: field_hours(),
            person: None,
        }
    }
}

fn field_id() -> String {
    "id".into()
}
fn field_task() -> String {
    "task".into()
}
fn field_date() -> String {
    "date".into()
}
fn field_hours() -> String {
    "hours".into()
}

impl TimelogConfig {
    #[must_use]
    pub fn day_hours(&self) -> f64 {
        self.day_hours.unwrap_or(8.0)
    }

    #[must_use]
    pub fn block_hours(&self) -> f64 {
        self.block_hours.filter(|hours| *hours > 0.0).unwrap_or(1.0)
    }
}

/// The five calls.
pub trait TimeLog: Send + Sync {
    /// Whether there is a time system behind this at all.
    fn configured(&self) -> bool {
        true
    }
    /// One person's entries from `since` to `until`, both included.
    fn entries(&self, person: &str, since: Date, until: Date) -> Result<Vec<TimeEntry>>;
    /// The hours one person's day requires: none on a weekend.
    fn required(&self, _person: &str, day: Date, config: &TimelogConfig) -> f64 {
        if matches!(
            day.weekday(),
            time::Weekday::Saturday | time::Weekday::Sunday
        ) {
            0.0
        } else {
            config.day_hours()
        }
    }
    fn create(&self, entry: &TimeEntry) -> Result<TimeEntry>;
    fn update(&self, entry: &TimeEntry) -> Result<()>;
    fn delete(&self, person: &str, id: &str) -> Result<()>;
}

/// The time log `config` names.
#[must_use]
pub fn open(config: &TimelogConfig) -> Box<dyn TimeLog> {
    let kind = config.kind.clone().unwrap_or_else(|| {
        if !config.list.is_empty() {
            "command".into()
        } else if config.fixture.is_some() {
            "fixture".into()
        } else {
            "none".into()
        }
    });
    match kind.as_str() {
        "fixture" => Box::new(FixtureLog {
            path: config
                .fixture
                .clone()
                .unwrap_or_else(|| PathBuf::from("hours.json")),
        }),
        "command" => Box::new(CommandLog {
            config: config.clone(),
        }),
        _ => Box::new(NoLog),
    }
}

/// No time system: every read is empty and every write refused.
pub struct NoLog;

impl TimeLog for NoLog {
    fn configured(&self) -> bool {
        false
    }
    fn entries(&self, _person: &str, _since: Date, _until: Date) -> Result<Vec<TimeEntry>> {
        Ok(Vec::new())
    }
    fn create(&self, _entry: &TimeEntry) -> Result<TimeEntry> {
        bail!("no time system is set up: give config.toml a [timelog] table")
    }
    fn update(&self, _entry: &TimeEntry) -> Result<()> {
        bail!("no time system is set up: give config.toml a [timelog] table")
    }
    fn delete(&self, _person: &str, _id: &str) -> Result<()> {
        bail!("no time system is set up: give config.toml a [timelog] table")
    }
}

/// Entries kept in one JSON file, `{"entries": [...]}`.
pub struct FixtureLog {
    pub path: PathBuf,
}

#[derive(Default, Deserialize, Serialize)]
struct FixtureFile {
    #[serde(default)]
    entries: Vec<TimeEntry>,
}

impl FixtureLog {
    fn read(&self) -> Result<FixtureFile> {
        match std::fs::read_to_string(&self.path) {
            Ok(text) => serde_json::from_str(&text)
                .with_context(|| format!("reading {}", self.path.display())),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                Ok(FixtureFile::default())
            }
            Err(error) => Err(error).with_context(|| format!("reading {}", self.path.display())),
        }
    }

    fn write(&self, file: &FixtureFile) -> Result<()> {
        crate::session::write_atomically(&self.path, serde_json::to_string_pretty(file)?.as_bytes())
    }
}

impl TimeLog for FixtureLog {
    fn entries(&self, person: &str, since: Date, until: Date) -> Result<Vec<TimeEntry>> {
        let (since, until) = (since.to_string(), until.to_string());
        Ok(self
            .read()?
            .entries
            .into_iter()
            .filter(|entry| {
                entry.person.eq_ignore_ascii_case(person)
                    && entry.date >= since
                    && entry.date <= until
            })
            .collect())
    }

    fn create(&self, entry: &TimeEntry) -> Result<TimeEntry> {
        let mut file = self.read()?;
        let next = file
            .entries
            .iter()
            .filter_map(|entry| entry.id.parse::<u64>().ok())
            .max()
            .unwrap_or(0)
            + 1;
        let created = TimeEntry {
            id: next.to_string(),
            ..entry.clone()
        };
        file.entries.push(created.clone());
        self.write(&file)?;
        Ok(created)
    }

    fn update(&self, entry: &TimeEntry) -> Result<()> {
        let mut file = self.read()?;
        let stored = file
            .entries
            .iter_mut()
            .find(|stored| stored.id == entry.id)
            .ok_or_else(|| anyhow!("no time entry {}", entry.id))?;
        *stored = entry.clone();
        self.write(&file)
    }

    fn delete(&self, _person: &str, id: &str) -> Result<()> {
        let mut file = self.read()?;
        file.entries.retain(|entry| entry.id != id);
        self.write(&file)
    }
}

/// The work commands `[timelog]` names.
pub struct CommandLog {
    pub config: TimelogConfig,
}

/// One command's argv with its placeholders filled in. Each argument is one
/// argument whatever it holds: nothing goes through a shell.
fn fill(template: &[String], values: &[(&str, String)]) -> Vec<String> {
    template
        .iter()
        .map(|argument| {
            values.iter().fold(argument.clone(), |text, (key, value)| {
                text.replace(&format!("{{{key}}}"), value)
            })
        })
        .collect()
}

impl CommandLog {
    fn run(&self, template: &[String], values: &[(&str, String)]) -> Result<String> {
        if template.is_empty() {
            bail!(
                "[timelog] names no command for this; fill it in, as team-skills' team.toml does"
            );
        }
        let mut argv = fill(template, values);
        let program = match &self.config.program {
            Some(program) => program.clone(),
            None => argv.remove(0),
        };
        let output = Command::new(&program)
            .args(&argv)
            .output()
            .with_context(|| format!("running {program}"))?;
        if !output.status.success() {
            bail!(
                "{program} {} exited with {}: {}",
                argv.join(" "),
                output.status,
                String::from_utf8_lossy(&output.stderr).trim()
            );
        }
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }

    fn values(entry: &TimeEntry) -> Vec<(&'static str, String)> {
        vec![
            ("person", entry.person.clone()),
            ("task", entry.task.to_string()),
            ("date", entry.date.clone()),
            ("hours", format_hours(entry.hours)),
            ("entry", entry.id.clone()),
        ]
    }
}

/// Hours as a command takes them: `8`, `1.5`.
#[must_use]
pub fn format_hours(hours: f64) -> String {
    let text = format!("{hours:.2}");
    text.trim_end_matches('0').trim_end_matches('.').to_owned()
}

/// The entries a `list` command printed, read by the keys `fields` names.
pub fn parse_listed(text: &str, fields: &Fields, person: &str) -> Result<Vec<TimeEntry>> {
    let value: Value =
        serde_json::from_str(text.trim()).context("the list command did not print JSON")?;
    let list = value
        .as_array()
        .or_else(|| value.get("entries").and_then(Value::as_array))
        .ok_or_else(|| anyhow!("the list command printed no list of entries"))?;
    let text_of = |entry: &Value, key: &str| -> Option<String> {
        let field = entry.get(key)?;
        field
            .as_str()
            .map(str::to_owned)
            .or_else(|| Some(field.to_string()))
    };
    Ok(list
        .iter()
        .filter_map(|entry| {
            Some(TimeEntry {
                id: text_of(entry, &fields.id)?,
                person: fields
                    .person
                    .as_deref()
                    .and_then(|key| text_of(entry, key))
                    .unwrap_or_else(|| person.to_owned()),
                task: text_of(entry, &fields.task)?
                    .trim_start_matches('#')
                    .parse()
                    .ok()?,
                date: text_of(entry, &fields.date)?.chars().take(10).collect(),
                hours: entry.get(&fields.hours).and_then(|hours| {
                    hours
                        .as_f64()
                        .or_else(|| hours.as_str().and_then(|text| text.parse().ok()))
                })?,
            })
        })
        .collect())
}

impl TimeLog for CommandLog {
    fn entries(&self, person: &str, since: Date, until: Date) -> Result<Vec<TimeEntry>> {
        let text = self.run(
            &self.config.list,
            &[
                ("person", person.to_owned()),
                ("since", since.to_string()),
                ("until", until.to_string()),
            ],
        )?;
        parse_listed(&text, &self.config.fields, person)
    }

    fn create(&self, entry: &TimeEntry) -> Result<TimeEntry> {
        let text = self.run(&self.config.create, &Self::values(entry))?;
        let id = serde_json::from_str::<Value>(text.trim())
            .ok()
            .and_then(|value| {
                value
                    .get(&self.config.fields.id)
                    .map(|id| id.as_str().map_or_else(|| id.to_string(), str::to_owned))
            })
            .unwrap_or_default();
        Ok(TimeEntry {
            id,
            ..entry.clone()
        })
    }

    fn update(&self, entry: &TimeEntry) -> Result<()> {
        self.run(&self.config.update, &Self::values(entry))
            .map(drop)
    }

    fn delete(&self, person: &str, id: &str) -> Result<()> {
        self.run(
            &self.config.delete,
            &[("person", person.to_owned()), ("entry", id.to_owned())],
        )
        .map(drop)
    }
}

/// What a day's proposal is drawn from: each work item and how strongly the
/// day's record ties it to the person — in progress that day, a pull request
/// opened, commits, reviews, weighted in that order.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Evidence {
    pub task: i64,
    pub weight: f64,
}

/// The hours to propose for one day: what is left of `required` after
/// `logged`, split over the evidence by weight and rounded to `block`, so the
/// day sums to exactly what was required. Nothing when the day is full or
/// nothing ties it to any work.
#[must_use]
pub fn propose(evidence: &[Evidence], required: f64, logged: f64, block: f64) -> Vec<(i64, f64)> {
    let left = ((required - logged) / block).round();
    if left <= 0.0 || evidence.is_empty() {
        return Vec::new();
    }
    let total: f64 = evidence.iter().map(|item| item.weight.max(0.0)).sum();
    if total <= 0.0 {
        return Vec::new();
    }
    // Largest remainder: whole blocks by share, then the leftover blocks to
    // the biggest fractions, so the blocks always add up.
    let shares: Vec<(i64, f64)> = evidence
        .iter()
        .map(|item| (item.task, item.weight.max(0.0) / total * left))
        .collect();
    let mut blocks: Vec<(i64, f64, f64)> = shares
        .iter()
        .map(|(task, share)| (*task, share.floor(), share - share.floor()))
        .collect();
    let given: f64 = blocks.iter().map(|(_, whole, _)| whole).sum();
    let mut order: Vec<usize> = (0..blocks.len()).collect();
    order.sort_by(|left, right| blocks[*right].2.total_cmp(&blocks[*left].2));
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    for index in order.into_iter().take((left - given).max(0.0) as usize) {
        blocks[index].1 += 1.0;
    }
    blocks
        .into_iter()
        .filter(|(_, whole, _)| *whole > 0.0)
        .map(|(task, whole, _)| (task, whole * block))
        .collect()
}

/// Whether `path` is a file a fixture log can use: there, or creatable.
#[must_use]
pub fn usable_fixture(path: &Path) -> bool {
    path.exists() || path.parent().is_some_and(Path::exists)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_proposal_fills_the_day_exactly_in_whole_blocks() {
        let evidence = [
            Evidence {
                task: 1,
                weight: 3.0,
            },
            Evidence {
                task: 2,
                weight: 1.0,
            },
            Evidence {
                task: 3,
                weight: 1.0,
            },
        ];
        let proposed = propose(&evidence, 8.0, 0.0, 1.0);
        assert_eq!(proposed.iter().map(|(_, hours)| hours).sum::<f64>(), 8.0);
        assert_eq!(proposed[0], (1, 5.0));
        let half_logged = propose(&evidence, 8.0, 6.0, 0.5);
        assert_eq!(half_logged.iter().map(|(_, hours)| hours).sum::<f64>(), 2.0);
        assert!(
            propose(&evidence, 8.0, 8.0, 1.0).is_empty(),
            "a full day proposes nothing"
        );
        assert!(
            propose(&[], 8.0, 0.0, 1.0).is_empty(),
            "nothing ties the day to work"
        );
    }

    #[test]
    fn a_command_is_run_without_a_shell_with_its_placeholders_filled() {
        let argv = fill(
            &[
                "time".into(),
                "list".into(),
                "--who={person}".into(),
                "{since}".into(),
            ],
            &[
                ("person", "Avery Chen; rm -rf /".into()),
                ("since", "2026-11-23".into()),
            ],
        );
        assert_eq!(
            argv,
            ["time", "list", "--who=Avery Chen; rm -rf /", "2026-11-23"]
        );
    }

    #[test]
    fn listed_entries_are_read_by_the_keys_fields_names() {
        let fields = Fields {
            id: "uid".into(),
            task: "workItem".into(),
            date: "day".into(),
            hours: "h".into(),
            person: None,
        };
        let entries = parse_listed(
            r##"[{"uid": 9, "workItem": "#73098", "day": "2026-11-23T00:00:00", "h": "5.5"}]"##,
            &fields,
            "Avery Chen",
        )
        .unwrap();
        assert_eq!(
            entries,
            vec![TimeEntry {
                id: "9".into(),
                person: "Avery Chen".into(),
                task: 73098,
                date: "2026-11-23".into(),
                hours: 5.5
            }]
        );
    }

    #[test]
    fn a_fixture_log_keeps_its_entries_in_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let log = FixtureLog {
            path: dir.path().join("hours.json"),
        };
        let created = log
            .create(&TimeEntry {
                id: String::new(),
                person: "Avery".into(),
                task: 1,
                date: "2026-11-23".into(),
                hours: 4.0,
            })
            .unwrap();
        assert_eq!(created.id, "1");
        let day = Date::from_calendar_date(2026, time::Month::November, 23).unwrap();
        assert_eq!(log.entries("avery", day, day).unwrap().len(), 1);
        log.delete("Avery", "1").unwrap();
        assert!(log.entries("Avery", day, day).unwrap().is_empty());
    }
}
