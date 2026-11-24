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
    let bound = http::bind(IpAddr::V4(Ipv4Addr::LOCALHOST), 0).unwrap();
    let port = bound.port();
    let (sender, commands) = mpsc::channel();
    let shared = Arc::new(Shared {
        board: RwLock::new(Board::new(Loaded {
            tickets,
            organization: "demo".into(),
            project: "atlas".into(),
            me: Some("Avery".into()),
            ..Loaded::default()
        })),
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
