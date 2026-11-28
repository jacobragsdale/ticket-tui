#!/usr/bin/env python3
"""Write the OpenAPI document `ticket-tui serve` publishes.

    python3 scripts/serve_openapi.py

Writes src/serve/openapi.json, which the server embeds and its tests hold
every answer to, and ui/openapi.json, the copy the page's client is
generated from (`vp run client-pull` in ui/). Edit this file, not the JSON.
Paths leave out /api, as basis-ui's client adds it. Stdlib only.
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def ref(name):
    return {"$ref": f"#/components/schemas/{name}"}


def nullable(kind):
    return {"type": [kind, "null"]}


def array(items):
    return {"type": "array", "items": items}


def obj(title, properties, required=None):
    return {
        "title": title,
        "type": "object",
        "additionalProperties": False,
        "properties": properties,
        "required": list(properties) if required is None else required,
    }


def enum(title, values):
    return {"title": title, "type": "string", "enum": values}


INT = {"type": "integer"}
STR = {"type": "string"}
BOOL = {"type": "boolean"}
TIME = {"type": "string", "format": "date-time"}

S = {}
S["StateCategory"] = enum("StateCategory", ["Proposed", "InProgress", "Resolved", "Completed", "Removed", "Unknown"])
S["CodeState"] = enum("CodeState", ["none", "branch", "draft", "open", "approved", "merged", "failing"])
S["Row"] = obj("Row", {
    "id": INT, "rev": INT, "type": STR, "title": STR, "state": STR, "category": ref("StateCategory"),
    "assignee": nullable("string"), "priority": nullable("integer"), "area": STR, "iteration": STR,
    "tags": array(STR), "createdAt": TIME, "changedAt": TIME, "parent": nullable("integer"),
    "childrenDone": INT, "childrenTotal": INT, "code": ref("CodeState"), "pullRequests": array(INT),
    "url": STR, "detailsRev": INT, "age": nullable("integer"), "ageBand": INT, "moved": nullable("integer"),
    "quiet": nullable("integer"), "untouched": BOOL, "carried": INT, "stuck": BOOL, "blocked": BOOL,
    "remaining": nullable("number"),
})
S["StateOption"] = obj("StateOption", {"name": STR, "category": ref("StateCategory")})
S["TypeStates"] = obj("TypeStates", {"type": STR, "states": array(ref("StateOption"))})
S["SprintBucket"] = enum("SprintBucket", ["past", "current", "future", "backlog"])
S["Iteration"] = obj("Iteration", {
    "path": STR, "name": STR, "start": nullable("string"), "finish": nullable("string"),
    "bucket": {"anyOf": [ref("SprintBucket"), {"type": "null"}]},
})
S["SyncState"] = enum("SyncState", ["offline", "idle", "syncing", "failed", "paused", "follower", "demo"])
S["SyncStatus"] = obj("SyncStatus", {"state": ref("SyncState"), "lastSyncedAt": nullable("string"), "message": nullable("string")})
S["Landing"] = enum("Landing", ["today", "team", "items"])
S["Settings"] = obj("Settings", {"landing": ref("Landing"), "wipLimit": INT, "blockedTag": STR, "staleDays": INT})
S["AgeHistory"] = obj("AgeHistory", {
    "percentiles": {"anyOf": [array(INT), {"type": "null"}]}, "finished": INT,
})
S["Snapshot"] = obj("Snapshot", {
    "seq": INT, "me": nullable("string"), "organization": STR, "project": STR, "rows": array(ref("Row")),
    "states": array(ref("TypeStates")), "people": array(STR), "areas": array(STR),
    "iterations": array(ref("Iteration")), "tags": array(STR), "sync": ref("SyncStatus"), "settings": ref("Settings"),
    "roster": array(STR), "ageHistory": ref("AgeHistory"),
})
S["NoticeKind"] = enum("NoticeKind", ["info", "success", "error"])
S["Notice"] = obj("Notice", {"seq": INT, "kind": ref("NoticeKind"), "text": STR, "item": nullable("integer")})
S["Changes"] = obj("Changes", {
    "seq": INT, "reset": BOOL, "rows": array(ref("Row")), "removed": array(INT), "sync": ref("SyncStatus"),
    "notices": array(ref("Notice")),
})
S["QueryRequest"] = obj("QueryRequest", {"query": STR, "showFinished": BOOL, "highlights": array(STR)},
                        required=["query", "showFinished"])
S["Chip"] = obj("Chip", {"label": STR, "without": STR})
S["FacetValue"] = obj("FacetValue", {"value": STR, "count": INT, "selected": BOOL})
S["Facet"] = obj("Facet", {"field": STR, "label": STR, "values": array(ref("FacetValue"))})
S["QueryResult"] = obj("QueryResult", {
    "ids": array(INT), "ranked": BOOL, "hiddenFinished": INT, "facets": array(ref("Facet")), "unknown": array(STR),
    "highlighted": array(array(INT)), "chips": array(ref("Chip")),
})
S["Comment"] = obj("Comment", {"id": INT, "author": nullable("string"), "createdAt": TIME, "text": STR})
S["Change"] = obj("Change", {
    "revision": INT, "changedAt": TIME, "changedBy": nullable("string"), "field": STR,
    "oldValue": nullable("string"), "newValue": nullable("string"),
})
S["ItemRef"] = obj("ItemRef", {"id": INT, "title": STR, "type": STR, "state": STR, "category": ref("StateCategory")})
S["Vote"] = obj("Vote", {"name": STR, "vote": INT, "required": BOOL})
S["PullRequestStatus"] = enum("PullRequestStatus", ["active", "completed", "abandoned"])
S["PullRequestRef"] = obj("PullRequestRef", {
    "id": INT, "repo": STR, "title": STR, "status": ref("PullRequestStatus"), "draft": BOOL, "url": STR,
    "createdBy": STR, "votes": array(ref("Vote")), "build": nullable("string"),
})
S["BranchRef"] = obj("BranchRef", {"repo": STR, "name": STR})
S["Transition"] = obj("Transition", {
    "state": STR, "category": ref("StateCategory"), "from": TIME, "to": {"anyOf": [TIME, {"type": "null"}]},
    "days": {"type": "integer", "description": "Working days in the state, to `to` or to now"},
})
S["Transition"]["description"] = "One state the work item has been in, from the revisions feed; `to` is null for the state it is in now"
S["ActivityDay"] = obj("ActivityDay", {"date": STR, "events": INT})
S["ActivityDay"]["description"] = ("A day of the last 60 with meaningful events on the work item (a state move, a comment, a "
                                   "person's reassignment, a pull request opened or closed); days with none are left out")
S["ItemDetail"] = obj("ItemDetail", {
    "row": ref("Row"), "description": STR, "acceptanceCriteria": STR, "descriptionMarkdown": STR,
    "acceptanceCriteriaMarkdown": STR, "detailsLoading": BOOL,
    "comments": array(ref("Comment")), "history": array(ref("Change")), "ancestors": array(ref("ItemRef")),
    "children": array(ref("ItemRef")), "pullRequests": array(ref("PullRequestRef")), "branches": array(ref("BranchRef")),
    "transitions": array(ref("Transition")), "activity": array(ref("ActivityDay")),
})
S["Field"] = enum("Field", ["state", "title", "assignee", "priority", "tags", "iteration", "area", "description",
                           "acceptanceCriteria"])
S["EditBody"] = obj("EditBody", {"field": ref("Field"), "value": nullable("string"), "rev": INT})
S["BulkBody"] = obj("BulkBody", {"ids": array(INT), "field": ref("Field"), "value": nullable("string")})
S["Undo"] = obj("Undo", {"id": INT, "field": ref("Field"), "value": nullable("string")})
S["EditResult"] = obj("EditResult", {"rows": array(ref("Row")), "undo": array(ref("Undo"))})
S["CommentBody"] = obj("CommentBody", {"text": STR})
S["CreateBody"] = obj("CreateBody", {
    "type": STR, "title": STR, "assignee": nullable("string"), "iteration": nullable("string"),
    "area": nullable("string"), "priority": nullable("integer"), "tags": nullable("string"),
    "parent": nullable("integer"),
}, required=["type", "title"])
S["AttentionReason"] = enum("AttentionReason", ["stuck", "quiet", "untouched", "carried", "unplanned", "unowned",
                                                "blocked", "review", "overLimit", "idle"])
S["AttentionStatus"] = enum("AttentionStatus", ["open", "acked", "snoozed"])
S["AttentionEntry"] = obj("AttentionEntry", {
    "subject": STR, "item": nullable("integer"), "person": STR, "reason": ref("AttentionReason"), "label": STR,
    "rule": STR, "status": ref("AttentionStatus"), "until": nullable("string"),
})
S["Attention"] = obj("Attention", {"entries": array(ref("AttentionEntry")), "open": INT})
S["NewToMe"] = obj("NewToMe", {"id": INT, "assignedAt": TIME, "assignedBy": nullable("string")})
S["NeedsMeKind"] = enum("NeedsMeKind", ["review", "changes", "failing"])
S["NeedsMe"] = obj("NeedsMe", {
    "kind": ref("NeedsMeKind"), "pullRequest": INT, "title": STR, "url": STR, "since": nullable("string"),
    "items": array(INT),
})
S["Today"] = obj("Today", {"newToMe": array(ref("NewToMe")), "needsMe": array(ref("NeedsMe"))})
S["MarkKind"] = enum("MarkKind", ["ack", "snooze", "seen", "mute"])
S["MarkBody"] = obj("MarkBody", {
    "subject": STR, "kind": ref("MarkKind"), "reason": nullable("string"), "until": nullable("string"),
    "clear": BOOL,
}, required=["subject", "kind"])
S["Highlight"] = obj("Highlight", {"query": STR, "tone": enum("Tone", ["warning", "destructive", "info", "success"])})
WEB_VIEW = {
    "layout": enum("ViewLayout", ["list", "board", "matrix"]), "group": STR,
    "order": {"type": "string", "description": "Any short string the page chooses, such as `age:asc`"},
    "fields": array(STR),
    "density": enum("Density", ["comfortable", "compact"]), "doneDays": INT, "pinned": BOOL,
    "highlights": array(ref("Highlight")), "area": STR,
    "columns": {"type": ["string", "null"], "description": "The field a board's or a matrix's columns are by"},
    "summary": nullable("boolean"),
}
S["WebView"] = {"title": "WebView", "type": "object", "properties": WEB_VIEW}
# A listed view always carries `columns` and `summary`, null when it never set them, which keeps the generated mock
# within what TypeScript can type: each optional property is a spread of two shapes.
S["SavedWebView"] = {
    "title": "SavedWebView", "type": "object", "properties": WEB_VIEW, "required": ["columns", "summary"],
    "description": "A saved view's `web` part as the board stored it, `columns` and `summary` null when it never set them",
}
S["View"] = obj("View", {
    "name": STR, "query": STR, "web": {"anyOf": [ref("SavedWebView"), {"type": "null"}]}, "pinned": BOOL,
    "count": INT,
})
S["ViewBody"] = obj("ViewBody", {"query": STR, "web": ref("WebView")}, required=["query"])
NUMBER = {"type": "number"}
IDS = array(INT)
S["SprintScope"] = obj("SprintScope", {"planned": IDS, "added": IDS, "carried": IDS, "carriedTwice": IDS, "removed": IDS})
S["SprintStates"] = obj("SprintStates", {"todo": IDS, "doing": IDS, "review": IDS, "done": IDS})
S["PersonLoad"] = obj("PersonLoad", {
    "person": nullable("string"), "todo": INT, "doing": INT, "review": INT, "done": INT, "remaining": NUMBER,
    "capacity": nullable("number"), "daysOff": INT,
})
S["SprintLink"] = obj("SprintLink", {"path": STR, "name": STR})
S["BurnupDay"] = obj("BurnupDay", {"date": STR, "scope": INT, "done": INT})
S["BurnupDay"]["description"] = ("One working day of the sprint: the work items in it at the end of the day, and how many "
                                 "of them were done")
S["Sprint"] = obj("Sprint", {
    "path": STR, "name": STR, "start": nullable("string"), "finish": nullable("string"),
    "bucket": nullable("string"), "previous": nullable("string"), "next": nullable("string"),
    "daysLeft": INT, "workingDays": INT, "trailing": INT, "scope": ref("SprintScope"), "states": ref("SprintStates"),
    "people": array(ref("PersonLoad")), "noActivity": IDS, "leftovers": IDS, "capacityKnown": BOOL,
    "sprints": array(ref("SprintLink")), "burnup": array(ref("BurnupDay")),
})
S["ChangeKind"] = enum("ChangeKind", ["state", "assigned", "sprint", "comments", "prOpened", "prClosed"])
S["ItemChange"] = obj("ItemChange", {"item": INT, "at": STR, "by": nullable("string"), "kind": ref("ChangeKind"), "text": STR})
S["InboxRow"] = obj("InboxRow", {"item": INT, "title": STR, "latest": STR, "unread": BOOL, "changes": array(ref("ItemChange"))})
S["Inbox"] = obj("Inbox", {"rows": array(ref("InboxRow")), "unread": INT, "now": STR})
S["InboxAction"] = obj("InboxAction", {
    "item": INT, "action": enum("InboxActionKind", ["read", "unread", "done", "snooze", "mute", "unmute"]),
})
S["Person"] = obj("Person", {
    "person": STR, "items": IDS, "attention": array(ref("AttentionEntry")), "changes": array(ref("ItemChange")),
    "since": STR, "load": {"anyOf": [ref("PersonLoad"), {"type": "null"}]},
})
S["StartResult"] = obj("StartResult", {"rows": array(ref("Row")), "undo": array(ref("Undo")), "branch": STR})
S["Week"] = obj("Week", {
    "start": STR, "finished": INT, "started": INT, "created": INT, "finishedIds": IDS, "startedIds": IDS,
    "createdIds": IDS,
})
S["FlowDay"] = obj("FlowDay", {"date": STR, "todo": INT, "doing": INT, "done": INT})
S["FlowDay"]["description"] = ("The team's work items by state category at the end of one working day; `doing` holds "
                               "resolved work too, and `done` only what finished on or after the window's first day")
S["CycleBucket"] = obj("CycleBucket", {"days": INT, "count": INT, "ids": IDS})
S["CycleBucket"]["description"] = ("Finished work whose cycle time was `days` working days; the last bucket, 30, holds "
                                   "30 and more")
S["Insights"] = obj("Insights", {
    "cycleP50": nullable("integer"), "cycleP70": nullable("integer"), "cycleP85": nullable("integer"),
    "finishedCounted": INT, "throughput": array(ref("Week")), "inProgress": INT, "pastP85": IDS,
    "carriedTwice": IDS, "unowned": IDS, "quiet": IDS,
    "flow": {**array(ref("FlowDay")), "description": "The last 30 working days, oldest first"},
    "cycle": {**array(ref("CycleBucket")),
              "description": "Cycle time in working days, one bucket a day from 0 to 30, the last holding 30 and more"},
})
S["Digest"] = obj("Digest", {"since": STR, "until": STR, "markdown": STR})
S["HourEntry"] = obj("HourEntry", {"id": STR, "task": INT, "hours": {"type": "number"}})
S["ProposedHours"] = obj("ProposedHours", {"task": INT, "hours": {"type": "number"}})
S["DayHours"] = obj("DayHours", {
    "date": STR, "required": {"type": "number"}, "logged": {"type": "number"}, "known": BOOL, "off": BOOL,
    "entries": array(ref("HourEntry")), "proposed": array(ref("ProposedHours")),
})
S["PersonHours"] = obj("PersonHours", {"person": STR, "days": array(ref("DayHours"))})
S["Hours"] = obj("Hours", {
    "configured": BOOL, "othersVisible": BOOL, "dayHours": {"type": "number"}, "blockHours": {"type": "number"},
    "timeOffTask": nullable("integer"), "me": nullable("string"), "today": STR, "dates": array(STR),
    "people": array(ref("PersonHours")), "error": nullable("string"),
})
S["HoursAction"] = {
    "title": "HoursAction", "type": "object",
    "properties": {
        "action": enum("HoursActionKind", ["log", "accept", "copyYesterday"]), "date": STR, "task": INT,
        "hours": {"type": "number"}, "dates": array(STR),
    },
    "required": ["action"],
}
S["Problem"] = {
    "title": "Problem", "type": "object",
    "properties": {"type": STR, "title": STR, "status": INT, "detail": STR},
    "required": ["type", "title", "status"],
}

PROBLEM = {"description": "A problem", "content": {"application/problem+json": {"schema": ref("Problem")}}}


def ok(schema, status_text="Successful Response"):
    return {"description": status_text, "content": {"application/json": {"schema": schema}}}


def body(schema):
    return {"required": True, "content": {"application/json": {"schema": schema}}}


P = {
    "/snapshot": {"get": {
        "operationId": "get_snapshot", "summary": "Every in-scope row with what the page needs to draw it",
        "responses": {"200": ok(ref("Snapshot")), "401": PROBLEM},
    }},
    "/changes": {"get": {
        "operationId": "get_changes", "summary": "Rows changed and removed since a sequence number",
        "parameters": [{"name": "since", "in": "query", "required": True, "schema": {"type": "integer", "minimum": 0}}],
        "responses": {"200": ok(ref("Changes")), "401": PROBLEM, "422": PROBLEM},
    }},
    "/query": {"post": {
        "operationId": "query_items", "summary": "The ids a query matches, and its facet counts",
        "requestBody": body(ref("QueryRequest")),
        "responses": {"200": ok(ref("QueryResult")), "401": PROBLEM, "403": PROBLEM, "422": PROBLEM},
    }},
    "/items/{id}": {"get": {
        "operationId": "get_item", "summary": "One work item's details",
        "parameters": [{"name": "id", "in": "path", "required": True, "schema": INT}],
        "responses": {"200": ok(ref("ItemDetail")), "401": PROBLEM, "404": PROBLEM},
    }},
    "/items/{id}/edit": {"post": {
        "operationId": "edit_item", "summary": "Change one field; on the board at once, to Azure DevOps behind it",
        "parameters": [{"name": "id", "in": "path", "required": True, "schema": INT}],
        "requestBody": body(ref("EditBody")),
        "responses": {"200": ok(ref("EditResult")), "401": PROBLEM, "403": PROBLEM, "404": PROBLEM,
                      "409": PROBLEM, "422": PROBLEM},
    }},
    "/bulk": {"post": {
        "operationId": "edit_items", "summary": "Change one field on many work items",
        "requestBody": body(ref("BulkBody")),
        "responses": {"200": ok(ref("EditResult")), "401": PROBLEM, "403": PROBLEM, "404": PROBLEM,
                      "409": PROBLEM, "422": PROBLEM},
    }},
    "/items/{id}/comment": {"post": {
        "operationId": "comment_on_item", "summary": "Post a comment; it lands as a notice and in the details",
        "parameters": [{"name": "id", "in": "path", "required": True, "schema": INT}],
        "requestBody": body(ref("CommentBody")),
        "responses": {"204": {"description": "Queued"}, "401": PROBLEM, "403": PROBLEM, "404": PROBLEM,
                      "409": PROBLEM, "422": PROBLEM},
    }},
    "/items": {"post": {
        "operationId": "create_item", "summary": "Create a work item; it lands as a notice and a new row",
        "requestBody": body(ref("CreateBody")),
        "responses": {"204": {"description": "Queued"}, "401": PROBLEM, "403": PROBLEM, "409": PROBLEM,
                      "422": PROBLEM},
    }},
    "/attention": {"get": {
        "operationId": "get_attention", "summary": "What needs a conversation, each with its reason and status",
        "responses": {"200": ok(ref("Attention")), "401": PROBLEM},
    }},
    "/today": {"get": {
        "operationId": "get_today", "summary": "What is new to me, and the pull requests waiting on me",
        "responses": {"200": ok(ref("Today")), "401": PROBLEM},
    }},
    "/marks": {"post": {
        "operationId": "set_mark", "summary": "Acknowledge, snooze, mark seen or mute, or take one off",
        "requestBody": body(ref("MarkBody")),
        "responses": {"204": {"description": "Kept"}, "401": PROBLEM, "403": PROBLEM, "422": PROBLEM},
    }},
    "/items/{id}/start": {"post": {
        "operationId": "start_item", "summary": "Assign to me, move to in progress, and answer with the branch name",
        "parameters": [{"name": "id", "in": "path", "required": True, "schema": INT}],
        "responses": {"200": ok(ref("StartResult")), "401": PROBLEM, "403": PROBLEM, "404": PROBLEM, "409": PROBLEM},
    }},
    "/insights": {"get": {
        "operationId": "get_insights", "summary": "The team's flow: cycle time, throughput, work in progress, exceptions",
        "responses": {"200": ok(ref("Insights")), "401": PROBLEM},
    }},
    "/digest": {"get": {
        "operationId": "get_digest", "summary": "The week's digest as Markdown",
        "parameters": [{"name": "date", "in": "query", "required": False, "schema": STR}],
        "responses": {"200": ok(ref("Digest")), "401": PROBLEM},
    }},
    "/sprint": {"get": {
        "operationId": "get_sprint", "summary": "One sprint: scope, states, each person against capacity, and two lists",
        "parameters": [{"name": "path", "in": "query", "required": False, "schema": STR}],
        "responses": {"200": ok(ref("Sprint")), "401": PROBLEM, "404": PROBLEM},
    }},
    "/inbox": {
        "get": {
            "operationId": "get_inbox", "summary": "What changed since I last looked, one row per work item",
            "responses": {"200": ok(ref("Inbox")), "401": PROBLEM},
        },
        "post": {
            "operationId": "mark_inbox", "summary": "Read, finish, snooze or mute one Inbox row",
            "requestBody": body(ref("InboxAction")),
            "responses": {"204": {"description": "Marked"}, "401": PROBLEM, "403": PROBLEM, "422": PROBLEM},
        },
    },
    "/person": {"get": {
        "operationId": "get_person", "summary": "One person: their work, their attention entries, what changed since yesterday",
        "parameters": [{"name": "name", "in": "query", "required": True, "schema": STR}],
        "responses": {"200": ok(ref("Person")), "401": PROBLEM, "422": PROBLEM},
    }},
    "/hours": {
        "get": {
            "operationId": "get_hours", "summary": "Hours by person and day: required, logged, and proposed",
            "parameters": [
                {"name": "from", "in": "query", "required": False, "schema": STR},
                {"name": "to", "in": "query", "required": False, "schema": STR},
                {"name": "person", "in": "query", "required": False, "schema": STR},
                {"name": "range", "in": "query", "required": False, "schema": enum("HoursRange", ["week", "fortnight"])},
            ],
            "responses": {"200": ok(ref("Hours")), "401": PROBLEM},
        },
        "post": {
            "operationId": "log_hours", "summary": "Log hours, accept a proposal, or copy yesterday, for me",
            "requestBody": body(ref("HoursAction")),
            "responses": {"204": {"description": "Logged"}, "401": PROBLEM, "403": PROBLEM, "422": PROBLEM},
        },
    },
    "/views": {"get": {
        "operationId": "list_views", "summary": "The saved views, shared with the TUI, with what each lists now",
        "responses": {"200": ok(array(ref("View"))), "401": PROBLEM},
    }},
    "/views/{name}": {
        "put": {
            "operationId": "save_view", "summary": "Save a view, keeping what the TUI stored in it",
            "parameters": [{"name": "name", "in": "path", "required": True, "schema": STR}],
            "requestBody": body(ref("ViewBody")),
            "responses": {"204": {"description": "Saved"}, "401": PROBLEM, "403": PROBLEM, "422": PROBLEM},
        },
        "delete": {
            "operationId": "delete_view", "summary": "Delete a view",
            "parameters": [{"name": "name", "in": "path", "required": True, "schema": STR}],
            "responses": {"204": {"description": "Deleted"}, "401": PROBLEM, "403": PROBLEM},
        },
    },
    "/sync": {"post": {
        "operationId": "sync_now", "summary": "Pull from Azure DevOps now",
        "responses": {"204": {"description": "Asked for"}, "401": PROBLEM, "403": PROBLEM},
    }},
}

DOCUMENT = {"openapi": "3.1.0", "info": {"title": "ticket-tui serve", "version": "1"}, "paths": P,
            "components": {"schemas": S}}

if __name__ == "__main__":
    text = json.dumps(DOCUMENT, indent=2) + "\n"
    for path in (ROOT / "src" / "serve" / "openapi.json", ROOT / "ui" / "openapi.json"):
        path.write_text(text)
        print(f"wrote {path.relative_to(ROOT)}")
