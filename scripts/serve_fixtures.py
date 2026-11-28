#!/usr/bin/env python3
"""Record the web board's fixtures from `ticket-tui serve`.

    cargo build && python3 scripts/serve_fixtures.py

Seeds the synthetic team database (scripts/seed_team_db.py, its calendar
around --today, today unless given: the server reads the real clock, so a
seed for another day ends its burn-up and flow on days with nothing in them)
under target/, runs the debug binary's `serve` over it
offline, and writes one fixture a request into ui/fixtures/, in basis-ui's
record format, which `vp dev`'s fixture mode and the page's route tests answer
from. Fixture mode does not match a POST body, so one query answers them all.
Stdlib only.
"""

import argparse
import datetime as dt
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOKEN = "fixture-recorder-token-0001"


def call(port: int, method: str, path: str, body=None):
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/api{path}",
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {TOKEN}", "Origin": f"http://127.0.0.1:{port}",
                 "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request) as response:
        return response.status, json.load(response)


def record(name: str, operation: str, method: str, path: str, status: int, answer, *, query=None, body=None,
           today: str):
    request = {"method": method, "path": path}
    if query:
        request["query"] = query
    if body is not None:
        request["body"] = body
    fixture = {
        "format": "basis-ui-fixture/1",
        "operation_id": operation,
        "recorded_at": f"{today}T15:00:00Z",
        "request": request,
        "response": {"status": status, "media_type": "application/json", "body": answer},
    }
    (ROOT / "ui" / "fixtures" / f"{name}.json").write_text(json.dumps(fixture, indent=2) + "\n")
    print(f"wrote ui/fixtures/{name}.json")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--today", default=dt.date.today().isoformat())
    parser.add_argument("--port", type=int, default=8799)
    parser.add_argument("--binary", type=Path, default=ROOT / "target" / "debug" / "ticket-tui",
                        help="the ticket-tui to record from: the debug build unless given")
    args = parser.parse_args()

    def keep(*arguments, **options):
        record(*arguments, **options, today=args.today)

    database = ROOT / "target" / "fixtures" / "team.sqlite3"
    database.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([sys.executable, str(ROOT / "scripts" / "seed_team_db.py"), str(database), "--force",
                    "--today", args.today], check=True)
    server = subprocess.Popen(
        [str(args.binary), "--database", str(database), "serve", "--no-sync",
         "--port", str(args.port)],
        env={"TICKET_TUI_SERVE_TOKEN": TOKEN, "PATH": "/usr/bin:/bin", "HOME": str(Path.home())},
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    try:
        time.sleep(1.5)
        status, snapshot = call(args.port, "GET", "/snapshot")
        keep("snapshot", "get_snapshot", "GET", "/snapshot", status, snapshot)
        seq = snapshot["seq"]
        status, changes = call(args.port, "GET", f"/changes?since={seq}")
        keep("changes", "get_changes", "GET", "/changes", status, changes, query={"since": [str(seq)]})
        body = {"query": "assignee:@me", "showFinished": False}
        status, matched = call(args.port, "POST", "/query", body)
        keep("query", "query_items", "POST", "/query", status, matched, body=body)
        status, attention = call(args.port, "GET", "/attention")
        keep("attention", "get_attention", "GET", "/attention", status, attention)
        status, today = call(args.port, "GET", "/today")
        keep("today", "get_today", "GET", "/today", status, today)
        status, views = call(args.port, "GET", "/views")
        keep("views", "list_views", "GET", "/views", status, views)
        status, sprint = call(args.port, "GET", "/sprint")
        keep("sprint", "get_sprint", "GET", "/sprint", status, sprint)
        status, inbox = call(args.port, "GET", "/inbox")
        keep("inbox", "get_inbox", "GET", "/inbox", status, inbox)
        status, person = call(args.port, "GET", "/person?name=Avery+Chen")
        keep("person", "get_person", "GET", "/person", status, person, query={"name": ["Avery Chen"]})
        status, insights = call(args.port, "GET", "/insights")
        keep("insights", "get_insights", "GET", "/insights", status, insights)
        status, digest = call(args.port, "GET", "/digest?date=2026-11-24")
        keep("digest", "get_digest", "GET", "/digest", status, digest)
        # Fixture mode matches a query exactly, so each is kept with the query the page sends.
        status, hours = call(args.port, "GET", "/hours?person=me&range=week")
        keep("hours", "get_hours", "GET", "/hours", status, hours, query={"person": ["me"], "range": ["week"]})
        status, team_hours = call(args.port, "GET", "/hours?person=team&range=fortnight")
        keep("hours-team", "get_hours", "GET", "/hours", status, team_hours,
             query={"person": ["team"], "range": ["fortnight"]})
        # Team's lane headers and a person's week ask by name, which fixture mode matches on.
        for name, person in (("hours-team-week", "team"), ("hours-person", "Avery Chen")):
            status, named = call(args.port, "GET", f"/hours?person={person.replace(' ', '+')}&range=week")
            keep(name, "get_hours", "GET", "/hours", status, named, query={"person": [person], "range": ["week"]})
        doing = next(row for row in snapshot["rows"] if row["category"] == "InProgress" and row["pullRequests"]
                     and row["type"] not in ("Epic", "Feature", "Initiative"))
        status, item = call(args.port, "GET", f"/items/{doing['id']}")
        keep("item", "get_item", "GET", f"/items/{doing['id']}", status, item)
    finally:
        server.terminate()
        server.wait()
    return 0


if __name__ == "__main__":
    sys.exit(main())
