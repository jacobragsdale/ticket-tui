//! The routes over a real socket: the three checks every request passes, and
//! every answer held to the schema the OpenAPI document gives it.

use std::collections::VecDeque;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, RwLock};
use std::thread;

use serde_json::{Value, json};

use super::board::{Board, Loaded};
use super::{SettingsJson, Shared, SyncStatusJson, http, openapi};
use crate::model::Ticket;

const TOKEN: &str = "test-token-test-token-0001";

struct Server {
    port: u16,
    commands: mpsc::Receiver<super::Command>,
}

fn start(tickets: Vec<Ticket>) -> Server {
    start_with(Loaded {
        tickets,
        organization: "demo".into(),
        project: "atlas".into(),
        me: Some("Avery".into()),
        ..Loaded::default()
    })
}

fn start_with(loaded: Loaded) -> Server {
    let bound = http::bind(IpAddr::V4(Ipv4Addr::LOCALHOST), 0).unwrap();
    let port = bound.port();
    let (sender, commands) = mpsc::channel();
    let shared = Arc::new(Shared {
        board: RwLock::new(Board::new(loaded)),
        sync: Mutex::new(SyncStatusJson {
            state: "offline",
            last_synced_at: None,
            message: None,
        }),
        notices: Mutex::new(VecDeque::new()),
        notice_seq: Mutex::new(0),
        commands: Mutex::new(sender),
        settings: SettingsJson {
            landing: "today",
            wip_limit: 2,
            blocked_tag: "Blocked".into(),
            stale_days: 14,
        },
        token: TOKEN.into(),
        hosts: http::host_names(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
        origins: http::origins(IpAddr::V4(Ipv4Addr::LOCALHOST), port, &[]),
        roster: super::Roster::Holders,
        database: std::path::PathBuf::new(),
        timelog: Box::new(crate::timelog::NoLog),
        timelog_config: crate::timelog::TimelogConfig::default(),
        online: false,
    });
    thread::spawn(move || http::serve(bound, &shared));
    Server { port, commands }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .build()
        .into()
}

/// A request as the page sends it, with any header replaced or left out.
fn send(
    server: &Server,
    method: &str,
    path: &str,
    body: Option<Value>,
    headers: &[(&str, Option<&str>)],
) -> (u16, Value) {
    let url = format!("http://127.0.0.1:{}{path}", server.port);
    let origin = format!("http://127.0.0.1:{}", server.port);
    let bearer = format!("Bearer {TOKEN}");
    let mut sent: Vec<(&str, String)> = vec![("Authorization", bearer), ("Origin", origin)];
    for (name, value) in headers {
        sent.retain(|(known, _)| known != name);
        if let Some(value) = value {
            sent.push((name, (*value).to_owned()));
        }
    }
    let agent = agent();
    let response = match (method, body) {
        ("PUT", body) => {
            let mut request = agent.put(&url);
            for (name, value) in &sent {
                request = request.header(*name, value);
            }
            request.send_json(body.unwrap_or(Value::Null))
        }
        ("DELETE", _) => {
            let mut request = agent.delete(&url);
            for (name, value) in &sent {
                request = request.header(*name, value);
            }
            request.call()
        }
        ("GET", _) => {
            let mut request = agent.get(&url);
            for (name, value) in &sent {
                request = request.header(*name, value);
            }
            request.call()
        }
        (_, body) => {
            let mut request = agent.post(&url);
            for (name, value) in &sent {
                request = request.header(*name, value);
            }
            request.send_json(body.unwrap_or(Value::Null))
        }
    };
    let mut response = response.unwrap();
    let status = response.status().as_u16();
    let text = response.body_mut().read_to_string().unwrap_or_default();
    (status, serde_json::from_str(&text).unwrap_or(Value::Null))
}

fn tickets() -> Vec<Ticket> {
    vec![
        Ticket {
            assigned_to: Some("Avery".into()),
            ..Ticket::fixture(1, "Fix the loader")
        },
        Ticket {
            state: "Done".into(),
            ..Ticket::fixture(2, "Loader docs")
        },
    ]
}

#[test]
fn every_answer_is_the_shape_the_document_gives_it() {
    let server = start(tickets());
    let (status, snapshot) = send(&server, "GET", "/api/snapshot", None, &[]);
    assert_eq!(status, 200);
    openapi::tests::check(&snapshot, "Snapshot");
    assert_eq!(snapshot["rows"].as_array().unwrap().len(), 2);

    let seq = snapshot["seq"].as_u64().unwrap();
    let (status, changes) = send(
        &server,
        "GET",
        &format!("/api/changes?since={seq}"),
        None,
        &[],
    );
    assert_eq!(status, 200);
    openapi::tests::check(&changes, "Changes");
    assert_eq!(changes["reset"], json!(false));

    let (status, matched) = send(
        &server,
        "POST",
        "/api/query",
        Some(json!({"query": "assignee:@me", "showFinished": false})),
        &[],
    );
    assert_eq!(status, 200);
    openapi::tests::check(&matched, "QueryResult");
    assert_eq!(matched["ids"], json!([1]));

    let (status, item) = send(&server, "GET", "/api/items/1", None, &[]);
    assert_eq!(status, 200);
    openapi::tests::check(&item, "ItemDetail");
    assert_eq!(
        item["detailsLoading"],
        json!(false),
        "offline, nothing is coming"
    );

    let (status, attention) = send(&server, "GET", "/api/attention", None, &[]);
    assert_eq!(status, 200);
    openapi::tests::check(&attention, "Attention");
    let (status, today) = send(&server, "GET", "/api/today", None, &[]);
    assert_eq!(status, 200);
    openapi::tests::check(&today, "Today");

    let (status, missing) = send(&server, "GET", "/api/items/99", None, &[]);
    assert_eq!(status, 404);
    openapi::tests::check(&missing, "Problem");
}

#[test]
fn a_page_far_behind_is_told_to_reload() {
    let server = start(tickets());
    let (_, changes) = send(&server, "GET", "/api/changes?since=99", None, &[]);
    assert_eq!(changes["reset"], json!(true));
}

#[test]
fn a_request_without_the_token_is_refused() {
    let server = start(tickets());
    let (status, problem) = send(
        &server,
        "GET",
        "/api/snapshot",
        None,
        &[("Authorization", None)],
    );
    assert_eq!(status, 401);
    assert_eq!(problem["type"], json!("invalid-token"));
    let (status, _) = send(
        &server,
        "GET",
        "/api/snapshot",
        None,
        &[("Authorization", Some("Bearer wrong"))],
    );
    assert_eq!(status, 401);
}

#[test]
fn a_request_naming_another_host_is_refused_before_anything_is_read() {
    let server = start(tickets());
    let (status, problem) = send(
        &server,
        "GET",
        "/api/snapshot",
        None,
        &[("Host", Some("attacker.example:80"))],
    );
    assert_eq!(status, 421);
    assert_eq!(problem["type"], json!("wrong-host"));
}

#[test]
fn a_write_from_another_origin_or_none_is_refused() {
    let server = start(tickets());
    for origin in [Some("https://attacker.example"), None] {
        let (status, problem) = send(&server, "POST", "/api/sync", None, &[("Origin", origin)]);
        assert_eq!(status, 403, "origin {origin:?}");
        assert_eq!(problem["type"], json!("wrong-origin"));
    }
    assert!(
        server.commands.try_recv().is_err(),
        "nothing reached the coordinator"
    );
    let (status, _) = send(&server, "POST", "/api/sync", None, &[]);
    assert_eq!(status, 204);
    assert!(matches!(
        server.commands.try_recv(),
        Ok(super::Command::Pull)
    ));
}

#[test]
fn the_page_carries_the_token_and_no_other_secret() {
    let server = start(tickets());
    let url = format!("http://127.0.0.1:{}/items", server.port);
    let mut response = agent().get(&url).call().unwrap();
    let text = response.body_mut().read_to_string().unwrap();
    if http::has_page() {
        assert!(text.contains(TOKEN), "the page is given the per-run token");
    } else {
        assert!(text.contains("built without its page"));
    }
}

/// A server over a real database whose writes the demo connector takes, with
/// the coordinator running as `serve --demo` runs it.
fn start_demo(dir: &std::path::Path) -> Server {
    use crate::db::SqliteTicketRepository;
    use crate::model::TicketGraph;
    let database = dir.join("tickets.sqlite3");
    let mut repository = SqliteTicketRepository::open(&database).unwrap();
    repository
        .replace_all(
            &tickets(),
            &TicketGraph::default(),
            Some("2026-01-01T00:00:00Z"),
        )
        .unwrap();
    repository
        .set_meta(crate::db::ORGANIZATION_KEY, "demo")
        .unwrap();
    repository
        .set_meta(crate::db::ME_DISPLAY_NAME_KEY, "Avery")
        .unwrap();
    let work_item_type = tickets()[0].work_item_type.clone();
    repository
        .replace_type_states(
            &work_item_type,
            &[
                crate::model::StateOption::new("New", crate::model::StateCategory::Proposed),
                crate::model::StateOption::new("Active", crate::model::StateCategory::InProgress),
                crate::model::StateOption::new("Done", crate::model::StateCategory::Completed),
            ],
        )
        .unwrap();
    let loaded = super::load(&repository, Some("Avery".into())).unwrap();
    drop(repository);
    let bound = http::bind(IpAddr::V4(Ipv4Addr::LOCALHOST), 0).unwrap();
    let port = bound.port();
    let (sender, receiver) = mpsc::channel();
    let shared = Arc::new(Shared {
        board: RwLock::new(Board::new(loaded)),
        sync: Mutex::new(SyncStatusJson {
            state: "demo",
            last_synced_at: None,
            message: None,
        }),
        notices: Mutex::new(VecDeque::new()),
        notice_seq: Mutex::new(0),
        commands: Mutex::new(sender),
        settings: SettingsJson {
            landing: "today",
            wip_limit: 2,
            blocked_tag: "Blocked".into(),
            stale_days: 14,
        },
        token: TOKEN.into(),
        hosts: http::host_names(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
        origins: http::origins(IpAddr::V4(Ipv4Addr::LOCALHOST), port, &[]),
        roster: super::Roster::Holders,
        database: database.clone(),
        timelog: Box::new(crate::timelog::FixtureLog {
            path: dir.join("hours.json"),
        }),
        timelog_config: crate::timelog::TimelogConfig::default(),
        online: true,
    });
    let worker = crate::sync::SyncHandle::spawn(
        database.clone(),
        Box::new(super::demo::DemoConnector::new(database.clone())),
    )
    .unwrap();
    let coordinator = Arc::clone(&shared);
    thread::spawn(move || {
        super::coordinate(
            &coordinator,
            &database,
            Some(worker),
            false,
            None,
            &receiver,
        )
    });
    thread::spawn(move || http::serve(bound, &shared));
    let (_, never) = mpsc::channel();
    Server {
        port,
        commands: never,
    }
}

/// Asks for what changed until `done` holds, or fails after a few seconds.
fn wait_for(server: &Server, done: impl Fn(&Value) -> bool) -> Value {
    for _ in 0..100 {
        let (_, changes) = send(server, "GET", "/api/changes?since=1", None, &[]);
        if done(&changes) {
            return changes;
        }
        thread::sleep(std::time::Duration::from_millis(30));
    }
    panic!("the change never arrived");
}

#[test]
fn an_edit_lands_on_the_board_at_once_and_answers_with_its_undo() {
    let dir = tempfile::tempdir().unwrap();
    let server = start_demo(dir.path());
    let (status, result) = send(
        &server,
        "POST",
        "/api/items/1/edit",
        Some(json!({"field": "state", "value": "Done", "rev": 1})),
        &[],
    );
    assert_eq!(status, 200, "{result}");
    openapi::tests::check(&result, "EditResult");
    assert_eq!(result["rows"][0]["state"], json!("Done"));
    assert_eq!(
        result["undo"][0],
        json!({"id": 1, "field": "state", "value": "Active"})
    );
    // The demo source takes it and moves the revision on.
    wait_for(&server, |changes| {
        changes["rows"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["id"] == 1 && row["rev"] == 2)
    });
}

#[test]
fn a_refused_edit_puts_the_field_back_and_says_so() {
    let dir = tempfile::tempdir().unwrap();
    let server = start_demo(dir.path());
    let (status, result) = send(
        &server,
        "POST",
        "/api/items/1/edit",
        Some(json!({"field": "title", "value": "Renamed", "rev": 7})),
        &[],
    );
    assert_eq!(status, 200);
    assert_eq!(result["rows"][0]["title"], json!("Renamed"));
    let changes = wait_for(&server, |changes| {
        !changes["notices"].as_array().unwrap().is_empty()
    });
    let notice = &changes["notices"][0];
    assert_eq!(notice["kind"], json!("error"));
    assert!(
        notice["text"].as_str().unwrap().contains("Title not saved"),
        "{notice}"
    );
    let row = changes["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == 1)
        .unwrap();
    assert_eq!(row["title"], json!("Fix the loader"));
}

#[test]
fn a_bulk_edit_changes_every_item_and_a_comment_and_a_creation_land_as_notices() {
    let dir = tempfile::tempdir().unwrap();
    let server = start_demo(dir.path());
    let (status, result) = send(
        &server,
        "POST",
        "/api/bulk",
        Some(json!({"ids": [1, 2], "field": "priority", "value": "1"})),
        &[],
    );
    assert_eq!(status, 200);
    assert_eq!(result["undo"].as_array().unwrap().len(), 2);
    let (status, _) = send(
        &server,
        "POST",
        "/api/items/1/comment",
        Some(json!({"text": "On it"})),
        &[],
    );
    assert_eq!(status, 204);
    let (status, _) = send(
        &server,
        "POST",
        "/api/items",
        Some(json!({"type": "Issue", "title": "Captured", "assignee": "Avery"})),
        &[],
    );
    assert_eq!(status, 204);
    let changes = wait_for(&server, |changes| {
        changes["notices"].as_array().unwrap().len() >= 2
    });
    let texts: Vec<&str> = changes["notices"]
        .as_array()
        .unwrap()
        .iter()
        .map(|n| n["text"].as_str().unwrap())
        .collect();
    assert!(
        texts.iter().any(|t| t.starts_with("Commented on #1")),
        "{texts:?}"
    );
    assert!(
        texts.iter().any(|t| t.starts_with("Created #3 Captured")),
        "{texts:?}"
    );
    let (_, snapshot) = send(&server, "GET", "/api/snapshot", None, &[]);
    let created = snapshot["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == 3)
        .unwrap();
    assert_eq!(created["assignee"], json!("Avery"));
}

#[test]
fn an_acknowledgement_hides_a_reason_and_acting_on_an_item_acknowledges_it() {
    let dir = tempfile::tempdir().unwrap();
    let server = start_demo(dir.path());
    // Tagging an item Blocked from the board is acting on it: the reason it
    // now has is acknowledged with the edit.
    let (status, _) = send(
        &server,
        "POST",
        "/api/items/1/edit",
        Some(json!({"field": "tags", "value": "Blocked", "rev": 1})),
        &[],
    );
    assert_eq!(status, 200);
    let (_, attention) = send(&server, "GET", "/api/attention", None, &[]);
    let blocked = |attention: &Value| {
        attention["entries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["item"] == 1 && entry["reason"] == "blocked")
            .map(|entry| entry["status"].clone())
    };
    assert_eq!(blocked(&attention), Some(json!("acked")));
    let (status, _) = send(
        &server,
        "POST",
        "/api/marks",
        Some(json!({"subject": "1", "kind": "ack", "reason": "blocked", "clear": true})),
        &[],
    );
    assert_eq!(status, 204);
    let (_, attention) = send(&server, "GET", "/api/attention", None, &[]);
    assert_eq!(blocked(&attention), Some(json!("open")));
    // A comment is acting on it too.
    let (status, _) = send(
        &server,
        "POST",
        "/api/items/1/comment",
        Some(json!({"text": "Talked to the vendor"})),
        &[],
    );
    assert_eq!(status, 204);
    let (_, attention) = send(&server, "GET", "/api/attention", None, &[]);
    assert_eq!(blocked(&attention), Some(json!("acked")));
}

#[test]
fn a_view_saved_on_the_board_is_listed_with_its_count_and_keeps_the_tuis_fields() {
    let dir = tempfile::tempdir().unwrap();
    let server = start_demo(dir.path());
    // The TUI saved this one first, with a sort the board does not know.
    let repository =
        crate::db::SqliteTicketRepository::open_existing(dir.path().join("tickets.sqlite3"))
            .unwrap();
    repository
        .upsert_view(
            "Mine open",
            &json!({"name": "Mine open", "query": "x", "sort_field": "priority"}),
        )
        .unwrap();
    let (status, _) = send(
        &server,
        "PUT",
        "/api/views/Mine%20open",
        Some(json!({"query": "assignee:@me", "web": {"pinned": true, "layout": "board"}})),
        &[],
    );
    assert_eq!(status, 204);
    let (_, views) = send(&server, "GET", "/api/views", None, &[]);
    assert_eq!(
        (&views[0]["web"]["columns"], &views[0]["web"]["summary"]),
        (&Value::Null, &Value::Null),
        "a view that never set them lists them as null"
    );
    // The board's newer choices go in and come back as they were sent.
    let web = json!({
        "pinned": true, "layout": "matrix", "columns": "assignee", "group": "area",
        "summary": true, "order": "age:asc",
    });
    let (status, _) = send(
        &server,
        "PUT",
        "/api/views/Mine%20open",
        Some(json!({"query": "assignee:@me", "web": web})),
        &[],
    );
    assert_eq!(status, 204);
    let (status, views) = send(&server, "GET", "/api/views", None, &[]);
    assert_eq!(status, 200);
    let view = &views[0];
    openapi::tests::check(view, "View");
    assert_eq!(view["name"], "Mine open");
    assert_eq!(view["count"], 1, "Avery's open work item");
    assert_eq!(view["pinned"], true);
    assert_eq!(view["web"], web, "every web choice round-trips");
    let stored = repository.load_views().unwrap();
    assert_eq!(
        stored[0].1["sort_field"], "priority",
        "the TUI's sort survives"
    );
    let (status, _) = send(&server, "DELETE", "/api/views/Mine%20open", None, &[]);
    assert_eq!(status, 204);
    let (_, views) = send(&server, "GET", "/api/views", None, &[]);
    assert_eq!(views, json!([]));
}

#[test]
fn hours_propose_what_a_day_lacks_and_accepting_logs_it() {
    let dir = tempfile::tempdir().unwrap();
    let server = start_demo(dir.path());
    let today = crate::timestamp::Timestamp::now().local_date().to_string();
    let (status, hours) = send(
        &server,
        "GET",
        &format!("/api/hours?person=me&from={today}&to={today}"),
        None,
        &[],
    );
    assert_eq!(status, 200);
    openapi::tests::check(&hours, "Hours");
    assert_eq!(hours["configured"], true);
    let (status, _) = send(
        &server,
        "POST",
        "/api/hours",
        Some(json!({"action": "log", "date": today, "task": 1, "hours": 3})),
        &[],
    );
    assert_eq!(status, 204);
    let (_, hours) = send(
        &server,
        "GET",
        &format!("/api/hours?person=me&from={today}&to={today}"),
        None,
        &[],
    );
    let day = &hours["people"][0]["days"];
    if day.as_array().is_some_and(|days| !days.is_empty()) {
        assert_eq!(day[0]["logged"], 3.0);
    }
    let (status, problem) = send(
        &server,
        "POST",
        "/api/hours",
        Some(json!({"action": "log"})),
        &[],
    );
    assert_eq!(status, 422, "{problem}");
}

#[test]
fn sprint_inbox_and_person_answer_in_their_documented_shapes() {
    let dir = tempfile::tempdir().unwrap();
    let server = start_demo(dir.path());
    let (status, inbox) = send(&server, "GET", "/api/inbox", None, &[]);
    assert_eq!(status, 200);
    openapi::tests::check(&inbox, "Inbox");
    let (status, problem) = send(
        &server,
        "POST",
        "/api/inbox",
        Some(json!({"item": 1, "action": "file"})),
        &[],
    );
    assert_eq!(status, 422, "{problem}");
    let (status, _) = send(
        &server,
        "POST",
        "/api/inbox",
        Some(json!({"item": 1, "action": "done"})),
        &[],
    );
    assert_eq!(status, 204);
    let (status, person) = send(&server, "GET", "/api/person?name=Some+Body%2B1", None, &[]);
    assert_eq!(status, 200);
    assert_eq!(
        person["person"], "Some Body+1",
        "a form's + is a space, %2B a plus"
    );
    openapi::tests::check(&person, "Person");
    let (status, _) = send(&server, "GET", "/api/person", None, &[]);
    assert_eq!(status, 422);
    let (status, sprint) = send(&server, "GET", "/api/sprint", None, &[]);
    if status == 200 {
        openapi::tests::check(&sprint, "Sprint");
    } else {
        assert_eq!(status, 404, "{sprint}");
    }
}

#[test]
fn two_quick_edits_to_one_item_both_land_the_second_waiting_for_the_first() {
    let dir = tempfile::tempdir().unwrap();
    let server = start_demo(dir.path());
    for body in [
        json!({"field": "title", "value": "Fix the loader again", "rev": 1}),
        json!({"field": "priority", "value": "2", "rev": 1}),
    ] {
        let (status, answer) = send(&server, "POST", "/api/items/1/edit", Some(body), &[]);
        assert_eq!(status, 200, "{answer}");
    }
    let changes = wait_for(&server, |changes| {
        changes["rows"]
            .as_array()
            .is_some_and(|rows| rows.iter().any(|row| row["id"] == 1 && row["rev"] == 3))
    });
    let row = changes["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == 1)
        .unwrap()
        .clone();
    assert_eq!(row["title"], "Fix the loader again");
    assert_eq!(row["priority"], 2);
    let refused = changes["notices"]
        .as_array()
        .is_some_and(|notices| notices.iter().any(|notice| notice["kind"] == "error"));
    assert!(!refused, "{changes}");
}

#[test]
fn starting_work_assigns_it_and_moves_it_in_two_chained_writes_that_both_land() {
    let dir = tempfile::tempdir().unwrap();
    let server = start_demo(dir.path());
    // Work item 2 is Done in the fixtures; reopen it unassigned first.
    let (status, _) = send(
        &server,
        "POST",
        "/api/items/2/edit",
        Some(json!({"field": "state", "value": "New", "rev": 1})),
        &[],
    );
    assert_eq!(status, 200);
    wait_for(&server, |changes| {
        changes["rows"]
            .as_array()
            .is_some_and(|rows| rows.iter().any(|row| row["id"] == 2 && row["rev"] == 2))
    });
    let (status, started) = send(&server, "POST", "/api/items/2/start", None, &[]);
    assert_eq!(status, 200, "{started}");
    openapi::tests::check(&started, "StartResult");
    assert_eq!(started["branch"], "2-loader-docs");
    assert_eq!(started["undo"].as_array().unwrap().len(), 2, "{started}");
    // Both writes land: the second tested against the revision the first left.
    let changes = wait_for(&server, |changes| {
        changes["rows"]
            .as_array()
            .is_some_and(|rows| rows.iter().any(|row| row["id"] == 2 && row["rev"] == 4))
    });
    let row = changes["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == 2)
        .unwrap()
        .clone();
    assert_eq!(row["state"], "Active");
    assert_eq!(row["assignee"], "Avery");
    let refused = changes["notices"]
        .as_array()
        .is_some_and(|notices| notices.iter().any(|notice| notice["kind"] == "error"));
    assert!(!refused, "{changes}");
    let (status, insights) = send(&server, "GET", "/api/insights", None, &[]);
    assert_eq!(status, 200);
    openapi::tests::check(&insights, "Insights");
    let (status, digest) = send(&server, "GET", "/api/digest?date=2026-11-24", None, &[]);
    assert_eq!(status, 200);
    openapi::tests::check(&digest, "Digest");
    assert!(
        digest["markdown"]
            .as_str()
            .unwrap()
            .starts_with("# The week of 2026-11-23 to 2026-11-27")
    );
}

#[test]
fn an_offline_board_refuses_a_write_before_anything_changes() {
    let server = start(tickets());
    let (status, problem) = send(
        &server,
        "POST",
        "/api/items/1/edit",
        Some(json!({"field": "state", "value": "Done", "rev": 1})),
        &[],
    );
    assert_eq!(status, 409);
    assert_eq!(problem["type"], json!("offline"));
}

/// A sprint that began on the Monday before last's week, two weeks and a
/// half long so it is running whatever day the tests run, and a small team's
/// history through it in the revisions feed:
///
/// - 10 planned, started on the sprint's second day, done on its third;
/// - 11 planned, started on its fourth day, Avery's, still in progress;
/// - 12 in the backlog, moved into the sprint on its third day: added;
/// - 13 planned, moved out to the backlog on its second day: removed;
/// - 14 an Epic in the sprint, which no figure counts;
/// - 15 finished ten weeks before the sprint, outside the flow's window.
struct History {
    start: time::Date,
    loaded: Loaded,
}

fn history() -> History {
    use crate::classification::{ClassificationNode, NodeKind};
    use crate::model::Revision;
    use crate::timestamp::Timestamp;
    let today = Timestamp::now().local_date();
    let monday = today - time::Duration::days(i64::from(today.weekday().number_days_from_monday()));
    let start = monday - time::Duration::weeks(1);
    let finish = start + time::Duration::days(18);
    let sprint = "Atlas\\Sprint 9";
    let at = |offset: i64| {
        Timestamp::parse(&format!(
            "{}T12:00:00Z",
            start + time::Duration::days(offset)
        ))
        .unwrap()
    };
    let revision = |id: i64, rev: i64, offset: i64, state: &str, path: &str| Revision {
        work_item: id,
        revision: rev,
        changed_at: at(offset),
        changed_by: Some("Jordan".into()),
        state: Some(state.into()),
        assigned_to: None,
        iteration: Some(path.into()),
        comment_count: Some(0),
    };
    let ticket = |id: i64, state: &str, path: &str, created: i64| Ticket {
        state: state.into(),
        iteration_path: path.into(),
        created_at: at(created),
        changed_at: at(created),
        ..Ticket::fixture(id, "work")
    };
    let tickets = vec![
        ticket(10, "Done", sprint, -3),
        Ticket {
            assigned_to: Some("Avery".into()),
            ..ticket(11, "Active", sprint, -3)
        },
        ticket(12, "New", sprint, -5),
        ticket(13, "New", "Atlas", -1),
        Ticket {
            work_item_type: "Epic".into(),
            ..ticket(14, "Active", sprint, -10)
        },
        ticket(15, "Done", "Atlas", -80),
    ];
    let revisions = vec![
        revision(10, 1, -3, "New", sprint),
        revision(10, 2, 1, "Active", sprint),
        revision(10, 3, 2, "Done", sprint),
        revision(11, 1, -3, "New", sprint),
        revision(11, 2, 3, "Active", sprint),
        revision(12, 1, -5, "New", "Atlas"),
        revision(12, 2, 2, "New", sprint),
        revision(13, 1, -1, "New", sprint),
        revision(13, 2, 1, "New", "Atlas"),
        revision(14, 1, -10, "Active", sprint),
        revision(15, 1, -80, "New", "Atlas"),
        revision(15, 2, -77, "Active", "Atlas"),
        revision(15, 3, -70, "Done", "Atlas"),
    ];
    let node = |path: &str, depth: usize, dates: Option<(time::Date, time::Date)>| {
        let mut node = ClassificationNode::new(NodeKind::Iteration, path, depth);
        if let Some((from, to)) = dates {
            node.start_date = Some(Timestamp::parse(&format!("{from}T00:00:00Z")).unwrap());
            node.finish_date = Some(Timestamp::parse(&format!("{to}T00:00:00Z")).unwrap());
        }
        node
    };
    History {
        start,
        loaded: Loaded {
            tickets,
            revisions,
            nodes: vec![
                node("Atlas", 0, None),
                node(sprint, 1, Some((start, finish))),
            ],
            team_iterations: vec![sprint.into()],
            organization: "demo".into(),
            project: "atlas".into(),
            me: Some("Avery".into()),
            ..Loaded::default()
        },
    }
}

fn ids(value: &Value) -> Vec<i64> {
    let mut out: Vec<i64> = value
        .as_array()
        .unwrap()
        .iter()
        .map(|id| id.as_i64().unwrap())
        .collect();
    out.sort_unstable();
    out
}

fn day_after(start: time::Date, offset: i64) -> String {
    (start + time::Duration::days(offset)).to_string()
}

#[test]
fn the_sprints_burnup_follows_the_feed_and_ends_on_its_counts() {
    let History { start, loaded } = history();
    let server = start_with(loaded);
    let (status, sprint) = send(&server, "GET", "/api/sprint", None, &[]);
    assert_eq!(status, 200, "{sprint}");
    openapi::tests::check(&sprint, "Sprint");
    assert_eq!(ids(&sprint["scope"]["planned"]), vec![10, 11]);
    assert_eq!(ids(&sprint["scope"]["added"]), vec![12]);
    assert_eq!(ids(&sprint["scope"]["removed"]), vec![13]);
    let burnup = sprint["burnup"].as_array().unwrap();
    let today = crate::timestamp::Timestamp::now().local_date();
    assert_eq!(
        burnup.len(),
        super::timeline::working_days_from(start, today).len(),
        "a point a working day from the start through today"
    );
    let point = |index: usize| {
        (
            burnup[index]["date"].as_str().unwrap().to_owned(),
            burnup[index]["scope"].as_u64().unwrap(),
            burnup[index]["done"].as_u64().unwrap(),
        )
    };
    // Monday: 10, 11 and 13 in it. Tuesday: 13 moved out. Wednesday: 12 in, 10 done.
    assert_eq!(point(0), (day_after(start, 0), 3, 0));
    assert_eq!(point(1), (day_after(start, 1), 2, 0));
    assert_eq!(point(2), (day_after(start, 2), 3, 1));
    let states = &sprint["states"];
    let total: usize = ["todo", "doing", "review", "done"]
        .iter()
        .map(|state| states[state].as_array().unwrap().len())
        .sum();
    let last = burnup.last().unwrap();
    assert_eq!(
        last["scope"],
        json!(total),
        "the last point is the state counts' total"
    );
    assert_eq!(
        last["done"],
        json!(states["done"].as_array().unwrap().len())
    );
}

#[test]
fn insights_draw_the_flow_the_cycle_histogram_and_each_weeks_starts() {
    let History { start, loaded } = history();
    let server = start_with(loaded);
    let (status, insights) = send(&server, "GET", "/api/insights", None, &[]);
    assert_eq!(status, 200);
    openapi::tests::check(&insights, "Insights");
    let flow = insights["flow"].as_array().unwrap();
    assert_eq!(flow.len(), 30);
    assert_eq!(flow[0]["done"], 0, "the done band grows from zero");
    assert_eq!(
        flow[0]["todo"], 0,
        "nothing in the window's first day but 15, done before it"
    );
    let last = flow.last().unwrap();
    // Now: 12 and 13 to do, 11 in progress, 10 done in the window (15 before it, 14 an Epic).
    assert_eq!(
        (&last["todo"], &last["doing"], &last["done"]),
        (&json!(2), &json!(1), &json!(1))
    );
    let cycle = insights["cycle"].as_array().unwrap();
    assert_eq!(cycle.len(), 31, "0 to 30 working days");
    assert_eq!(cycle[30]["days"], 30);
    let counted: u64 = cycle
        .iter()
        .map(|bucket| bucket["count"].as_u64().unwrap())
        .sum();
    assert_eq!(json!(counted), insights["finishedCounted"]);
    assert_eq!(
        ids(&cycle[1]["ids"]),
        vec![10],
        "started Tuesday, done Wednesday"
    );
    assert_eq!(
        ids(&cycle[5]["ids"]),
        vec![15],
        "a working week from start to finish"
    );
    let week = insights["throughput"]
        .as_array()
        .unwrap()
        .iter()
        .find(|week| week["start"] == json!(start.to_string()))
        .unwrap();
    assert_eq!(ids(&week["startedIds"]), vec![10, 11]);
    assert_eq!(week["started"], 2);
    assert_eq!(ids(&week["finishedIds"]), vec![10]);
    assert_eq!(week["finished"], 1);
    let before = insights["throughput"]
        .as_array()
        .unwrap()
        .iter()
        .find(|week| week["start"] == json!(day_after(start, -7)))
        .unwrap();
    // 10 and 11 created the Friday before, 12 the Wednesday, 13 the Sunday.
    assert_eq!(ids(&before["createdIds"]), vec![10, 11, 12, 13]);
    assert_eq!(before["created"], 4);
}

#[test]
fn removed_work_is_no_weeks_finished_and_an_item_with_no_revisions_still_has_its_state() {
    use crate::model::Revision;
    use crate::timestamp::Timestamp;
    let History { start, mut loaded } = history();
    let at = |offset: i64| {
        Timestamp::parse(&format!(
            "{}T12:00:00Z",
            start + time::Duration::days(offset)
        ))
        .unwrap()
    };
    let sprint = "Atlas\\Sprint 9";
    loaded.tickets.push(Ticket {
        state: "Removed".into(),
        iteration_path: sprint.into(),
        created_at: at(-3),
        changed_at: at(2),
        ..Ticket::fixture(16, "dropped")
    });
    for (rev, offset, state) in [(1, -3, "New"), (2, 2, "Removed")] {
        loaded.revisions.push(Revision {
            work_item: 16,
            revision: rev,
            changed_at: at(offset),
            changed_by: Some("Jordan".into()),
            state: Some(state.into()),
            assigned_to: None,
            iteration: Some(sprint.into()),
            comment_count: Some(0),
        });
    }
    loaded.tickets.push(Ticket {
        state: "Active".into(),
        iteration_path: sprint.into(),
        created_at: at(-2),
        changed_at: at(-2),
        ..Ticket::fixture(17, "unread")
    });
    let server = start_with(loaded);
    let (status, insights) = send(&server, "GET", "/api/insights", None, &[]);
    assert_eq!(status, 200);
    let week = insights["throughput"]
        .as_array()
        .unwrap()
        .iter()
        .find(|week| week["start"] == json!(start.to_string()))
        .unwrap();
    assert_eq!(
        ids(&week["finishedIds"]),
        vec![10],
        "16 was removed, not finished"
    );

    let (status, item) = send(&server, "GET", "/api/items/17", None, &[]);
    assert_eq!(status, 200);
    let transitions = item["transitions"].as_array().unwrap();
    assert_eq!(
        transitions.len(),
        1,
        "no revision read yet: its state alone"
    );
    assert_eq!(transitions[0]["state"], "Active");
}

#[test]
fn an_items_detail_carries_its_states_over_time_and_its_active_days() {
    let History { start, loaded } = history();
    let server = start_with(loaded);
    let (status, item) = send(&server, "GET", "/api/items/10", None, &[]);
    assert_eq!(status, 200);
    openapi::tests::check(&item, "ItemDetail");
    let transitions = item["transitions"].as_array().unwrap();
    let states: Vec<&str> = transitions
        .iter()
        .map(|entry| entry["state"].as_str().unwrap())
        .collect();
    assert_eq!(states, ["New", "Active", "Done"]);
    assert_eq!(transitions[0]["category"], "Proposed");
    assert_eq!(transitions[0]["days"], 2, "Friday to Tuesday");
    assert_eq!(transitions[1]["days"], 1);
    assert_eq!(transitions[1]["to"], transitions[2]["from"]);
    assert_eq!(transitions[2]["to"], Value::Null, "the state it is in now");
    let today = crate::timestamp::Timestamp::now().local_date();
    let total: u64 = transitions
        .iter()
        .map(|entry| entry["days"].as_u64().unwrap())
        .sum();
    assert_eq!(
        total,
        u64::from(crate::signals::working_days(
            start - time::Duration::days(3),
            today
        )),
        "the days add up to its whole life"
    );
    assert_eq!(
        item["activity"],
        json!([
            {"date": day_after(start, 1), "events": 1},
            {"date": day_after(start, 2), "events": 1},
        ]),
        "the two state moves; its creation is not an event"
    );
}

#[test]
fn a_persons_page_carries_their_row_of_the_current_sprint() {
    let History { loaded, .. } = history();
    let server = start_with(loaded);
    let (status, person) = send(&server, "GET", "/api/person?name=avery", None, &[]);
    assert_eq!(status, 200);
    openapi::tests::check(&person, "Person");
    assert_eq!(person["load"]["person"], "Avery");
    assert_eq!(person["load"]["doing"], 1);
    let (_, sprint) = send(&server, "GET", "/api/sprint", None, &[]);
    let row = sprint["people"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["person"] == "Avery")
        .unwrap();
    assert_eq!(&person["load"], row, "the same figures Sprint gives");
    let (_, nobody) = send(&server, "GET", "/api/person?name=Blake", None, &[]);
    assert_eq!(nobody["load"], Value::Null, "not in the sprint");
}
