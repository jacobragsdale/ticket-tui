//! The HTTP side of `serve`: the page, the API, and the checks every request
//! passes first.
//!
//! The board edits work items as the signed-in user, so a page that is not
//! this one must not be able to reach it — and every page open in the same
//! browser can send requests to `127.0.0.1`. Three checks close that off:
//!
//! 1. **`Host`** must name this server, by an address it listens on, so a
//!    page on another site whose name has been pointed at `127.0.0.1` (DNS
//!    rebinding) is refused before anything is read.
//! 2. **The per-run token**, made fresh when the server starts and written
//!    into the page it serves, must come with every API request as
//!    `Authorization: Bearer`. Another origin cannot read the page, so it
//!    cannot learn the token.
//! 3. **`Origin`** must be this server's own on every request that is not a
//!    read, so a form on another site cannot post here even blind.
//!
//! The Azure DevOps token never leaves the process: the sync worker asks the
//! Azure CLI for it, as the TUI does, and no answer carries it.

use std::io::Read as _;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::thread;

use anyhow::{Result, anyhow};
use serde::Serialize;
use serde_json::{Value, json};
use tiny_http::{Header, Method, Request, Response, Server};

use super::query::{self, QueryRequest};
use super::writes;
use super::{Command, Shared};

mod assets {
    include!(concat!(env!("OUT_DIR"), "/ui_assets.rs"));
}

/// How many requests are answered at once. The page asks for little, and
/// SQLite is read under one lock, so a handful is plenty.
const THREADS: usize = 4;
/// The largest request body read; nothing the page sends comes near it.
const MAX_BODY: u64 = 1 << 20;

/// A server listening on `bind`, its port as asked or, for 0, one the system
/// chose.
pub struct Bound {
    server: Server,
    port: u16,
}

impl Bound {
    #[must_use]
    pub const fn port(&self) -> u16 {
        self.port
    }
}

pub fn bind(bind: IpAddr, port: u16) -> Result<Bound> {
    let server = Server::http(SocketAddr::new(bind, port))
        .map_err(|error| anyhow!("could not listen on {bind}:{port}: {error}"))?;
    let port = server
        .server_addr()
        .to_ip()
        .map_or(port, |address| address.port());
    Ok(Bound { server, port })
}

/// A fresh secret: 32 random bytes as hex.
pub fn new_token() -> Result<String> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| anyhow!("no randomness for the token: {error}"))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// `host:port` as a browser writes it, brackets round IPv6.
#[must_use]
pub fn display_address(bind: IpAddr, port: u16) -> String {
    match bind {
        IpAddr::V6(address) => format!("[{address}]:{port}"),
        IpAddr::V4(address) => format!("{address}:{port}"),
    }
}

/// Every `Host` the browser may send for this server.
#[must_use]
pub fn host_names(bind: IpAddr, port: u16) -> Vec<String> {
    let mut hosts = vec![
        format!("127.0.0.1:{port}"),
        format!("localhost:{port}"),
        format!("[::1]:{port}"),
    ];
    if !bind.is_loopback() && bind != IpAddr::V4(Ipv4Addr::UNSPECIFIED) {
        hosts.push(display_address(bind, port));
    }
    hosts
}

/// Every `Origin` a write may come from: the server's own names, and those
/// `--allow-origin` adds.
#[must_use]
pub fn origins(bind: IpAddr, port: u16, extra: &[String]) -> Vec<String> {
    host_names(bind, port)
        .into_iter()
        .map(|host| format!("http://{host}"))
        .chain(
            extra
                .iter()
                .map(|origin| origin.trim_end_matches('/').to_owned()),
        )
        .collect()
}

#[must_use]
pub fn has_page() -> bool {
    assets::ASSETS.iter().any(|(name, _)| *name == "index.html")
}

/// Answers requests on a few threads until the process ends.
pub fn serve(bound: Bound, shared: &Arc<Shared>) {
    let server = Arc::new(bound.server);
    let workers: Vec<_> = (0..THREADS)
        .map(|index| {
            let server = Arc::clone(&server);
            let shared = Arc::clone(shared);
            thread::Builder::new()
                .name(format!("serve-http-{index}"))
                .spawn(move || {
                    while let Ok(request) = server.recv() {
                        answer(request, &shared);
                    }
                })
        })
        .collect();
    for worker in workers.into_iter().flatten() {
        let _ = worker.join();
    }
}

