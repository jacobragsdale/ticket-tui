---
name: ticket-tui-context
description: See what the user is looking at in a running ticket-tui, and act on this Azure DevOps project with agent-cli. Use when the user says "this ticket", "the selected one", "my pull request" or "the build" while ticket-tui is open, or when a task touches this project's work items, pull requests, repositories or CI.
---

# ticket-tui

ticket-tui is a terminal front-end for one Azure DevOps project: work items,
repositories, pull requests and pipelines, one per tab, over a local SQLite
copy of the project. It is for the person at the keyboard. Two things in it
are for you: the live context file that says what is on screen, and the
database it reads from.

Reading and changing Azure DevOps is
[agent-cli](https://github.com/jacobragsdale/agent-cli)'s `ado` domain, live
against the service. `agent-cli ado` lists its commands, `agent-cli search
<words>` finds one, and `--help` on any of them shows its flags and output.
It reads `[ado]` from its own `config.toml`, or `AGENT_CLI_ADO_ORG`,
`AGENT_CLI_ADO_PROJECT` and `AGENT_CLI_ADO_CODE_PROJECT`.

| To | Run |
|---|---|
| read the backlog | `agent-cli ado workitem list --state Doing --assignee @me` |
| read one work item | `agent-cli ado workitem get 627` |
| change one | `agent-cli ado workitem update 627 --state Doing --if-rev 5` |
| comment | `agent-cli ado workitem comment 627 "Rewrote the skill; gates green."` |
| add one | `agent-cli ado workitem create --type Issue --title T --parent 624` |
| pull requests | `agent-cli ado pr list --reviewer @me`, `pr get 11`, `pr vote 11 approve` |
| builds | `agent-cli ado run list --pipeline P`, `run get 14`, `run logs 14`, `run wait 14` |
| approvals | `agent-cli ado approval list`, `approval approve ID --yes` |

A write lands in Azure DevOps; a running ticket-tui shows it at its next pull
(every 60 seconds by default), not at once.

## What the user is looking at

While the TUI runs it publishes `tickets.context.json` beside the database,
describing **every tab whether or not it is showing**, plus `active_tab` — so
you never have to ask the user to press a key. Read it whenever they say
"this ticket", "the selected one", "my pull request", or "the build":

```console
uv run .agents/skills/ticket-tui-context/scripts/read_context.py
uv run .agents/skills/ticket-tui-context/scripts/read_context.py --json
uv run .agents/skills/ticket-tui-context/scripts/read_context.py --details
```

`--database PATH` if the TUI was started with one; `--details` joins the
selected work item to its full SQLite records (description, relations,
comments, history). If the file is missing, no TUI is running — say so and ask
agent-cli instead of guessing.

Interpreting what comes back:

- **Freshness first.** `sync.offline` means the run never refreshes;
  `sync.last_error` means the last pull failed; `sync.last_success_at` is when
  the rows were last confirmed against Azure DevOps. When any of those says the
  rows are old, describe them as last-synced values, not live ones.
- **`pending_edits`** are writes sent and not answered. The rows already show
  them optimistically, so report them as in flight, not as stored.
- **`active_tab`** is where the user is. Every other tab is still described, so
  "my pull request" is answerable from the Work items tab.
- **Visible rows** are only the rendered viewport — compare against the matching
  and total counts before saying "there are N".
- **`work_items.tickets.finished_hidden`** means the table is leaving Done and
  Removed work out, which it does by default and the query does not say. The
  matching count is then the open backlog; `agent-cli ado workitem list` has no
  such rule.
- **A stale-process warning** means the file survived an unclean exit. It is the
  last observed view, not a live one.

Field-level semantics, including exactly when each `sync` field moves:
[references/context-schema.md](references/context-schema.md).

## How fresh the TUI's rows are

A running ticket-tui pulls every 60 seconds by default (`--refresh SECONDS`,
`TICKET_TUI_REFRESH`; `0` turns the timer off), and picks up another process's
database writes within a second. Before reading the database or the context
file for anything time-sensitive, force a pull:

```console
ticket-tui sync            # incremental, from the stored watermark
ticket-tui sync --full     # replace everything stored
```

It prints `Synced 100 work items, 4 repos, 1 pipeline, 1 run, 3 pull requests
from jacobragsdale/development`. Anything that stopped the pull is an error and
exits non-zero. agent-cli needs none of this: it reads Azure DevOps live.

## Working agreement on this project

The backlog lives in Azure DevOps (`jacobragsdale/development`, Basic process:
`To Do` → `Doing` → `Done`), Epics holding Issues. Write the ticket first — one
work item with `Problem` / `Approach` / `Done when:` under the right Epic — set
it to `Doing` when you start so a concurrent agent does not pick it up,
implement it on `main` (no worktrees, no feature branches) with `cargo fmt`,
`clippy -D warnings`, `cargo test --all-targets` and `cargo build --release`
green and a commit and push at every working checkpoint, then comment what
shipped and set it `Done`. Comment first: a comment bumps the revision, so the
state edit after it is the one that needs the fresh `rev`. The comment says what
landed, what differed from the ticket, and what was left out.

`HANDOFF.md` in the repository root points at what is next; the work items
themselves are the backlog.

## Recipes

**Create a child under the selected Epic**

```console
uv run .agents/skills/ticket-tui-context/scripts/read_context.py   # read Selected
agent-cli ado workitem create --type Issue --title "Stale ticket highlighting" \
  --parent 624 --assignee @me --priority 3 --tags manager \
  --description "$(cat /tmp/654.md)"
```

**Everything in an Epic**

```console
agent-cli ado workitem get 624 --fields title,description,children
agent-cli ado workitem list --parent 624
```

**Is my pull request ready to merge?**

```console
agent-cli ado pr get 11 --fields status,is_draft,merge_status,reviewers,policies
```
Ready means `status` `active`, `is_draft` false, `merge_status` `succeeded`,
every required reviewer with a positive `vote`, and every policy passing. Then
`agent-cli ado pr complete 11 --strategy squash --yes`, or `pr update 11
--autocomplete on` and let the policies finish it.

**Trigger the build and watch it**

```console
agent-cli ado run create --pipeline 'ticket-tui CI' --branch main --fields id
agent-cli ado run wait <id>; echo "exit $?"
```
`run wait` exits 0 succeeded, 1 not, 124 still going (run it again). On 1,
`agent-cli ado run get <id> --fields failed` names what failed and `run logs
<id>` reads it.

## If you must call REST directly

Only when agent-cli does not cover it — deleting a work item, an endpoint
neither tool implements. This organization is backed by a Microsoft personal
account, so **every request needs `X-VSS-ForceMsaPassThrough: true`**; without
it Azure DevOps answers `302` with a sign-in page rather than the resource,
which reads like a broken URL. The token comes from `az account
get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798`. The working
`curl` shape, every endpoint ticket-tui uses, and what a `401` means:
[references/rest-fallback.md](references/rest-fallback.md).

## References

- [references/filters.md](references/filters.md) — the TUI's search grammars,
  one per tab, which the context's `search.query` fields are written in.
- [references/context-schema.md](references/context-schema.md) — the live
  context JSON, schema version 3.
- [references/database.md](references/database.md) — the SQLite tables an agent
  may read directly.
- [references/rest-fallback.md](references/rest-fallback.md) — authentication
  and the MSA pass-through header.