/// One answer: a status, a content type and a body.
pub struct Reply {
    status: u16,
    content_type: &'static str,
    body: Vec<u8>,
    encoding: Option<&'static str>,
    cache: &'static str,
}

impl Reply {
    fn json(status: u16, value: &impl Serialize) -> Self {
        Self {
            status,
            content_type: "application/json",
            body: serde_json::to_vec(value).unwrap_or_default(),
            encoding: None,
            cache: "no-store",
        }
    }

    /// An RFC 9457 problem, as basis-ui's shell reads one.
    #[must_use]
    pub fn problem(status: u16, kind: &str, title: &str, detail: impl Into<String>) -> Self {
        Self {
            content_type: "application/problem+json",
            ..Self::json(
                status,
                &json!({"type": kind, "title": title, "status": status, "detail": detail.into()}),
            )
        }
    }
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("ASCII header")
}

fn header_value<'r>(request: &'r Request, name: &'static str) -> Option<&'r str> {
    request
        .headers()
        .iter()
        .find(|header| header.field.equiv(name))
        .map(|header| header.value.as_str())
}

fn answer(mut request: Request, shared: &Shared) {
    let reply = route(&mut request, shared);
    let mut response = Response::from_data(reply.body)
        .with_status_code(reply.status)
        .with_header(header("Content-Type", reply.content_type))
        .with_header(header("Cache-Control", reply.cache))
        .with_header(header("X-Content-Type-Options", "nosniff"))
        .with_header(header("Referrer-Policy", "no-referrer"))
        .with_header(header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'",
        ));
    if let Some(encoding) = reply.encoding {
        response = response
            .with_header(header("Content-Encoding", encoding))
            .with_header(header("Vary", "Accept-Encoding"));
    }
    let _ = request.respond(response);
}

/// The checks, then the handler.
fn route(request: &mut Request, shared: &Shared) -> Reply {
    let host = header_value(request, "Host").unwrap_or_default();
    if !shared
        .hosts
        .iter()
        .any(|known| known.eq_ignore_ascii_case(host))
    {
        return Reply::problem(
            421,
            "wrong-host",
            "This server does not answer to that name",
            format!("open it as http://{}/", shared.hosts[0]),
        );
    }
    let url = request.url().to_owned();
    let (path, query) = url.split_once('?').unwrap_or((&url, ""));
    let method = request.method().clone();
    let Some(api) = path.strip_prefix("/api/") else {
        return if matches!(method, Method::Get | Method::Head) {
            page(path, request, shared)
        } else {
            Reply::problem(405, "method-not-allowed", "Only the API takes writes", "")
        };
    };
    let bearer = header_value(request, "Authorization")
        .and_then(|value| value.strip_prefix("Bearer "))
        .unwrap_or_default();
    if !same_secret(bearer, &shared.token) {
        return Reply::problem(
            401,
            "invalid-token",
            "The page's token is not this server's",
            "reload the page: the server was restarted since it was opened",
        );
    }
    let read = matches!(method, Method::Get | Method::Head);
    if !read {
        let origin = header_value(request, "Origin").unwrap_or_default();
        if !shared.origins.iter().any(|known| known == origin) {
            return Reply::problem(
                403,
                "wrong-origin",
                "Writes are taken only from the board's own page",
                format!("Origin {origin:?} is not this server's"),
            );
        }
    }
    let body = if read {
        Vec::new()
    } else {
        let mut body = Vec::new();
        if request
            .as_reader()
            .take(MAX_BODY)
            .read_to_end(&mut body)
            .is_err()
        {
            return Reply::problem(
                400,
                "unreadable-body",
                "The request body could not be read",
                "",
            );
        }
        body
    };
    match api_route(&method, api, query, &body, shared) {
        Ok(reply) => reply,
        Err(error) => Reply::problem(
            500,
            "server-error",
            "The server failed",
            format!("{error:#}"),
        ),
    }
}

/// Compares two secrets in time that does not depend on where they differ.
fn same_secret(given: &str, known: &str) -> bool {
    given.len() == known.len()
        && given
            .bytes()
            .zip(known.bytes())
            .fold(0_u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}

fn api_route(
    method: &Method,
    path: &str,
    query: &str,
    body: &[u8],
    shared: &Shared,
) -> Result<Reply> {
    let segments: Vec<&str> = path.trim_end_matches('/').split('/').collect();
    Ok(match (method, segments.as_slice()) {
        (Method::Get, ["snapshot"]) => Reply::json(200, &snapshot(shared)),
        (Method::Get, ["changes"]) => {
            let since = parameter(query, "since").and_then(|value| value.parse().ok());
            match since {
                Some(since) => Reply::json(200, &changes(shared, since)),
                None => Reply::problem(
                    422,
                    "invalid-request",
                    "since is required",
                    "pass ?since=SEQ",
                ),
            }
        }
        (Method::Post, ["query"]) => match serde_json::from_slice::<QueryRequest>(body) {
            Ok(request) => {
                let board = shared.board.read().expect("board");
                let context = board.match_context();
                let data = Arc::clone(&board.data);
                let documents = Arc::clone(&board.documents);
                drop(board);
                Reply::json(
                    200,
                    &query::run(&data.tickets, &documents, &data.states, &request, &context),
                )
            }
            Err(error) => Reply::problem(
                422,
                "invalid-request",
                "The query is not valid",
                error.to_string(),
            ),
        },
        (Method::Get, ["items", id]) => match id.parse::<i64>() {
            Ok(id) => match super::detail::item_detail(shared, id) {
                Some(detail) => Reply::json(200, &detail),
                None => Reply::problem(
                    404,
                    "not-found",
                    "No such work item",
                    format!("#{id} is not in this database"),
                ),
            },
            Err(_) => Reply::problem(
                422,
                "invalid-request",
                "The id is not a number",
                (*id).to_owned(),
            ),
        },
        (Method::Post, ["items", id, "edit"]) => {
            let id = id.parse::<i64>().unwrap_or_default();
            match serde_json::from_slice::<writes::EditBody>(body) {
                Ok(edit) => {
                    let reply = written(writes::edit_one(shared, id, &edit));
                    if reply.status == 200 {
                        super::marks::acted(shared, id);
                    }
                    reply
                }
                Err(error) => Reply::problem(
                    422,
                    "invalid-request",
                    "The edit is not valid",
                    error.to_string(),
                ),
            }
        }
        (Method::Post, ["bulk"]) => match serde_json::from_slice::<writes::BulkBody>(body) {
            Ok(edit) => {
                let reply = written(writes::edit_many(shared, &edit));
                if reply.status == 200 {
                    for id in &edit.ids {
                        super::marks::acted(shared, *id);
                    }
                }
                reply
            }
            Err(error) => Reply::problem(
                422,
                "invalid-request",
                "The edit is not valid",
                error.to_string(),
            ),
        },
        (Method::Post, ["items", id, "start"]) => match id.parse::<i64>() {
            Ok(id) => match super::writes::start(shared, id) {
                Ok(started) => {
                    super::marks::acted(shared, id);
                    Reply::json(200, &started)
                }
                Err(refusal) => {
                    Reply::problem(refusal.status, refusal.kind, refusal.title, refusal.detail)
                }
            },
            Err(_) => Reply::problem(
                404,
                "not-found",
                "No such work item",
                format!("{id:?} is not an id"),
            ),
        },
        (Method::Get, ["insights"]) => {
            let board = shared.board.read().expect("board");
            Reply::json(
                200,
                &super::insights::insights(
                    &board.data,
                    &board.signals,
                    crate::timestamp::Timestamp::now(),
                ),
            )
        }
        (Method::Get, ["digest"]) => {
            Reply::json(200, &digest_answer(shared, parameter(query, "date")))
        }
        (Method::Post, ["items", id, "comment"]) => {
            let id = id.parse::<i64>().unwrap_or_default();
            match serde_json::from_slice::<writes::CommentBody>(body) {
                Ok(comment) => {
                    let reply = queued(writes::comment(shared, id, &comment));
                    if reply.status == 204 {
                        super::marks::acted(shared, id);
                    }
                    reply
                }
                Err(error) => Reply::problem(
                    422,
                    "invalid-request",
                    "The comment is not valid",
                    error.to_string(),
                ),
            }
        }
        (Method::Post, ["items"]) => match serde_json::from_slice::<writes::CreateBody>(body) {
            Ok(create) => queued(writes::create(shared, &create)),
            Err(error) => Reply::problem(
                422,
                "invalid-request",
                "The work item is not valid",
                error.to_string(),
            ),
        },
        (Method::Get, ["attention"]) => Reply::json(200, &attention_answer(shared)),
        (Method::Get, ["today"]) => Reply::json(200, &today_answer(shared)),
        (Method::Post, ["marks"]) => match serde_json::from_slice::<super::marks::MarkBody>(body) {
            Ok(mark) => match super::marks::apply(shared, &mark) {
                Ok(()) => Reply {
                    status: 204,
                    content_type: "application/json",
                    body: Vec::new(),
                    encoding: None,
                    cache: "no-store",
                },
                Err((status, title, detail)) => {
                    Reply::problem(status, "invalid-request", title, detail)
                }
            },
            Err(error) => Reply::problem(
                422,
                "invalid-request",
                "The mark is not valid",
                error.to_string(),
            ),
        },
        (Method::Get, ["sprint"]) => {
            let path = parameter(query, "path").map(query_decode);
            match super::sprint::sprint(shared, path.as_deref(), true) {
                Some(sprint) => Reply::json(200, &sprint),
                None => Reply::problem(
                    404,
                    "not-found",
                    "No such sprint",
                    "the team has no current sprint, and none was named",
                ),
            }
        }
        (Method::Get, ["inbox"]) => {
            let board = shared.board.read().expect("board");
            Reply::json(
                200,
                &super::inbox::inbox(&board.data, crate::timestamp::Timestamp::now()),
            )
        }
        (Method::Post, ["inbox"]) => {
            match serde_json::from_slice::<super::inbox::InboxBody>(body) {
                Ok(mark) => match super::inbox::act(shared, &mark) {
                    Ok(()) => no_content(),
                    Err((status, title, detail)) => {
                        Reply::problem(status, "invalid-request", title, detail)
                    }
                },
                Err(error) => Reply::problem(
                    422,
                    "invalid-request",
                    "The Inbox action is not valid",
                    error.to_string(),
                ),
            }
        }
        (Method::Get, ["person"]) => match parameter(query, "name").map(query_decode) {
            Some(name) if !name.trim().is_empty() => {
                Reply::json(200, &person_answer(shared, &name))
            }
            _ => Reply::problem(422, "invalid-request", "A person is named", "give name"),
        },
        (Method::Get, ["hours"]) => {
            let (since, until) = super::hours::range(
                parameter(query, "from"),
                parameter(query, "to"),
                parameter(query, "range"),
            );
            let people = hours_people(shared, parameter(query, "person"));
            Reply::json(200, &super::hours::hours(shared, &people, since, until))
        }
        (Method::Post, ["hours"]) => {
            match serde_json::from_slice::<super::hours::HoursAction>(body) {
                Ok(action) => match super::hours::act(shared, &action) {
                    Ok(()) => no_content(),
                    Err(error) => Reply::problem(
                        422,
                        "hours-refused",
                        "The hours were not logged",
                        format!("{error:#}"),
                    ),
                },
                Err(error) => Reply::problem(
                    422,
                    "invalid-request",
                    "The hours are not valid",
                    error.to_string(),
                ),
            }
        }
        (Method::Get, ["views"]) => Reply::json(200, &super::views::list(shared)),
        (Method::Put, ["views", name]) => {
            let name = percent_decode(name);
            match serde_json::from_slice::<super::views::ViewBody>(body) {
                Ok(view) => match super::views::put(shared, &name, &view) {
                    Ok(()) => no_content(),
                    Err(error) => Reply::problem(
                        422,
                        "invalid-request",
                        "The view was not saved",
                        format!("{error:#}"),
                    ),
                },
                Err(error) => Reply::problem(
                    422,
                    "invalid-request",
                    "The view is not valid",
                    error.to_string(),
                ),
            }
        }
        (Method::Delete, ["views", name]) => {
            match super::views::delete(shared, &percent_decode(name)) {
                Ok(()) => no_content(),
                Err(error) => Reply::problem(
                    500,
                    "server-error",
                    "The view was not deleted",
                    format!("{error:#}"),
                ),
            }
        }
        (Method::Post, ["sync"]) => {
            shared.send(Command::Pull);
            Reply {
                status: 204,
                content_type: "application/json",
                body: Vec::new(),
                encoding: None,
                cache: "no-store",
            }
        }
        (Method::Get, ["openapi.json"]) => Reply {
            status: 200,
            content_type: "application/json",
            body: super::openapi::DOCUMENT.as_bytes().to_vec(),
            encoding: None,
            cache: "no-store",
        },
        _ => Reply::problem(404, "not-found", "No such route", format!("/api/{path}")),
    })
}

fn attention_answer(shared: &Shared) -> Value {
    let board = shared.board.read().expect("board");
    let roster = roster(shared, &board.data);
    let entries = super::attention::attention(
        &board.data,
        &board.signals,
        &super::attention::Rules {
            wip_limit: shared.settings.wip_limit,
            roster: &roster,
            now: crate::timestamp::Timestamp::now(),
        },
    );
    let open = entries
        .iter()
        .filter(|entry| entry.status == "open")
        .count();
    json!({"entries": entries, "open": open})
}

/// The week's digest, with the roster's short days when a time system can
/// say.
fn digest_answer(shared: &Shared, date: Option<&str>) -> super::insights::Digest {
    let day = date
        .and_then(|raw| {
            time::Date::parse(
                raw,
                time::macros::format_description!("[year]-[month]-[day]"),
            )
            .ok()
        })
        .unwrap_or_else(|| crate::timestamp::Timestamp::now().local_date());
    let (since, until) = super::insights::week_of(day);
    let today = crate::timestamp::Timestamp::now().local_date();
    let people = hours_people(shared, Some("team"));
    let hours = super::hours::hours(shared, &people, since, until.min(today));
    let short: Vec<super::insights::ShortDay> = hours
        .people
        .iter()
        .flat_map(|person| {
            person
                .days
                .iter()
                .filter(|day| {
                    day.known
                        && day.date.as_str() < today.to_string().as_str()
                        && day.logged < day.required
                })
                .map(|day| super::insights::ShortDay {
                    person: person.person.clone(),
                    date: day.date.clone(),
                    logged: day.logged,
                    required: day.required,
                })
        })
        .collect();
    let board = shared.board.read().expect("board");
    super::insights::digest(&board.data, &board.signals, day, &short)
}

fn person_answer(shared: &Shared, name: &str) -> super::inbox::Person {
    // The sprint takes the board's lock itself, so before this does.
    let load = super::sprint::sprint(shared, None, false).and_then(|sprint| {
        sprint.people.into_iter().find(|load| {
            load.person
                .as_deref()
                .is_some_and(|person| person.eq_ignore_ascii_case(name))
        })
    });
    let board = shared.board.read().expect("board");
    let roster = roster(shared, &board.data);
    let now = crate::timestamp::Timestamp::now();
    let entries = super::attention::attention(
        &board.data,
        &board.signals,
        &super::attention::Rules {
            wip_limit: shared.settings.wip_limit,
            roster: &roster,
            now,
        },
    );
    super::inbox::Person {
        load,
        ..super::inbox::person(&board.data, &board.signals, entries, name, now)
    }
}

fn today_answer(shared: &Shared) -> Value {
    let board = shared.board.read().expect("board");
    json!({
        "newToMe": super::attention::new_to_me(&board.data, board.data.new_baseline),
        "needsMe": super::attention::needs_me(&board.data),
    })
}

/// Whose hours a request asks for: `me`, the whole roster (`team`, or none
/// named), or one person by name.
fn hours_people(shared: &Shared, person: Option<&str>) -> Vec<String> {
    let board = shared.board.read().expect("board");
    let person = person.map(query_decode);
    match person.as_deref() {
        Some("me") => board.data.me.clone().into_iter().collect(),
        Some("team") | None => roster(shared, &board.data),
        Some(name) => vec![name.to_owned()],
    }
}

fn no_content() -> Reply {
    Reply {
        status: 204,
        content_type: "application/json",
        body: Vec::new(),
        encoding: None,
        cache: "no-store",
    }
}

/// A path segment with its `%XX` escapes undone, for a view's name.
/// A query string's value: `+` is a space there, as a form writes one, and
/// the rest is percent-encoded. A path segment's `+` stays a plus.
fn query_decode(value: &str) -> String {
    percent_decode(&value.replace('+', " "))
}

fn percent_decode(segment: &str) -> String {
    url::form_urlencoded::parse(format!("x={}", segment.replace('+', "%2B")).as_bytes())
        .next()
        .map_or_else(|| segment.to_owned(), |(_, value)| value.into_owned())
}

fn written(result: Result<writes::EditResult, writes::Refused>) -> Reply {
    match result {
        Ok(result) => Reply::json(200, &result),
        Err(refused) => Reply::problem(refused.status, refused.kind, refused.title, refused.detail),
    }
}

/// A write the worker will make: `204` once it is queued, its outcome a notice.
fn queued(result: Result<(), writes::Refused>) -> Reply {
    match result {
        Ok(()) => Reply {
            status: 204,
            content_type: "application/json",
            body: Vec::new(),
            encoding: None,
            cache: "no-store",
        },
        Err(refused) => Reply::problem(refused.status, refused.kind, refused.title, refused.detail),
    }
}

fn parameter<'q>(query: &'q str, name: &str) -> Option<&'q str> {
    query
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value)
}

fn snapshot(shared: &Shared) -> Value {
    let board = shared.board.read().expect("board");
    let data = &board.data;
    let context = board.match_context();
    let rows: Vec<_> = board.rows().collect();
    let mut people: Vec<String> = data
        .tickets
        .iter()
        .filter_map(|ticket| ticket.assigned_to.clone())
        .chain(data.identities.iter().cloned())
        .collect();
    people.sort_by_key(|name| name.to_lowercase());
    people.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
    let mut areas: Vec<&String> = data
        .tickets
        .iter()
        .map(|ticket| &ticket.area_path)
        .collect();
    areas.sort();
    areas.dedup();
    let mut tags: Vec<&String> = data
        .tickets
        .iter()
        .flat_map(|ticket| &ticket.tags)
        .collect();
    tags.sort_by_key(|tag| tag.to_lowercase());
    tags.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
    let states: Vec<Value> = state_lists(data);
    let roster = roster(shared, data);
    let history = json!({
        "percentiles": board.signals.percentiles,
        "finished": board.signals.history,
    });
    json!({
        "seq": board.seq(),
        "me": data.me,
        "organization": data.organization,
        "project": data.project,
        "rows": rows,
        "states": states,
        "people": people,
        "areas": areas,
        "iterations": super::board::iterations_of(data, &context.sprints),
        "tags": tags,
        "sync": *shared.sync.lock().expect("sync status"),
        "settings": shared.settings,
        "roster": roster,
        "ageHistory": history,
    })
}

/// The Team screen's people, as `[serve]`, the team or the open work names
/// them, with the manager among them and no one twice.
pub fn roster(shared: &Shared, data: &super::board::Loaded) -> Vec<String> {
    let mut people: Vec<String> = match &shared.roster {
        super::Roster::Named(names) => names.clone(),
        super::Roster::Team if !data.identities.is_empty() => data.identities.clone(),
        super::Roster::Team | super::Roster::Holders => data
            .tickets
            .iter()
            .filter(|ticket| {
                !super::board::category_of(&data.states, &ticket.work_item_type, &ticket.state)
                    .is_done()
            })
            .filter_map(|ticket| ticket.assigned_to.clone())
            .collect(),
    };
    if let Some(me) = &data.me {
        people.push(me.clone());
    }
    let mut seen = std::collections::HashSet::new();
    people.retain(|name| seen.insert(name.to_lowercase()));
    people.sort_by_key(|name| {
        (
            data.me
                .as_deref()
                .is_some_and(|me| me.eq_ignore_ascii_case(name)),
            name.to_lowercase(),
        )
    });
    people
}

/// The states each type moves through: the cached list when a pull read it,
/// else the states the rows of that type are in, in workflow order.
fn state_lists(data: &super::board::Loaded) -> Vec<Value> {
    let mut types: Vec<&String> = data.tickets.iter().map(|t| &t.work_item_type).collect();
    types.sort();
    types.dedup();
    types
        .into_iter()
        .map(|work_item_type| {
            let cached = data.states.states_for(work_item_type);
            let states: Vec<Value> = if cached.is_empty() {
                let mut seen: Vec<(&str, crate::model::StateCategory)> = data
                    .tickets
                    .iter()
                    .filter(|t| &t.work_item_type == work_item_type)
                    .map(|t| (t.state.as_str(), crate::model::StateCategory::of(&t.state)))
                    .collect();
                seen.sort_by_key(|(name, category)| (category.rank(), name.to_lowercase()));
                seen.dedup_by(|a, b| a.0.eq_ignore_ascii_case(b.0));
                seen.into_iter()
                    .map(|(name, category)| json!({"name": name, "category": category.as_str()}))
                    .collect()
            } else {
                cached
                    .iter()
                    .map(
                        |option| json!({"name": option.name, "category": option.category.as_str()}),
                    )
                    .collect()
            };
            json!({"type": work_item_type, "states": states})
        })
        .collect()
}

fn changes(shared: &Shared, since: u64) -> Value {
    let board = shared.board.read().expect("board");
    let sync = shared.sync.lock().expect("sync status").clone();
    match board.changes_since(since) {
        Some((rows, removed)) => json!({
            "seq": board.seq(),
            "reset": false,
            "rows": rows,
            "removed": removed,
            "sync": sync,
            "notices": shared.notices_since(0),
        }),
        None => json!({
            "seq": board.seq(),
            "reset": true,
            "rows": [],
            "removed": [],
            "sync": sync,
            "notices": shared.notices_since(0),
        }),
    }
}

/// The built page, or a line saying how to build it. Every path the page's
/// router owns answers with `index.html`, so a pasted link opens.
fn page(path: &str, request: &Request, shared: &Shared) -> Reply {
    let name = path.trim_start_matches('/');
    let accepts = header_value(request, "Accept-Encoding").unwrap_or_default();
    let found = |name: &str| {
        assets::ASSETS
            .iter()
            .find(|(asset, _)| *asset == name)
            .map(|(_, bytes)| *bytes)
    };
    if !name.is_empty()
        && name != "index.html"
        && let Some(bytes) = found(name)
    {
        let (body, encoding) = if accepts.contains("br")
            && let Some(packed) = found(&format!("{name}.br"))
        {
            (packed, Some("br"))
        } else if accepts.contains("gzip")
            && let Some(packed) = found(&format!("{name}.gz"))
        {
            (packed, Some("gzip"))
        } else {
            (bytes, None)
        };
        return Reply {
            status: 200,
            content_type: content_type(name),
            body: body.to_vec(),
            encoding,
            cache: if name.starts_with("assets/") {
                "public, max-age=31536000, immutable"
            } else {
                "no-cache"
            },
        };
    }
    let Some(index) = found("index.html") else {
        return Reply {
            status: 200,
            content_type: "text/plain; charset=utf-8",
            body: b"This ticket-tui was built without its page. Run `vp install && vp build` in ui/, then `cargo build --release` again.\n".to_vec(),
            encoding: None,
            cache: "no-store",
        };
    };
    let html = String::from_utf8_lossy(index).replacen(
        "</head>",
        &format!(
            "<meta name=\"ticket-tui-token\" content=\"{}\" /></head>",
            shared.token
        ),
        1,
    );
    Reply {
        status: 200,
        content_type: "text/html; charset=utf-8",
        body: html.into_bytes(),
        encoding: None,
        cache: "no-store",
    }
}

fn content_type(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or_default() {
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "html" => "text/html; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ico" => "image/x-icon",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}
