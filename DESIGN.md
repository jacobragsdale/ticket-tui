# ticket-tui design

How ticket-tui works and why, in full: the flags, the sync protocol, the
revision rules an edit obeys, every screen and key, the database schema, and
the context file agents read. [README.md](README.md) is the short way in.

- [Run it](#run-it)
- [Authentication](#authentication)
- [Organization and projects](#organization-and-projects)
- [Sync](#sync)
- [Editing](#editing)
- [Creating work items](#creating-work-items)
- [Deleting work items](#deleting-work-items)
- [Sprint summary](#sprint-summary)
- [Tabs](#tabs)
- [Repos](#repos)
- [Pull requests](#pull-requests)
- [Pipelines](#pipelines)
- [Controls](#controls)
- [The web board](#the-web-board)
- [Database reference](#database-reference)
- [Subcommands](#subcommands)
- [Live agent context](#live-agent-context)
- [Roadmap](#roadmap)
- [Develop and verify](#develop-and-verify)

## Run it

You need Rust 1.89 or newer, a macOS or Linux terminal, and access to an Azure
DevOps project.

1. Sign in with the Azure CLI:

   ```console
   az login
   ```

2. Point ticket-tui at an organization and project, then pull the work items:

   ```console
   cargo run --release -- sync --org my-org --project my-project
   ```

3. Later runs open the database immediately and pull in the background:

   ```console
   cargo run --release
   ```

4. Press `/`, type part of a ticket title or a filter such as `state:active`,
   and watch the table update. Press `Esc` to leave the search box while
   retaining the filter.

5. Select a ticket and press `o` to open it on `dev.azure.com`.

6. Press `q` to exit.

Press `r` at any time to pull immediately.

`--refresh SECONDS` changes how often the background pull runs, and `--refresh
0` turns the timer off, leaving `r` as the only way to pull:

```console
cargo run --release -- --refresh 300
```

`TICKET_TUI_REFRESH` sets the same interval, and `--query` narrows what a pull
asks Azure DevOps for; both are under
[Organization and projects](#organization-and-projects).

Without a configured organization the TUI runs offline: it browses the database,
never contacts the network, and `r` reports the missing organization. An empty
database then opens to a status line that says to set `devops.org` and
`devops.project` in `config.toml` (naming its path) or run
`ticket-tui sync --org ORG --project PROJECT` to pull work items.

To use another database file:

```console
cargo run --release -- --database ./tickets.sqlite3
```

## Authentication

ticket-tui borrows the Azure CLI's login. It runs

```console
az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798
```

and sends the result as an `Authorization: Bearer` header together with
`X-VSS-ForceMsaPassThrough: true`, which organizations backed by a Microsoft
personal account require.

Setting `AZURE_DEVOPS_EXT_PAT` to a personal access token takes precedence and
switches to Basic authentication, for environments without the Azure CLI. A
`401` or `302` response is reported as rejected credentials with a reminder to
run `az login`.

An access token expires in about an hour, well within one session, so a request
Azure DevOps refuses is retried once with a freshly minted token before it is
reported.

ticket-tui stores no secrets. It reads the token from the CLI or the environment
on each sync and keeps nothing but work-item data in SQLite.

## Organization and projects

Every value is resolved in this order:

1. the `--org`, `--project` and `--code-project` flags;
2. the `TICKET_TUI_ORG`, `TICKET_TUI_PROJECT` and `TICKET_TUI_CODE_PROJECT`
   environment variables;
3. the `[devops]` table in `config.toml`;
4. the `[defaults]` entries in `~/.azure/azuredevops/config`, written by
   `az devops configure --defaults organization=... project=...`
   (`AZURE_CONFIG_DIR` moves that file).

`--org` accepts a bare slug, `https://dev.azure.com/<slug>`, or
`https://<slug>.visualstudio.com`; all three reduce to the slug. Without an
organization and a project the TUI browses the database offline and never
syncs; `ticket-tui sync` with an unresolved value fails with the missing flag,
variable, and command spelled out.

### Two projects, one organization

A shop whose board lives in one project and whose code lives in another says so
once: `project` is where the work items are, `code_project` is where the
repositories, pull requests and pipelines are. Left unsaid, the code project is
the project, which is what one project in one place has always meant.

The split is a property of the URL and nothing else. Every `wit` and `wiql`
call, the teams behind the assignee picker, and the address a work item opens
at use `project`; every `git`, `build`, `pipelines`, `approvals` and
`pullrequests` call goes through `AzureClient::code_url` and uses
`code_project`. One client, one token, one organization: `X-VSS-ForceMsaPassThrough`
still travels on all of them, exactly as `az devops` sends it. The database
overlay's sync line adds `· code <code_project>` when the two differ and says
nothing when they do not.

### The database remembers which project it holds

Every successful pull records the organization and project it ran under in the
`sync_meta` table. A run that resolves a different pair will not sync into a
database that already holds work items: the sync worker never starts, the TUI
opens offline over the rows that are there, and the notification — and the `i`
overlay's sync line — says

```text
Database holds other-org/borealis; pass --database for another project or run `ticket-tui sync --full` to replace it
```

so a typo in `--project`, or a `TICKET_TUI_ORG` left over from yesterday, cannot
quietly replace a database. `ticket-tui sync --full` is how the replacement is
asked for: it pulls the new project in full and re-stamps the database with it. A database
with nothing in it, or one written before this was recorded, adopts whatever the
next pull brings.

### `TICKET_TUI_REFRESH`

`TICKET_TUI_REFRESH` mirrors `--refresh`, so a shell profile can set the pull
interval once. The flag wins when both are given, and a value that is not a
number of seconds is a startup error naming the variable rather than a silent
fall back to the default.

### `--stale-days` and `TICKET_TUI_STALE_DAYS`

How long a work item may sit untouched before the details pane's Changed line
flags it:

```console
cargo run --release -- --stale-days 21
```

`TICKET_TUI_STALE_DAYS` sets the same threshold, so a shell profile can set it
once. The flag wins when both are given, a value that is not a number of days
is a startup error naming the variable, and either one beats whatever the last
session remembered. **Set stale threshold** in the command palette steps
through 7, 14, 21, and 30 days, has the last word for the rest of the run, and
is what gets saved. See [Stale-item
highlighting](#stale-item-highlighting).

### `config.toml`

One file holds everything a workplace does not change from run to run:

```toml
[devops]                      # tabs 1 to 4, and every subcommand
org = "myorg"                 # slug or https://dev.azure.com/myorg
project = "ISTO"              # where the work items live
code_project = "Fiquants"     # repos, pull requests and pipelines; left out = project
# query = "[System.AreaPath] UNDER 'ISTO\\Team'"   # optional WIQL scope on every pull
# team = "Payments"           # the team whose areas, members and sprint this is
# workspace = "~/dev"         # where clones live; a leading ~ is the home directory

[notify]                      # a desktop notification when a watched thing moves
command = "notify-send {title} {body}"        # left out: nothing is ever run
```

`config.example.toml` at the root of the repository is the whole file,
commented, `[theme]` included; copying it to
`~/.config/ticket-tui/config.toml` and editing it is the setup.

Every key is optional and every one of them is a default: the flag wins, then
the `TICKET_TUI_*` variable, then this file, then whatever the Azure CLI is
set to — `az devops configure` for the organization and the project. Keys a
build does not know are ignored, so the file can grow without an older binary
refusing it. A blank string is refused, because it would otherwise mask the
flag and the variable behind it: `devops.project is blank; give it a value or leave
it out`. The file is read once, straight after the command line is parsed, and
a file that will not parse stops the TUI and every subcommand alike; the
mid-run reload keeps reporting a broken file in the footer instead, because by
then there is a footer to report it in.

### `[notify]`: a desktop notification when a watched thing changes

The workers know the second something moves, and repaint a screen you may not
be looking at. `[notify]` is the one line that reaches you anyway:

```toml
[notify]
command = "notify-send {title} {body}"
```

The command is run through `sh -c`, detached, with stdin, stdout and stderr on
`/dev/null` and nothing waited on; the finished ones are reaped the next time
one fires. A configured command rather than a built-in notifier because the
right one varies by machine and multiplexer — the same reasoning that made the
theme a `config.toml` palette. It travels with the theme: the file is re-read
whenever it changes, so writing the table starts notifying a
running ticket-tui.

**The escaping rule, exactly:** `{title}` and `{body}` are each replaced by the
text as one complete single-quoted shell word — wrapped in `'…'`, with every
`'` inside written `'\''`. `he said "hi"` becomes `'he said "hi"'` and `it's`
becomes `'it'\''s'`. So **write the placeholders where an argument goes and put
no quotes of your own around them**: `notify-send {title} {body}`, never
`notify-send "{title}"`. Whatever the text holds — a quote, a space, `$HOME`, a
`;` — the command receives it verbatim as one argument. The macOS spelling in
`config.example.toml` follows the same rule by handing both values to
`osascript` through `argv` rather than pasting them into the AppleScript
source, which is what keeps a title with a `"` in it one string:

```toml
command = "osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title (item 1 of argv)' -e 'end run' {title} {body}"
```

Four things fire it — a fixed list, not a rule engine:

1. A watched run finishes: `✓ Build 20260829.14 succeeded · 4m 12s`, the
   pipeline and branch under it.
2. A pull request you wrote gains or changes a vote, or completes or is
   abandoned: `!812 approved by Dana Ali`, its title under it.
3. One turns up wanting a review you have not given: `!812 wants your review`.
4. An approval lands that was not waiting before:
   `Build 20260829.14 waits on your approval`.

Every one of them is edge-triggered, once per transition, and **the first read
of each source is the baseline rather than news**: the first snapshot of the
pull requests, the first list of approvals. A restart does not replay what
happened while ticket-tui was
closed, and a queue that was already waiting when it opened stays quiet.

The same words go to the status line whether or not the table is there — the
footer is what you see when there is none — so the app and the desktop can
never disagree. A command that will not start is said in the footer once and
not again, because a toast a minute about a notifier is worse than no
notifications. There is no opt-out flag: removing the table is the opt-out.

### `--theme`, `TICKET_TUI_THEME` and `config.toml`

Which palette the TUI paints with:

```console
cargo run --release -- --theme terminal-light
```

There are four. `terminal` is the default: the sixteen ANSI colours, so
whatever palette the terminal itself is set to shows through, over SSH too.
`terminal-light` swaps the few of those that vanish on a white ground.
`mono` is what the standard `NO_COLOR` variable selects, and `NO_COLOR` beats
everything else: every colour reset, so weight and glyphs carry each
distinction alone. `custom` is built from a palette in
`$XDG_CONFIG_HOME/ticket-tui/config.toml` (`~/.config/ticket-tui/config.toml`
by default, on macOS as well):

```toml
[theme]
preset = "custom"          # optional: terminal · terminal-light · mono · custom

[theme.custom]             # what `theme apply` writes, in its own words
name = "neon-void"
appearance = "dark"
bg = "#05060a"
bg_deep = "#000000"
surface = "#0b0d14"
overlay = "#171b28"
fg = "#dfe6ff"
subtle = "#aab4dd"
muted = "#626c9c"
accent = "#c07cff"
red = "#ff5f87"
green = "#4ef5a4"
yellow = "#ffd75f"
blue = "#61a8ff"
cyan = "#4fe8ff"
orange = "#ff9e5e"
teal = "#29e0c8"
```

The table is the vocabulary of the `theme` tool, which applies one palette to
every program on the machine and has ticket-tui as one of its targets; a
palette written by hand works the same way. `preset` may be left out: a file
with a `[theme.custom]` table paints with it, and a file without one paints
with `terminal`. The flag wins over `TICKET_TUI_THEME`, both win over the
file, and a name that is none of the four is a startup error naming them.
The file is optional; a file that does not parse, or a `custom` preset with no
palette, is reported in the footer and the theme stays as it was.

A running ticket-tui reads the file again whenever it changes — it looks at
the file's clock once a second, on wake-ups the event loop makes anyway — so
`theme pick` repaints the app live, and the footer says which palette it is
now showing. A theme chosen by the flag or the variable keeps winning over the
file for the whole run.

### `--workspace` and `TICKET_TUI_WORKSPACE`

Where the Repos tab looks for clones and makes new ones:

```console
cargo run --release -- --workspace ~/src
```

`TICKET_TUI_WORKSPACE` sets the same directory and `workspace` under `[devops]`
in `config.toml` is the third way to say it, in that order of precedence; a
leading `~/` in the file is the home directory. Without any of the three it is
`~/dev`. See [The workspace](#the-workspace).

### `--query`: how much of the project to sync

A project too large to hold whole is narrowed with `--query`, or
`TICKET_TUI_QUERY`, which takes one extra WIQL condition:

```console
cargo run --release -- --query "[System.ChangedDate] > @today-180"
cargo run --release -- --query "[System.WorkItemType] <> 'Test Case'"
```

The condition is ANDed into both the full and the incremental query, in
parentheses so its own `OR` cannot swallow the clauses around it, and is passed
to Azure DevOps verbatim: WIQL is its dialect to parse, so a mistake comes back
as the usual sync failure notification rather than as a local guess about what
is legal.

The scope is stored in `sync_meta` as `sync_scope`. Changing it — or dropping it
— makes the next pull a full one, because a watermark says what changed, not
what the old condition kept out: only a full pull can bring in what a widened
scope now admits and drop what a narrowed one now excludes.

The `i` overlay's sync line names all of it: the organization and project, the
refresh interval or `on request` when the timer is off, the scope when one is
configured, the team when one is, and how the last pull went.

### `team`: some teams' slice of a department board

A project that is one board for a whole department is narrowed to one team or
several with `team` in `config.toml` (a name or a list of them), `--team`
(repeatable), or `TICKET_TUI_TEAM` (comma separated); `ticket-tui teams`
prints the names to choose from, spelled as the project spells them. The
teams are Azure DevOps's own. Each one's area paths, read once a run from
`{project}/{team}/_apis/work/teamsettings/teamfieldvalues`, become a
condition — `UNDER` for a path held with its children, `=` for one held alone,
ORed in parentheses — the teams' conditions ORed together in turn, and the lot
ANDed with any `query` written beside it, so the stored scope, the full pull a
changed team forces, and everything above hold as written: two teams pull two
teams' areas, never the project. Their members are what the assignee picker
offers instead of every team in the project. Their current sprints, read with
every pull from `teamsettings/iterations?$timeframe=current` and stored in
`sync_meta` as `team_current_iteration` one a line, are what
`iteration:@current` means — a row in any of them is current — and the first
team's is what a quick capture files into; the calendar heuristic under
[Sprint summary](#sprint-summary) answers only without a team. A run with no
session yet opens on **Current sprint** rather than Mine, and the status bar
names the teams beside the project.

A team's areas hold its whole history, and a large team has a long one. The
teams do not trim it; `query` does, the same way it trims a project — for
example `[System.State] <> 'Closed' OR [System.ChangedDate] > @today-90`.

The parents a team's rows hang off usually live outside its areas. After every
pull, the parents the batch names that neither it nor the database holds are
read by id, and their parents in turn, until nothing is missing, so the family
tree reaches its Epic. They stay for as long as something in the scope hangs
off them: the deletion pass keeps every ancestor of a live work item. An
Epic's child progress counts only the children the database holds, which is
the team's own.

## Sync

A sync worker pulls in the background on a timer, every 60 seconds by default,
and whenever `r` asks it to. The TUI opens from the database straight away and
the first pull runs behind it, so a state flipped in Azure DevOps appears within
one interval without a keypress. `ticket-tui sync` runs one pull and exits,
without opening the TUI at all. Only one
pull runs at a time: `r` during one reports `Sync already in progress`.

The table title carries the sync state — `Syncing…`, `Synced just now`,
`Synced 2m ago`, or `Sync failed` until the next success — and `i` shows the
same in the database overlay. A timer pull that keeps failing the same way says
so only in the title; a pull `r` asked for always reports itself.

Pulls are incremental. Each one asks for the work items edited since the last
successful pull, using the watermark that pull left behind:

```sql
SELECT [System.Id] FROM WorkItems
WHERE [System.TeamProject] = @project AND [System.ChangedDate] >= '2026-08-28T20:15:03Z'
ORDER BY [System.Id]
```

The watermark is the greatest `System.ChangedDate` the last pull actually saw,
never a wall clock reading: a client whose clock runs fast would otherwise step
straight past edits it never read. It is stored in the database's `sync_meta`
table as `watermark_changed_at` and written down to the second, so the
comparison is inclusive and the work item it came from is read once more rather
than an edit made in the same second being missed.

Every tenth minute — and every `r`, every full pull, and the first pull of a
run — the pull also runs the plain id query:

```sql
SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project
AND [System.Id] > 0 ORDER BY [System.Id]
```

Azure DevOps refuses a WIQL result larger than 20,000 rows rather than
truncating it, so every id query is read in pages of that size with `$top`,
each page's query starting after the last id of the page before, until one
comes back short. A project of any size lists; a large one just takes more
round trips.

Deleting a work item is not an edit — it stops being listed — so this is what
catches one moved to the recycle bin, and the rows it no longer names are
removed along with their links, comments, and history. The list is the size of
the project, ~35k ids over two pages on a department board, and says only what
was deleted, which is rare; asking for it every ten minutes rather than every
minute is what keeps a timer tick to one query, and a recycle-binned work item
lingers for at most ten minutes — `r` clears it at once.

A configured [sync scope](#--query-how-much-of-the-project-to-sync) is ANDed
into both queries in parentheses, so the same reconciliation drops a work item
an edit has moved outside the scope:

```sql
SELECT [System.Id] FROM WorkItems
WHERE [System.TeamProject] = @project AND ([System.WorkItemType] <> 'Test Case')
AND [System.Id] > 0 ORDER BY [System.Id]
```

Whatever the changed-since query names is read in batches of 200 from
`/_apis/wit/workitems` with `$expand=relations` and written in one transaction,
each work item's own row and outgoing links replaced and everyone else's left
untouched. The watermark lands in the same transaction as the rows it stands
for, so the two are one commit and one fsync. When nothing changed and nothing
was deleted, nothing at all is written: an idle project costs one query a
minute and a second one every ten, the database's timestamp does not move, and
no other ticket-tui or agent reading the file reloads for nothing.

The connection runs the write-ahead log with `synchronous = NORMAL`, one fsync
per checkpoint rather than per commit: a commit lost to a power cut is one the
next pull reads again, because Azure DevOps holds the truth. The inserts a full
pull repeats tens of thousands of times are prepared once a connection and
reused. Together they take the write phase of a 34k-item full pull from 1.00 s
to 0.77 s on an M-series SSD (`bench_replace_all_writes_the_seeded_project`, an
ignored test in `src/db.rs`, is the stopwatch), and further on a slow disk,
where the fsyncs were the larger share.

A pull runs in full — every work item, replacing the stored rows wholesale —
when there is no watermark to start from: a fresh database, a database whose
schema this build rebuilt, or `ticket-tui sync --full`, which is the way to
rebuild one deliberately. A full pull leaves a watermark behind, so the pulls that
follow it are incremental again.

Azure DevOps throttles a client that asks too often, and a poller that ignores
it only makes the throttling worse. A pull refused with `429` or `503` is not a
failed sync: the wait its `Retry-After` header names — thirty seconds when it
names none — pushes the next pull out that far, the table title reads
`Sync paused 2m` instead of `Sync failed`, and nothing is announced. Every
throttle in a row after the first doubles the refresh interval as well, up to
ten minutes, and the first pull that gets through puts it back to the configured
one. `--refresh 0` stays off throughout: a throttle is a reason to pull later,
never a reason to start pulling. Successful responses are read the same way —
`X-RateLimit-Remaining` at zero holds the next pull until the
`X-RateLimit-Reset` the response names, while the work items it carried are
stored as usual.

Edits, comments, and details fetches are somebody waiting at the keyboard, so
they are not simply postponed: a throttled one waits out the delay on the sync
thread, capped at a minute, and goes out once more. A second refusal is reported
as the rejection it is — `Azure DevOps is throttling requests; try again in 45s`
— and the row it belongs to is put back.

A pull that `r` asked for reports itself in the status line:
`Synced 3 changes from <org>/<project>`, `Synced 52 work items from
<org>/<project>` after a full pull, or `Nothing changed`. A timer pull only
updates the table title, which still moves to `Synced just now` when the pull
found nothing.

Fields map onto the cache as follows:

| Cache | Azure DevOps |
|---|---|
| `organization` | the org slug, not the URL |
| `project`, `work_item_type`, `title`, `state`, `reason` | the matching `System.*` fields |
| `assigned_to` | `System.AssignedTo` display name, falling back to the unique name |
| `priority` | `Microsoft.VSTS.Common.Priority` |
| `tags` | `System.Tags`, split on `;` |
| `description` | `System.Description` rendered as plain text |
| `description_html` | `System.Description` exactly as Azure DevOps stores it |
| `acceptance_criteria`, `acceptance_criteria_html` | `Microsoft.VSTS.Common.AcceptanceCriteria`, both readings, as for the description |
| `created_at`, `changed_at` | `System.CreatedDate` and `System.ChangedDate` |
| `web_url` | `https://dev.azure.com/<org>/<project>/_workitems/edit/<id>` |

Descriptions are written in a browser rich-text editor, so both readings are
kept: `description` is what the details pane draws, and `description_html` is
the document an edit hands back. The rendering keeps the structure a reader
needs and drops the rest. `<ul>` items keep their bullet and `<ol>` items are
numbered, nested lists indent two spaces per level, headings and paragraphs are
separated by one blank line at most, `<a href>` renders as `text (url)`,
`<code>` outside a `<pre>` is wrapped in backticks, a `<pre>` keeps its
whitespace, a table renders one row per line with cells joined by ` | `, an
image becomes `[image: alt]`, and `<hr>` becomes `───`. Bold, italics, spans,
and every unrecognised tag are transparent: the text survives, the markup does
not. Numeric entities and the names the editor emits are decoded, and markup
that never closes is rendered as the text it looks like rather than dropped.

Hierarchy links become parent and child relations; related, predecessor,
successor, and duplicate links are stored as themselves. Other link types, such
as attachments, are ignored.

The first pull a work item type appears in also reads
`/_apis/wit/workitemtypes/<type>/states` and stores that type's states in
`work_item_type_states`, which is what the state picker offers. A type the
database already holds states for is not asked about again, so a run that opens
a filled database makes no states requests at all; a request that fails is
retried on the next pull and never sinks it.

The first pull also reads `/_apis/profile/profiles/me` for the signed-in display
name and stores it in the cache's `sync_meta` table. The profile host is
separate from the work-item host, so a failure there is skipped rather than
sinking the sync. Work items assigned to that name render bold in the accent
colour in the Assignee column and in the details pane. Set `TICKET_TUI_ME` to
override the stored name, for anyone whose profile name differs from the name
their work items are assigned to.

Comments and revision history come down per work item rather than with the
project, from two more endpoints:

```
GET <org>/<project>/_apis/wit/workItems/<id>/comments?api-version=7.1-preview.4
GET <org>/_apis/wit/workItems/<id>/updates?api-version=7.1
```

Comment bodies are rendered from HTML the same way descriptions are, and like a
description both readings are kept: the text the pane draws and the markup an
edit is opened on. Revisions
keep only the changes a person reads a history for — state, assignee, title,
iteration, area, priority, tags, and reason — so a revision that moved nothing
but the revision number, the changed date, the comment count, or the watermark
is dropped whole, and an identity is stored as the name it displays under.
Azure DevOps stamps the newest revision's `revisedDate` with `9999-01-01`
instead of a date, because nothing has revised it yet; that revision's own
`System.ChangedDate` stands in.

An incremental pull that found at most ten work items changed reads both for
every one of them, in the same transaction that stores the work item itself:
something that just moved is something somebody is about to look at. A pull
that found more does not, and neither does a full pull — two more requests per
work item is a price a handful of changes can pay and a busy hour on a
department board cannot — so whatever they left unread is read lazily instead.

Each row carries `details_rev`, the revision its stored comments and history
belong to. When the selection rests for 300 ms on a work item whose
`details_rev` is behind its `revision`, that one work item is read. Scrolling
reads nothing, because the trigger is the selection settling rather than the
selection changing; one request is out at a time; and a work item that could
not be read is reported once and never asked about again. The details pane
shows `Loading comments and history…` where the history is about to appear, and
when the answer arrives only that work item's comments and history change —
nothing else is reloaded and no other row moves. An accepted edit sets
`details_rev` back to zero, because the copy Azure DevOps sent back is a new
revision whose history has not been read.

Every successful pull also reads the project's reporting-revisions feed,
`GET <org>/<project>/_apis/wit/reporting/workitemrevisions`, for the signals
the web board and the query language's `age:`, `quiet:` and `is:` tokens
read. The first read starts half a year back (`startDateTime`); every later
one starts from the continuation token the last left in `sync_meta` as
`revisions_token`, so an idle project's read is one request that answers
nothing. A pull reads at most twenty pages of a thousand revisions, so a large
project's first read spreads over several pulls rather than holding one up.
A pull also reads the configured teams' capacity — for each team, its
iterations, then `iterations/{id}/capacities` and `iterations/{id}/teamdaysoff`
for the sprint before the current one, the current one and the one after —
on a full pull, and otherwise at most once an hour of a run, and stores it in
`sync_meta` as `team_capacity` only when it moved, so an idle pull still
writes nothing. A failed read leaves what is stored and says so. Each revision keeps what the signals follow — state, assignee, iteration,
comment count, who changed it and when — in `work_item_revisions`, which a
full pull leaves alone. Throttling holds the next pull off as usual; any other
failure of the feed is a warning, never a failed pull.

The history renders one line per change — `2h ago · Jacob Ragsdale · State: To
Do → Doing`, with the exact local time beside it — oldest revision first.

## Editing

Work items are written back to Azure DevOps as they change, one field at a
time, and every edit takes the same path. The row changes in the table straight
away, the sync worker sends a JSON Patch document to
`PATCH /_apis/wit/workitems/<id>`, and what happens next depends on the answer.

The document always leads with a revision test:

```json
[
  {"op": "test", "path": "/rev", "value": 12},
  {"op": "add", "path": "/fields/System.State", "value": "Doing"}
]
```

so Azure DevOps refuses the whole write if the work item changed after it was
loaded. On success the copy Azure DevOps stored — its new revision and changed
date included — replaces the row, is written to SQLite on its own without
touching any other record, and the status line reports
`Updated #613 · State → Doing`. The row then re-sorts and re-filters if the
change moved it, and the selection follows its work item rather than its row
number.

A refusal puts the row back exactly as it was and names the field, so a change
is never dropped quietly. A conflict reads `#613 changed in Azure DevOps since
it was loaded; State not saved — syncing the latest copy` and asks for a pull at
once, so the value somebody else wrote appears. Anything else Azure DevOps
refused is reported as it came.

A write Azure DevOps took whose copy SQLite then would not take — a comment,
create, move, delete or edit — is not a refusal: the screen keeps what Azure
DevOps kept, nothing is sent again, the notification says `saved in Azure
DevOps, but the local cache could not be updated`, and a pull is booked for the
next turn to bring the file into step.

Edits ride the same worker as pulls and are handled in the order they arrive, so
typing is never blocked and an edit queued before a pull is written before that
pull reads. If a pull finishes while an edit is still in flight, the edit stays
on screen over the rows the pull brought. There is no offline queue: without a
configured organization an edit is refused before anything changes, and an edit
that cannot be sent is reverted rather than saved for later.

Every editor acts on the row under the cursor, and the overlay title names it
— `State · #613` — so the scope is unmistakable before `Enter` is pressed. A
work item already carrying the value chosen is passed over rather than
rewritten.

`u` takes the last edit back. Every change is immediate, so a mis-click on the
state picker needs a way out that is just as quick: `u` reads the value the work
item carried before the edit and writes it back down the path above — an
ordinary JSON Patch with its own fresh revision test, so a work item somebody
else has moved since refuses the undo exactly as it would refuse any other edit,
and reports it the same way. When it lands the status line reads `Undid State on
#613 (Doing → To Do)`. A field that was empty before the edit goes back to
*empty* rather than to an empty value: an undone priority or assignee is the
same `remove` the `Clear` and `Unassigned` rows send.

The stack holds the last twenty edits and is kept in memory only, so it starts empty every
run and `u` with nothing on it says `Nothing to undo`. An undo is not itself
undoable — taking one back would make `u` a toggle between the last two values,
and the edit under it would never be reached — and a comment cannot be undone at
all, being a post rather than a field.

Every editor is reachable two ways. Clicking a field's value in the details
pane opens that field's editor where the value is, as a dropdown anchored under
it — one click, not two — and `Enter` does the same for the value under the
pointer while the details pane is focused, with the `[o Open]` chip still
opening the work item. The keyboard opens the same editors centred, and both paths run the
same command and write the same edit; only the placement differs. The
long-form fields — the description, the acceptance criteria, and a comment —
open no dropdown: a click opens the composer where they are read, described
under **Acceptance criteria** below.

`e` opens the Actions menu, which lists the fields that can be changed; `S`
(capital, because `s` is the sort menu) skips it and opens the state picker
directly. The picker lists the states the selected work item's type allows,
coloured by category and with the state it is in already under the cursor.
`Enter` writes the state chosen down the path above, `Esc` changes nothing, and
choosing the state it is already in closes without a write. A transition Azure
DevOps refuses puts the row back and says why.

The picker never waits for the network. It offers the states cached in
`work_item_type_states` when a pull has fetched them, and otherwise the distinct
states already in the database for that type, ordered by category — Proposed,
In Progress, Resolved, Completed, Removed — then by name, so it opens instantly
on a database that has never reached Azure DevOps.

The Actions menu's remaining rows are the edits that would otherwise mean opening a
browser. Title, Priority, Tags, Iteration, Area, Set parent, Remove parent,
Description, Acceptance criteria, and Add comment have no key of their own;
they are reached through `e`, or by name in the command palette as `Edit
title`, `Edit priority`, `Edit tags`, `Change iteration`, `Change area`, `Set
parent…`, `Remove parent`, `Edit description`, `Edit acceptance criteria`, and
`Add comment`. Assignee is reached the same way, and also directly with `a`.

**Title** opens a one-line field prefilled with the title, edited with the same
keys as the named-view editor — `←`/`→`, `Home`/`End`, `Ctrl-W`, `Ctrl-U`, and
paste. `Enter` writes `System.Title`, `Esc` changes nothing. Surrounding
whitespace is trimmed before the write; a title that is empty or only whitespace
is refused here rather than sent, and the prompt stays open on it; a title
saved back unchanged closes without a request.

**Priority** opens a five-row list — 1, 2, 3, 4, and `Clear` — in the colours
the Pri column uses, with the priority the work item already has under the
cursor. Choosing a number writes `Microsoft.VSTS.Common.Priority`; choosing
`Clear` sends a JSON Patch `remove` for the field, because a priority goes back
to unset by being taken off the work item rather than set to an empty value, and
the Pri cell empties. Choosing the priority it already has closes without a
write.

**Tags** opens a one-line field prefilled with the tags as `a; b; c`. On save
the text is split on `;`, each tag trimmed, empties dropped, and a repeat of a
tag already listed dropped whatever its case — the first spelling is the one
kept — then rejoined with `; ` for `System.Tags`. So `rust; Rust ;; tui` saves
as `rust; tui`. An empty result clears the tags, which `System.Tags` accepts as
an empty string rather than a `remove`. A list that normalises to what is
already there closes without a write.

**Assignee** has a key of its own, `a`, as well as its Actions menu row and
`Change assignee` in the palette, because assigning work is the edit worth
reaching for. It opens a filterable list: type to narrow it, `↑`/`↓` to move,
`Enter` to assign, `Esc` to change nothing. Whoever holds the work item is
marked and under the cursor, and choosing them closes without a write. The
list runs `Unassigned` first, then you — marked `(me)` — then everybody the
database has ever seen a work item assigned to, sorted, and finally the rest of
the project's teams. Nobody is offered twice, however their name is spelled.

The write goes out as the person's unique name — their sign-in address — when
one is known and as their display name when it is not; Azure DevOps resolves
either. The Assignee cell reads as the display name straight away whichever was
sent, and the copy that comes back from the write settles the spelling.
`Unassigned` sends a JSON Patch `remove` for `System.AssignedTo`, because a work
item goes back to nobody by having the field taken off it, and the cell empties.

The picker never waits for the network. The people it lists come out of the
database, which on a small project is already the whole team. The project's
teams — `GET /_apis/projects/<project>/teams`, then the members of each — are
read once a run, the first time the picker is opened, and merged into the open
list where it stands. They are cached in the `identities` table, so from the
next run the picker is complete the moment it opens. Teams that cannot be read
are passed over in silence: nothing is logged and nothing is said, because the
list the database gave is enough on its own.

**Iteration** and **Area** open the project's classification trees as indented
rows, two spaces a level, each row naming the leaf with the rest of the path
implied by the indent. The node the work item sits in is marked and under the
cursor; type to narrow the tree, `↑`/`↓` to move, `Enter` to move the
work item, `Esc` to change nothing. Choosing the node it is already in closes
without a write. An iteration row also carries the days it runs between — `Aug 25 – Sep 5` — and the one
containing today, by the local calendar, is marked `current`.

`Enter` writes the full backslash path — `development\Sprint 1`, not
`Sprint 1` — to `System.IterationPath` or `System.AreaPath`. The Area column
goes on showing only the leaf, the Sprint column the leaf behind its marker,
and the `iteration:` and `area:` search filters go on matching it.

These pickers never wait for the network either. Both trees come from one
request — `GET /<project>/_apis/wit/classificationnodes?$depth=10` — read once a
run, the first time either picker is opened, and merged into the open list where
it stands. The value a work item's field carries is not the `path` each node
reports (`\development\Iteration\Sprint 1`), so it is rebuilt from the names
on the way down: the project root, then the descendants, without the `Iteration`
or `Area` segment that only separates the two trees. The result is cached in the
`classification_nodes` table, and a cache under an hour old is used as it
stands, so a picker opened soon after a previous run touches the network for
nothing at all. Before anything is cached, and whenever the trees cannot be
read, both pickers list the distinct iteration and area paths the work items in
the database already carry, which is every sprint actually in use.

**Description** opens the composer, from its Actions menu row, `Edit
description` in the palette, or a click on the description itself, and saves
`System.Description` the way the acceptance criteria are saved below. `Edit
description in $EDITOR`, in the palette only, is the other way: it hands the
description to your own editor and takes the terminal back when you are done.
The editor is `$VISUAL`, then `$EDITOR`,
then `vi`; the variable is split on whitespace, so `EDITOR="code --wait"` runs
`code --wait <file>`. The TUI leaves the alternate screen, gives mouse capture
and bracketed paste back, and writes the description to `ticket-613.md` in a
fresh temporary directory that is deleted afterwards. On the way back it takes
raw mode, the alternate screen, and both input modes again and repaints from
scratch — the editor drew over the screen, so nothing on it is trusted — and it
does that whether the editor saved, exited non-zero, or was never there to run.
An editor that failed is reported as `#613 description not saved: vi exited
with exit status: 1`, and nothing is written.

The file is Markdown, not HTML: paragraphs separated by a blank line, `- `
bullets and `1.` numbers indented two spaces a level, `[text](url)` links,
backtick `code`, triple-backtick fenced blocks for `<pre>`, `#` headings,
`**bold**`, and `---` rules. Saving converts it back the way it came, so a description that
goes out and comes back untouched reads exactly as it did. A file that comes
back byte for byte as it was written is not an edit at all: nothing is sent and
the status line says `#613 description unchanged`. An emptied file clears the
description.

Some formatting has no Markdown here — tables, images, colours and inline
styles, spans carrying attributes of their own. A description holding any of it
opens with

```
<!-- rich formatting in this description will be replaced on save -->
```

as its first line, so you can quit without saving rather than flatten it. The
notice is taken off again before anything is compared or converted, so leaving
it in place changes nothing. Everything else goes down the usual path:
`System.Description` is written with a revision test like any other field, and
the details pane shows the new description before the network answers.

**Set parent** files the work item under another one, and is how a ticket filed
under the wrong Epic is moved without opening a browser. It opens a picker over
every work item the database holds, each row reading `#613 Issue Fix ticket
search`; typing filters on the id and the title at once, so `613` and
`dispatcher` both find the same row, and the parent it hangs under now opens
under the cursor and is a no-op if chosen again.

The work item itself and everything below it are left out of the list. A work
item cannot be its own ancestor, so offering a descendant could only ever earn a
refusal; leaving them out makes a cycle something the picker cannot ask for
rather than something Azure DevOps has to catch. Azure DevOps still catches the
one case the picker cannot see — a family that moved in the browser since the
last pull — and that refusal is reported in its own words with the move put
back.

**Remove parent** takes the work item out of its family and leaves it hanging
under nothing. It is the one Actions menu row that is not always there: it appears
directly under `Set parent…` when the work item has a parent, and is absent when
it has none, so the menu never offers a removal there is nothing to remove.

A parent is not a field, so neither is written like one. It is an entry in the
work item's `relations` array, and Azure DevOps removes a relation by the
position it holds in that array — which only a copy read now knows. So the
worker reads the work item with `GET /_apis/wit/workitems/<id>?$expand=relations`
and builds one patch document against exactly what came back:

```json
[
  {"op": "test",   "path": "/rev", "value": 9},
  {"op": "remove", "path": "/relations/1"},
  {"op": "add",    "path": "/relations/-",
   "value": {"rel": "System.LinkTypes.Hierarchy-Reverse",
             "url": "https://dev.azure.com/<org>/_apis/wit/workItems/22"}}
]
```

The revision test leads, so a work item somebody else changed between the read
and the write is refused rather than patched against indices that have moved.
The removal names the index the parent link sits at in the copy just read. The
append comes last, because appending cannot shift an index the removal above it
still needs. Setting a first parent sends only the test and the append; removing
one sends only the test and the removal. All of it is one `PATCH`, so there is
no moment in which the work item has been detached but not re-filed.

The move is optimistic in both directions. A hierarchy link is held twice — the
child names its parent, the parent names its child — so both halves are
rewritten the moment the choice is made: the family tree redraws under the new
parent, the epic the work item left stops listing it, and the child progress of
both parents is recounted before anything reaches the network. The status line
reads `Moving #613 under #22…` while it is out and `Moved #613 under #22` when
it lands, at which point the graph settles on the links Azure DevOps sent back
rather than on the guess. A refusal puts both halves and both ratios back and
says why: `#613 not moved: TF201036: adding this link would create a circular
relationship`. One move per work item is in flight at a time.

SQLite is written the same way. `work_item_relations` holds both halves, and
Azure DevOps answers a move with the moved work item alone, so the child link
the old parent still held is cleared in the same transaction that writes the new
parent link — no reader ever sees the work item in two families or in none.

**Acceptance criteria** and **Add comment** open the composer: the details
pane's own editor, which stands where the section is read rather than in an
overlay. Clicking the acceptance criteria — or the `No acceptance criteria`
line when there are none — opens it on them, prefilled as Markdown the way the
`$EDITOR` file is, notice line and all; clicking `Add a comment…` under
the Comments heading opens it empty, because there is nothing to edit, only
something to say. `Enter` with the details pane focused does the same for the
section under the pointer, and the Actions menu rows and the palette's `Edit
acceptance criteria` and `Add comment` open it from the keyboard, scrolling
the pane to it.

In the composer `Enter` is a newline, `↑`/`↓` move by wrapped row, a click on
one of its rows puts the caret there, a paste keeps its line breaks, and the
one-line keys — `←`/`→`, `Home`/`End`, `Ctrl-W`, `Ctrl-U` — work as they do
in every prompt. `Ctrl-S` saves: the acceptance criteria go down the path
above as `Microsoft.VSTS.Common.AcceptanceCriteria`, converted from Markdown
like a description and shown before the network answers, and criteria saved
back as they were close without a write. `Esc` closes the composer and keeps
the draft — per work item and section, in memory for the session — so the
same section opened again starts where it stopped; a click anywhere else in
the app does the same before it does its own work, and `Tab` does it on the
way to the table. A draft that says nothing new is not kept. A comment that is
empty or only whitespace is refused with the composer left open on it.

A comment of your own opens the composer too — its body is the click target,
the author line above it is not — and `Ctrl-S` rewrites it with
`PATCH /<project>/_apis/wit/workItems/<id>/comments/<commentId>`, the same
Markdown-made-HTML body as a post and again no revision test. Only a comment's
author may rewrite it, so only comments under your own name are offered; with
no name known every comment is, and Azure DevOps refuses the rest. The rewrite
is not optimistic either: `Updating comment on #613…` while it is out, `Updated
comment on #613` when the stored copy replaces the one on screen.

A comment is not a field, so it is not a JSON Patch and carries no revision
test. What was typed is Markdown, converted the way a description is —
paragraphs, `- ` bullets, `1.` numbers, fenced code, links, `**bold**`, with
`&`, `<`, and `>` escaped — and sent as
`POST /<project>/_apis/wit/workItems/<id>/comments` with a body of
`{"text": "<p>merged into main</p>"}`. The `comment` subcommand is unchanged.

It is also the one write that is not optimistic. A comment has no id, date, or
author until Azure DevOps gives it one, and a line that turned out never to have
been posted is worse than a moment's wait, so nothing appears until the server
answers. The status line reads `Posting comment on #613…` while it is out and
`Commented on #613` when it lands, at which point the comment is written to
`work_item_comments` on its own and appears at the head of the details pane's
Comments section, newest first. A refusal writes nothing at all and says so:
`#613 comment not posted: HTTP 403: the work item is read only`. One comment
per work item is in flight at a time; a second says `an earlier comment is
still in flight`.

The comment survives the next refresh either way. Posting one moves the work
item's `System.CommentCount`, and with it its revision and `System.ChangedDate`,
so the next incremental pull sees the work item as changed, refetches it, and
replaces its comments with the server's list — which includes the new one. If a
process template ever does not move the changed date, the pull does not name
that work item at all, so nothing replaces its comments and the row inserted
locally stays exactly where it was. The insert deliberately leaves `details_rev`
alone, so the next lazy details fetch still reads the discussion and settles it
against the server.

## Creating work items

New work starts in the terminal too. `n` opens the new work item form — the
first multi-field overlay in the app — over whatever is on screen:

```
┌ New work item ────────────────────────────────────────────── [×] ┐
│ › Type *      Issue                                            ▾ │
│   Title *     Back off on throttling                             │
│   Parent      none — a work item id                              │
│   Iteration   development\Sprint 1                             ▾ │
│   Area        development\Platform                             ▾ │
│   Assignee    Jacob Ragsdale                                   ▾ │
│   Priority    2                                                  │
│   Tags        sync; infra                                        │
│                                                                  │
│ [Create]  [Keep draft]                                           │
└──────────────────────────────────────────────────────────────────┘
```

`↑`/`↓` and `Tab`/`Shift-Tab` move between fields, wrapping at both ends. Four
of them are chosen from a list rather than typed — the `▾` says which — and
`Enter` on one opens the same picker the Actions menu opens over a work item: the
work item types the project's process offers, the iteration and area trees, and
the assignee list, each writing its choice back into the field and returning to
the form. `Enter` on a typed field moves on to the next one; submitting is
deliberately not bound to it, so a stray `Enter` halfway down the form never
files a half-typed work item. `Ctrl-S` or `[Create]` files it, `Esc` or
`[Keep draft]` closes it — the button says what it does rather than cancel,
because what was typed is kept for the next `n`, and the footer says `Esc keep
draft` for the same reason. `[Create]` is always lit: pressed with a required
field still empty, it says which (`Title is required`) and puts the cursor on
it, and nothing is refused before anybody has tried. Clicking a typed field
focuses it and puts the caret where the click landed; clicking a `▾` row drops
that picker down, because a chevron that answers only the keyboard is a chevron
that lies. The two buttons are clickable. A value longer than its row scrolls
under the caret by whole characters while the label stays put, as every
one-row field does — the search row, the quick capture row, a picker's filter,
the title prompt and the view name — and the caret is placed by terminal
column, so a CJK title or a combining mark leaves it on the character it
belongs to.

The defaults are the ones that are usually right. **Type** starts at `Issue`,
the Basic process's everyday unit of work, and the picker lists the project's
own types read from `GET /<project>/_apis/wit/workitemtypes` once a session and
cached in `work_item_types` for the next run — less the ones the process has
disabled and the ones it keeps in its hidden category, which are the code review
and feedback requests nobody files by hand. Before that fetch lands the picker
offers every type the database already holds a work item of, so the form never
waits for the network. **Iteration** and **Area** start where the selected work
item sits, the iteration falling back to the sprint the project is in, because
new work almost always joins the work beside it. **Parent** is a work item id,
left empty for work that hangs under nothing.

**Type** and **Title** are required; the rest are optional and are left off the
document when empty. A refusal that can be made before the network is made
before the network, with the cursor moved to the field at fault: `Title is
required`, or `Priority must be a whole number, not "high"`. Tags are typed the
way the Tags prompt takes them — semicolon separated — and normalised the same
way.

Submitting sends the fields as a JSON Patch document to
`POST /<project>/_apis/wit/workitems/$<type>?$expand=relations`. A parent
travels as a link rather than as a field:

```json
[
  {"op": "add", "path": "/fields/System.Title", "value": "Back off on throttling"},
  {"op": "add", "path": "/fields/Microsoft.VSTS.Common.Priority", "value": 2},
  {"op": "add", "path": "/relations/-", "value": {
    "rel": "System.LinkTypes.Hierarchy-Reverse",
    "url": "https://dev.azure.com/<org>/_apis/wit/workItems/613"
  }}
]
```

Like a comment, this is not an optimistic write. A work item has no id,
revision, or URL until Azure DevOps gives it one, so nothing appears in the
table until the server answers: the status line reads `Creating Issue…` while it
is out. When it lands the copy Azure DevOps stored joins the rows with the links
it came back carrying — so the family tree shows it under its parent, and the
parent's child progress counts it, at once — and the selection moves onto it.
The status line reads `Created Issue #613`. The sync worker writes it to SQLite
itself on the way through, so nothing is reloaded behind it.

A row nobody could see is worth no filter, so a new work item the query on
screen would hide clears that query and says so:
`Created Issue #613 · search cleared so it is visible`. A search term counts as
hiding it whatever it says, because the matching runs on the search thread and
answers a frame or two later.

A refusal writes nothing at all and reopens the form with everything still in
it, so the reason can be answered where it was caused:
`Work item not created: TF401320: rule error`. One create is in flight at a
time; `n` or `N` while one is out says `A work item is already being created`.

`Esc` keeps the draft. The form closes, the table comes back, and the next `n`
brings the form back exactly as it was — every field and the cursor with them —
so closing it to go and read something is not the same as retyping it. The draft
lives in memory for the session only: the session file records how the table is
arranged, not a half-typed work item, so it is gone at quit.

Breaking an Epic into Issues or an Issue into Tasks is the commonest thing
anybody files, and none of it is worth retyping, so `N` — or the Actions menu's
**New child** row, or `New child` in the palette — opens the same form already
knowing what it is filing:

```
┌ New child of #595 ────────────────────────────────────────── [×] ┐
│ › Type *      Issue                                            ▾ │
│   Title *     Cache the work item types                          │
│   Parent      #595 Tech debt and architecture foundation         │
│   Iteration   development\Sprint 1                             ▾ │
│   Area        development\Platform                             ▾ │
│   Assignee    nobody                                           ▾ │
│   Priority    unset — 1 to 4                                     │
│   Tags        semicolon separated                                │
│ [Create]  [Keep draft]                                           │
└──────────────────────────────────────────────────────────────────┘
```

**Type** is the type the parent's own type breaks down into: an Epic into
Issues, an Issue into Tasks. Which process the project works to answers that,
and the app works it out from the types the project offers rather than from the
order they arrived in — `GET /<project>/_apis/wit/workitemtypes` answers in an
order of its own, and an org whose list reads `Issue, Epic, Task` had an Epic
filed under an Issue for it. The four stock breakdowns are held in the app —
Basic `Epic → Issue → Task`, Agile `Epic → Feature → User Story → Task`, Scrum
`Epic → Feature → Product Backlog Item → Task`, CMMI `Epic → Feature →
Requirement → Task` — and the project gets the one naming most of the types it
offers. An Agile project has an Issue as well, but four of its own chain's names
beat three of Basic's; a tie, and a project whose types have not been read yet,
goes to Basic. A type with nothing under it keeps its own, and so does one whose
child the project does not offer, because a child of the same type is always
defensible and an empty Type field never is. **Parent** is fixed: it reads as
the work item rather than as its id, takes nothing typed at it, and opens no
picker. **Iteration** and **Area** are the parent's, because a child is planned
beside its parent unless somebody moves it — both are still pickers, so moving
it is one `Enter` away.

Everything else about the form is the same: the same required fields, the same
refusals, the same `Ctrl-S`. The draft `Esc` keeps is kept per parent, so a
child half typed under one work item is never offered under another, and neither
`n` nor `N` ever opens what the other was left holding. When the create lands
the child appears under its parent in the family tree at once, because the copy
Azure DevOps stored comes back carrying the link.

### `+`: quick capture

The form is right for planned work and five fields too many for a thought that
arrives mid-task — *the retry loop in sync.rs swallows the 412*, while reading a
pipeline run. `+` takes that thought without asking anything else. It is global,
and it is global for that reason: the thoughts arrive on the pipeline run and
the pull request, not on the work items table.

The row opens where the tab already keeps its search row, whichever tab is
showing:

```
+ the retry loop in sync.rs swallows the 412
```

Until a title is typed the row says what `Enter` will make of it, built from
the same facts the fields are filled from — `New Issue · on you · this sprint ·
#inbox — type a title`, leaving out `on you` when nobody is signed in and `this
sprint` when no sprint is known — or, offline, why nothing can be created.

`Enter` files it, `Esc` leaves nothing behind, and an empty title is refused in
place — `A work item needs a title` — with the row still open and the thought
still in it.

Every other field is defaulted rather than asked, which is the whole point:
**Type** is the one `n` starts at, `Issue` under Basic; **Assignee** is you;
**Iteration** is the sprint the project is in, or the project root when no
iteration is scheduled around today; the priority is left off the document for
the process to default; and **Tags** is `inbox`. That tag is the triage hook and
it is not configurable: a `tags:inbox` view finds everything captured and not yet
filed, and `e` files it properly. Configuring the tag or the type would put back
the decisions the row exists to avoid.

Submitting is the form's own submit, over a form filled in and never shown, so a
capture is an ordinary create: the same document, the same write-through, the
same `A work item is already being created` while one is out, the same
`Created Issue #613` when it lands, and the same reopened form carrying
everything if Azure DevOps refuses it.

What it does not do is go anywhere. The cursor stays on the row or the run it
was on, the query on screen is left alone, and `[` has nothing new to
come back from — jumping to the work item just captured would defeat the point
of capturing it. Nor is there a draft: a one-line title that was abandoned was
not worth keeping, so the next `+` opens on an empty row.

## Deleting work items

Occasionally a ticket is filed by mistake. The Actions menu's **Delete work item…**
row — or `Delete work item…` in the palette — takes it back out again. There is
no key bound to it: every other editor is a keypress away because the worst it
can do is a value somebody types over, and this one takes the work item off the
board.

Nothing goes anywhere until a confirmation says what is about to happen:

```
┌ Delete ────────────────────────────────────────────────────── [×] ┐
│ Delete #595 Tech debt and architecture foundation?                │
│                                                                   │
│ Its 8 children are not deleted — left with no parent.             │
│ It goes to the Azure DevOps recycle bin and can be restored from  │
│ there.                                                            │
│                                                                   │
│ [Delete]  [Cancel]                                                │
└───────────────────────────────────────────────────────────────────┘
```

The child count is the point of the whole overlay. A delete takes the one work
item and nothing under it, so an Epic over eight issues leaves eight issues
hanging under nothing — which is the moment somebody wants telling, before the
delete rather than after it. A work item nobody broke down says nothing about
children at all.

`d` confirms and `Esc` cancels; `Enter` is deliberately not it, so a stray
`Enter` never deletes anything. Both buttons are clickable, and cancelling
closes silently: nothing was written, so there is nothing to report.

Confirming sends `DELETE /_apis/wit/workitems/<id>` with no `destroy`
parameter, which is the **soft** delete: Azure DevOps takes the work item out of
every query and every board and keeps it in the project's recycle bin, where
somebody who deleted the wrong thing restores it. The overlay says so, because a
confirmation more frightening than the action warrants is its own kind of wrong.

Like a comment and a create, this is not an optimistic write. The row stays on
the table while the delete is out — a row dropped for a delete that was refused
is a lie the next pull undoes — and leaves when Azure DevOps answers. When it
does, the row, its links in both directions, its discussion, and its history all
go from memory and from SQLite, its parent's child-progress ratio drops by one,
and the status line reads
`Deleted #613 · restore it from the Azure DevOps recycle bin`. The cursor takes
the row that moved up into its place, so deleting a run of rows reads as working
down the list, and the details pane reads that work item from the top rather
than pointing at one that is gone. A refusal changes nothing at all and says
`#613 not deleted: TF401232: read only`.

A delete is not undoable. It never reaches the `u` stack, and an edit already on
the stack for the work item is dropped with it, because there is no longer a row
to put anything back on. The way back is the recycle bin, in the browser.

## Sprint summary

**Sprint summary** in the command palette — no default key — opens a read-only
board for one iteration, worked out from the work items already in memory, so it
opens instantly and reads the same offline as it does after a pull:

```
┌ Sprint summary · Sprint 1 ──────────────[×]┐
│  Assignee      To Do  Doing   Done  Total  │
│› Avery Chen        3      2      4      9  │
│  Blake Ford        2      1      6      9  │
│  Unassigned        4      0      1      5  │
│  Total             9      3     11     23  │
│                                            │
│  By type                                   │
│  Task                                  14  │
│  Bug                                    6  │
│  User Story                             3  │
│                                            │
│  23 items · 11 done (48%) · 4 stale        │
└────────────────────────────────────────────┘
```

The grid has one row per person, a row for the work nobody owns, and a Total
row. Its columns are the three stations a board has, and work is put under them
by Azure DevOps state *category* rather than by state name, so `To Do`/`Doing`/
`Done`, `New`/`Active`/`Closed`, and every other process template's spelling
land in the same three columns. Resolved counts as in flight: somebody is still
waiting on work that is only ready for test.

**The counts are taken over every work item on file, not over the rows the
table is showing.** The table hides finished work by default, and a sprint
summary that inherited that would report a Done column that never filled up.
The `4 stale` figure is the same rule the details pane's Changed line flags — see
[Stale-item highlighting](#stale-item-highlighting) — rather than a second
definition of old.

`↑`/`↓` (or `j`/`k`) move between the grid rows, stepping over the headings and
the tallies. `Enter` filters the table to that row and closes the overlay:
`assignee:"Avery Chen" iteration:"Sprint 1"` for a person, and the iteration
alone for the Total row. The table's own finished rule still applies to what
comes back, so the `Finished hidden ×` chip may say the summary counted more
than the table is listing; its `×` puts them back.

`←`/`→` (or `h`/`l`) step to the previous or next iteration once the
classification trees have been fetched, stopping at either end rather than
wrapping, and skipping the project root — somewhere to file work, not a sprint.

Which iteration the overlay opens on is the sprint the project is in: the
deepest iteration whose start and finish dates contain today. A project whose
sprints carry no dates has no current iteration at all, so the overlay falls
back to the one the selected work item is planned into. With neither — nothing
scheduled and no row selected — it says so rather than painting an empty grid.

## Tabs

A one-row bar across the top names the four screens:

    1 Work items   2 Repos   3 Pull requests   4 Pipelines

`1`–`4` switch between them from anywhere a digit is not being typed — an
overlay comes down on the way out — and clicking a tab does the same. The names
shorten, and then go altogether leaving the digits, as the terminal narrows, so
every tab stays on the bar and stays clickable at any width. Each
screen keeps its own query, cursor and scroll while another is showing, and a
tab wears a badge after its name when it has something waiting.
[`ticket-tui status`](#status-the-tab-badges-outside-the-app) prints them as
one line, for a pane that is not this one.

All four read the database the sync worker fills, and all four are drawn by one
pane system: the same two panes, the same three
arrangements as the terminal narrows, and the same draggable seam between them,
described under [Controls](#controls). The split, which
pane is showing below 70 columns, and the focus are the shell's rather than any
screen's, so switching tabs keeps the layout you were working in.

`g` goes to whatever the row under the cursor points at, one neighbour per
tab: a work item's pull request — the newest still open, else the newest of
any status, else the build it went out in — a pull request's work items or the
run gating it, a run's pull request, and a repository's newest open pull
request, else the pipeline that builds it: the one that ran most recently, else
the first by name. A row with nowhere to go says what it looked for
rather than switching to an empty tab, and the footer only offers `g` when
there is somewhere to go. Each details pane carries the same jump as a
`[Go to …]` chip in its header (`[g Go to …]` on the Work items pane), so the
mouse follows what the key would.

`[` and `]` walk back and forward through everywhere the run has been,
switching tabs as they go: a work item, then its repository, then back. A place
goes on that list when it is *left*, the way a browser's history works rather
than the way a cursor moves — a tab switch, a drill into a level or back out of
one, a follow, and the way out on `q`. Ten rows walked and left record the row
you stopped on, not the nine you passed, so `j` and `k` put nothing on it. Every
tab keeps its place there by level: a repository, a pull request, a pipeline or
one of its runs. Fifty deep, and a target that has since gone falls out rather
than landing nowhere. A
reference in a details pane — the family tree's rows today — is underlined and
follows on `Enter` or a click; one this database does not hold says so rather
than opening an empty screen. The walk is remembered in the session file, and a
file written before the tabs becomes the first cross-tab history.

## Repos

Tab `2` lists the project's repositories: `Name · Default branch · PRs ·
Pipelines · Local`. The counts are the active pull requests and the pipelines
that build each one; the Pipelines count carries the glyph of how those
pipelines last went — `✓ 2`, `✗ 2`, `◐ 2`, and `○ 2` while none of them has
run — the worst of their last runs, in the colour the Pipelines tab paints that
state, because a red pipeline is the thing to know. A repository the project
has disabled stays on the table, faded, so a link naming it still resolves. The Local column says what is on
this machine — `main ✓` clean, `feat/x *` dirty, `main ↑2 ↓1` ahead and behind,
`—` not cloned.

The details pane carries the name and project, the default branch and size, the
local copy — its path, its status, and when the workspace was last read — and
what is open against the repository — its active
pull requests — and, under their own heading, the pipelines that build it, each
with the glyph and number of the run it last had. Each is a jump: `Tab` moves the
focus to the pane, `j`/`k` walk the references, `Enter` follows the one they are
on, and a click does both at once. `[` comes back, here as everywhere. `[Clone]`, or
`[Fetch]` and `[Pull]` where there is a clone, run what they say on a click.
`o` opens the repository's page, and so does clicking its name.

Nothing on the pane prints a URL: they are long, they wrap, and they are wanted
on the clipboard rather than read. The URLs section is a row of chips instead —
` Copy web `, ` Copy HTTPS `, ` Copy SSH ` — and the path of the clone copies
itself on a click, over just the text it covers. `y` still copies the ssh URL,
and the status line names what went to the clipboard: a url, or a path.

Its grammar: `name:`, `branch:`, `local:` (`cloned`, `dirty`, `ahead`,
`behind`, `missing`) and `disabled:`.

### The workspace

Clones are looked for, and made, in one directory: `--workspace PATH`, else
`TICKET_TUI_WORKSPACE`, else `~/dev`. This is Linux and WSL only; Windows is
not supported. The `i` overlay says which. While
the tab is showing, that directory is read on arrival and every 60 seconds
after: its immediate subdirectories that are git repositories are matched to the
project by their `origin` remote — both
`https://…@dev.azure.com/org/project/_git/name` and
`git@ssh.dev.azure.com:v3/org/project/name` read as the same repository — and
each match is measured with `git status`. A clone claimed by its remote is a
**verified** clone. A directory no remote claimed is then offered to the
repository of the same name, because a project whose repositories are mirrored
somewhere else is still the code you have here; such a clone's details say
`origin … — matched by name, not verified`, since a fetch in it goes wherever
that points. A workspace that is not there is not an error: nothing is cloned,
and the details pane says where it looked. The read never fetches, so what the
column calls behind is what your last fetch knew.

Which repositories have a verified clone is what the [Pull requests](#pull-requests)
and [Pipelines](#pipelines) tabs are narrowed to: a pull request or a pipeline
of a repository you have not cloned — or have only a mirror of — stays in the
database and off its tab, and the tab badges count only what is on the tab. So
the workspace is read before the first frame, on the main thread, by the cheap
half of the scan: one `git remote get-url origin` a directory and no `git
status`. The thread's fuller read follows whenever the workspace has moved — a
git command finished, `r` was pressed — whatever tab is showing, and on the
Repos tab's own cadence besides.

It runs on a thread of its own, so a clone that takes a minute holds up neither
the pull nor an edit. One read of the workspace is out at a time: a reason to
look again while one is running — the tab opened again, the minute come round,
a git command finished, `r` pressed — books a single follow-up that goes when
the read answers, so a slow workspace is never read by a queue of scans. A
thread that stops takes its spinners with it and says so.

| Key | Action |
|---|---|
| `C` | Clone the selected repository into the workspace |
| `G` | `git fetch --prune` in the clone |
| `P` | `git pull --ff-only` in the clone |

While one runs, the row reads `⠮ cloning…`, `fetching…` or `pulling…` where its
status goes, with the same spinner every other wait uses; the status is re-read
when it finishes, and a notification says what happened — `Cloned ticket-tui`,
or git's own last line when it failed.

`C` clones over https, signing the request with the same login the sync uses
(`az login` or `AZURE_DEVOPS_EXT_PAT`), so it works before any SSH key is
registered with Azure DevOps; `TICKET_TUI_CLONE_PROTOCOL=ssh` asks for the ssh
URL instead. Fetches and pulls of a clone whose `origin` is an Azure DevOps
https remote are signed the same way. Neither git nor ssh is allowed to ask a
question — the terminal is the TUI's — so a missing login or key fails at once
with the reason, and a transfer that stalls for thirty seconds ends itself.
Each is refused, with a word about why, when it
cannot be what you meant: cloning what is already here, fetching or pulling what
is not, pulling a tree with uncommitted changes, or asking for a second command
while one is still running. A pull that cannot fast-forward is refused by git
itself and the refusal is shown — this is not a git client, and a divergence
wants one.

## Pull requests

Tab `3` is the review queue: `ID · Title · Repo · Source → Target · Author ·
Votes · Build · Age`. A draft says `[draft]` after its title, the Votes column
is a run of reviewer glyphs — `✓✓·` is two approved and one not voted, `✗` is
red — and the Build column carries the branch policy's build, or `⚠ conflicts`
in red when the merge is blocked, which is the thing to know first. Closed pull
requests are left off the table behind the same chip finished work items use.
Only the pull requests of repositories with a verified clone in
[the workspace](#the-workspace) are on the table at all: the rest stay in the
database, the badge and the chip do not count them, and a link that leads to
one says which repository has no clone here rather than pretending the pull
request is not on file. Cloning the repository — `C` on the Repos tab, or a
`git clone` in a shell and `r` — brings them on.

The details pane holds the title and status, the author and both branches, the
description as text, the Reviewers with each vote and whether it is required, a
Related section, the Discussion, the Completion settings and the buttons
`[Vote] [Complete] [Abandon]`. Related follows the
repository, one line per work item the pull request closes — named as the work
items tab has them when the database holds the row — and the run that gates it,
each a click away and `[` back again.

`C` opens a small form — merge strategy (squash by default, merge commit, or
rebase), delete the source branch, complete the linked work items — and `Enter`
merges it. It is refused before the request goes out, naming what is wrong and
suggesting `o`, when the merge has conflicts or the build policy is failing.
`X` asks `Abandon !123?` and a second `X` abandons it; reactivating one is a
job for the browser. `t` toggles auto-complete, taking the same form the first
time it is turned on, titled `Auto-complete !123` rather than `Complete !123`,
and sending what it picks, since that is what auto-complete will do when it
fires.
`n` opens a one-line prompt and posts it as a thread of its own; the Discussion
section lists the first comment of each thread — author, age, status and the
text — and replies and line comments are `o`. All four are non-optimistic: the
row changes when Azure DevOps answers.

`L` fills the Related section, which until now only ever read: it opens a
work-item picker — a filter field over everything the database holds, matching
on ids as well as titles, with the ones the pull request already carries left
out — and `Enter` links the one it is on. Azure DevOps keeps that pairing on
the work item rather than on the pull request, as an artifact link to the
`vstfs:///Git/PullRequestId/…` URL naming it, so the write is one patch on the
work item, led by a revision test the way a reparent is. Related gains the line
when Azure DevOps answers, and the work item's own Related section follows at
the next pull, which is what reads those links back. Taking a link off is a job
for the browser.

`v` opens the vote picker — Approve, Approve with suggestions, Wait for author,
Reject and Reset vote — where `a`, `A`, `w`, `x` and `r` cast one at once and
`Enter` casts the highlighted row; `Esc` leaves without voting, and `u` puts
the last vote back. A vote is published the moment it is sent, and those
letters mean other things on other tabs, so none of them votes from the table
by itself: one stray key on the wrong tab must not publish a vote. The palette
still runs the four votes by name. The glyph changes at once and a refusal
reverts it and says why. Voting on a pull request you were not asked to review
adds you, which is what Azure DevOps does. Your own id — which a vote is
written under, and which the work-item endpoints never report — is read once
from `_apis/connectionData` and kept with the sync settings.

Its grammar: `repo:`, `author:` and `reviewer:` (both take `@me`), `vote:`
(`approved`, `suggestions`, `waiting`, `rejected`, `none`), `status:`,
`target:`, `source:`, `draft:` and `build:`. The questions worth asking are
queries — to review is `reviewer:@me vote:none status:active` — and the tab
badge is that count.

## Pipelines

Tab `4` lists the project's build definitions: `Pipeline · Folder · Last run ·
Branch · Age`, with the Last run cell carrying the run's glyph and build
number — `◐ 20260829.4 · 3m 12s` for one that is going, its elapsed time
recomputed every frame, `✓ 20260829.3` for one that finished. `Enter` opens a
pipeline's runs — `Run · Result · Branch · Reason · By · Duration · Age`, newest
first — and `Backspace` or `h` goes back up. The details pane heads the run
under the cursor with its build number and result, the pipeline, the branch,
the short commit, who set it going and why, when it was queued, started and
finished, and how long it took. `o` opens the run, or the pipeline, in the
browser; column headers sort; the tab wears a `◐2` badge while anything runs.
As on the Pull requests tab, only the pipelines of repositories with a verified
clone in [the workspace](#the-workspace) are listed — one that names no
repository the project holds is not — and the `◐` badge counts only their runs;
the approvals overlay is not narrowed, since an approval waits on you wherever
its repository is.

`t` on a pipeline opens a branch picker — a filter field over the repository's
branches, opening at once on the default branch and filling in when Azure
DevOps answers, cached for ten minutes — and `Enter` starts it there. The run
that comes back is inserted at the top of that pipeline's runs, selected,
focused and watched, so its timeline and log start straight away. `x` on a run
that is going asks `Cancel 20260829.4?` and a second `x` stops it; `R` on one
that has stopped retries the jobs that failed, in place. A refusal is a toast
and nothing changes.

A run's details carry a Related section: the repository it built, the pull
request it was raised for when there is one, and the work items it says it
carried. Each is underlined and follows on a click — to the Repos tab, the Pull
requests tab, or the work items table filtered to `id:613 id:614` — and `[`
comes back the way it does anywhere else.

`A` opens the approvals the project is waiting on — pipeline, run, stage, what
the approver is asked to check, and how long it has waited. `a` approves and
`x` rejects, each through a prompt for a word about why, which may be left
empty. The watcher reads them once a minute and again the moment the overlay
opens, and the tab badge adds `◇1` beside the `◐2` of anything running.

`W` on a run — or on a pipeline, meaning the run it is having now — follows it:
the row wears a `◉` in its gutter, the watcher keeps polling it whatever tab is
showing, and when it stops the footer says so for eight seconds, `✓ Build
20260829.4 succeeded · 4m 12s — Nightly · main` or `✗ Build 20260829.4 failed —
Nightly · main`, with a desktop
notification saying the same when [`[notify]`](#notify-a-desktop-notification-when-a-watched-thing-changes)
names a command. Clicking the marker does the same. A run that has already finished is refused rather than
announced. Watches live for the session only.

Each level has its own search box and its own grammar. Pipelines filter on
`name:`, `folder:`, `repo:` and `result:` — the result of the run they last
had, so `result:failed` is every pipeline that is currently red. Runs filter on
`pipeline:`, `branch:`, `result:`, `status:`, `reason:` and `by:`, where
`by:@me` is whoever the last sync signed in as. Going down into a pipeline's
runs and back up again puts each list back the way it was left.

A second worker — the pipeline watcher — keeps the list live. It runs on its
own thread with its own client, so a poll never queues behind the 60-second
pull and an edit never queues behind a poll, and it writes nothing to the
database: what it learns is merged into what the tab is showing, and the next
pull is what persists it. While the tab is showing it reads the project's live
runs every 15 seconds; while it is hidden and nothing is being followed it
costs nothing at all. Every cadence doubles, up to a minute, when Azure DevOps
reports a thin rate-limit budget or turns a request away, and goes back to 15
seconds on the next clean response. The `i` overlay says what it is doing.

Under the run's header the details pane draws its timeline: the stages, the
jobs in them and the tasks in those, as a tree with the same connectors the
work-item family tree uses. Each node carries its glyph, its name, `✗ 2` in red
where it reported errors, `42%` where a running task says how far it has got,
and its duration on the right — recomputed each frame while it runs, `—` for
one that has not started. `Tab` moves the focus to the tree, `j`/`k` and a
click move between nodes, and while the run on screen is going the watcher
reads its timeline every five seconds; a finished run's is read once and kept.

Under the timeline is the log of the node the tree cursor is on — or, with
nobody chosen, of the deepest task still running, which moves on as tasks
finish. `l` gives the log the whole pane and gives it back. The title names
the node and only what is not the ordinary case: `Log · Build and test ·
⠋ following` while the run is going, `· scrolled` once scrolled away from the
tail, and plain `Log` while nothing is chosen. The ISO timestamp every line
carries is dimmed rather than dropped, because a slow step is easiest to spot
by its clock, and the `##[…]` markers are painted rather than printed:
`##[section]` bold in the accent colour, `##[group]` and `##[endgroup]` bold
with a `▸`, `##[warning]` yellow, `##[error]` red, `##[debug]` muted,
`##[command]` accent.

While the node is being written the watcher reads the log every two seconds,
sending the number of lines already held so each poll fetches only what is new;
two empty polls in a row and it drops to five seconds until there is something
to read again. A finished node's log is read once, whole. Follow mode keeps the
tail in view; scrolling up with `k`, `PgUp`, the wheel or the scrollbar thumb
leaves it and the title says `scrolled`, and `End` follows again. The pane is a
selectable surface, so dragging across it copies lines. Twenty thousand lines
are kept per log, with a line at the top saying how many earlier ones went.

## Controls

Everything above the tabs line is global; the work-item keys under it only do
anything on tab `1`.

| Input | Action |
|---|---|
| `1`–`4` | Switch to Work items, Repos, Pull requests, or Pipelines |
| `↑`/`↓`, `j`/`k` | Move the ticket selection, family row, or focused details pane |
| `Page Up`/`Page Down` | Move ten tickets or one family page |
| `Home`/`End` | Select the first/last ticket, family row, or details line |
| `/` | Focus live search |
| `←`/`→`, `Home`/`End` | Move the search cursor while searching |
| `↑`/`↓` | Move the ticket selection while searching |
| `Backspace`/`Delete`, `Ctrl-W` | Edit the query while searching |
| `Ctrl-U` | Clear the query while searching |
| `Ctrl-P`/`Ctrl-N` | Recall previous/next completed searches |
| Paste | Insert sanitized pasted text into the search query |
| `Esc` | Leave search or clear the query |
| `s` | Open the sort menu; use arrows and `Enter` to apply |
| `f` | Focus the filter bar; `h`/`l` change field, `j`/`k` values, `Space` toggles |
| `id:613 id:614` | List exactly those work items — exact, ORed like any field, and a chip like any other. It is what a jump from another tab writes |
| `F` | Open the full filter overlay for extra fields |
| `c` | Show or hide (`Space`), reorder (`J`/`K`), and resize (`<`/`>`) columns, Progress among them |
| `p` / `:` | Open the command palette |
| `v` | Open views: five built-in ones and your own; `n` saves, `Enter` loads, `d` deletes |
| `V` | Save the current query, sort and columns as a view |
| `e` | Open the Actions menu of field editors; `Enter` opens the one chosen |
| `S` | Change the selected work item's state; `Enter` applies, `Esc` cancels |
| `a` | Change who the selected work item is assigned to; type to filter, `Enter` assigns |
| Palette → Toggle row density | Compact or comfortable table rows; no key of its own |
| Palette → Toggle search order | Relevance-first or strict field ordering during search |
| `e` → Title/Priority/Tags/Iteration/Area | Edit the title, priority, tags, iteration, or area; also `Edit title`, `Edit priority`, `Edit tags`, `Change iteration`, `Change area`, and `Change assignee` in the palette |
| `e` → Description | Edit the description in the details pane; also `Edit description` in the palette, or click it. `Edit description in $EDITOR` in the palette hands it to `$VISUAL`/`$EDITOR`/`vi` as Markdown instead |
| `e` → Acceptance criteria | Edit the acceptance criteria in the details pane; also `Edit acceptance criteria` in the palette, or click them |
| `e` → Add comment | Write a comment in the details pane — `Enter` newline, `Ctrl-S` post, `Esc` keep the draft; also `Add comment` in the palette, or click `Add a comment…` |
| `n` | Open the new work item form; `↑`/`↓` or `Tab` moves between fields, `Enter` opens a field's picker, `Ctrl-S` creates, `Esc` keeps the draft |
| `N` | Open the same form as a child of the selected work item: the type it breaks down into, the parent fixed, the area and iteration inherited; also `New child` in the Actions menu and the palette |
| `+` | Quick capture, on every tab: one row, a title, `Enter`. Everything else is defaulted rather than asked — `Issue`, you, the current sprint, tagged `inbox` — and nothing moves; `Esc` leaves nothing behind |
| `e` → Delete work item… | Send the selected work item to the Azure DevOps recycle bin; `d` confirms, `Esc` cancels. No key of its own; also `Delete work item…` in the palette |
| `u` | Undo the last edit, putting the value back |
| `m` | Bookmark or unbookmark the selected ticket |
| `y` | Copy selected (or current) ticket IDs |
| `[` / `]` | Jump to the previous or next recently viewed ticket |
| `Tab` | Toggle focus between tickets and details |
| `d` | Toggle the details pane when the terminal is under 70 columns; on every tab |
| `Enter` | Select the family cursor ticket; with details focused, edit the field under the pointer, or open the work item |
| `o` | Open the selected ticket in the system browser |
| `r` | Sync from Azure DevOps now, without waiting for the timer |
| `g` | Go to what the row points at: a work item's pull request, a pull request's work items, a run's pull request, a repository's newest open pull request or, with none, the pipeline that builds it |
| `i` | Show database path, row counts, hidden finished rows, and sync freshness |
| `?` | Show the in-app help; use arrows or page keys to scroll it |
| `q`, `Ctrl-C` | Quit; while a draft or an edit is not sent, `q` says how many and quits on a second `q`, and `Ctrl-C` quits at once |

The help overlay's key sections and the palette's key labels are generated from
the same command table these keys are bound in, so a binding reads the same way
everywhere. Each command carries the scope it belongs to — global, or the tabs
that answer it — which is what groups them under headings in the help and keeps
another tab's keys out of the palette. A scope names a tab only when that tab's
screen has an arm for the command, so the palette never offers an entry that
would do nothing; two tests hold that in both directions, and a command two
tabs share is listed under both help headings because it does a different thing
on each. `Open` is worded for what it opens — a ticket, a repository, a pull
request or a run. `?`, `p`/`:`, `c` and `i` open on every tab: the
palette lists the commands of the tab that is showing and runs its choice
there, and the columns editor edits that tab's columns.

The details pane is one document under a pinned heading. The title and a
badge row reading `#600 · [Issue] · Done · P1 · Jacob Ragsdale` — in the
colours the table's own cells use — stay at the top of the pane however far it is scrolled, so it
always says which work item it is. Everything under them scrolls: the tags,
child progress, the agent already on the work item, one row of chips —
`[w Work with agent]  [g Go to pull request]  [o Open]`, each running its key
on a click — and then the family tree, Related, Planning (where the state's
reason reads, as `Reason`, rather than wrapping the heading), Description,
Acceptance Criteria, Comments, and History. The project, revision and URL are
not drawn: `o` opens the work item and `Copy URL` in the palette copies its
link. Created, Changed and each comment read how long ago first, then the exact
time on the local clock, with its zone (`2026-08-08 07:00:00 CDT`). Every
person-facing time — the TUI and the CLI's text output — is local, looked up
from `TZ` or the system zone with each instant's own daylight saving offset;
JSON, the agent context and the database stay RFC 3339 in UTC. Every field below the badge row reads as a muted label in a column of
its own with the value beside it, so the values line up down the pane; a label
too wide for that column — `Default branch` on the Repos pane — pushes its
value along instead, behind one space rather than into it. Each
section is headed by a rule (`── Planning ────`) rather than by another bold
line, which is what tells a heading from a field name without colour. The scrollbar
runs from under the pinned heading to the bottom border and measures what
scrolls, `End` lands on the last comment, and a field value stays clickable
wherever the scroll has carried it. Moving the family cursor scrolls the tree
back into view when the lines above it have pushed it below the fold.

Related lists what the work item was worked on with, from the `ArtifactLink`
relations Azure DevOps stores: its pull requests, the commits that named it, and
the builds it went out in. A pull request or build this database holds is named
and follows on `Enter` or a click — `!42  Split the files · completed`,
`Build 20260829.4 ✓` — and one it does not hold says so rather than pretending,
because there is nothing here to open. A commit reads as its short sha and the
repository it is in: nothing in this app shows a diff, and `o` still opens the
work item in the browser. The section is left out entirely for a work item with
no such links, and the agent context lists the same links on the selected work
item, each saying whether the database holds it.

A work item with children reports how far they have got. The heading reads
`Children   3/7 done` with a six-cell bar beside it, drawn in fractional
blocks so `3/7` and `4/7` are different pictures, every family-tree row that
is itself a parent trails its own ` 3/7`, and the optional Progress table
column shows the same ratio. All three count direct children only — an Epic
reads over its Features rather than over every Task underneath them — and both
Completed and Removed states count as done, so a cut work item stops holding
its parent back. A work item nobody broke down shows nothing at all in any of
the three places, never `0/0`. The bar is drawn from filled and hollow glyphs
rather than two colours, so it reads the same under `NO_COLOR`.

One braille spinner (`⠋⠛⠻⠺⠾⠼⠮⠯⠇⠏`, ten frames off the wall clock at 100 ms)
stands for every wait: the search prompt while a search is still running, the
status bar while a pull is in flight, the details pane while it is fetching
comments and history, a Repos row while git is working, and a log that is
following a run still going. Nothing turns while nothing is running: the loop
wakes ten times a second and repaints only while one of those is true, and an
idle app draws no frames at all. When an edit lands, or is taken back, the
row's gutter goes accent and reversed for a fifth of a second — long enough to
catch a row several away from the cursor, and gone on the next frame.

An overlay is a layer in front of the screen, not more of it: while one is
open every cell behind it gives up its colour and its weight, and gets them
back when it closes — unless the theme says otherwise, which is what `mono`
says. The help and the command palette take about 70% of the terminal each
way, clamped to what they hold and never smaller than they were before there
was room to grow; the pickers keep the anchored geometry that hangs them off
the field they edit. A modal's close button is a muted `×` in the top-right
corner of its frame, its title is bold, and its buttons are chips: ` Cancel `
(or ` Close `, where closing keeps a draft) on the surface ground, and the
action the overlay exists for — ` Save `, ` Delete `, ` Create ` — filled with
the accent, or reversed where the palette has no colour to fill with. A picker
whose filter matches nothing says so in a muted note — `No matching people —
Ctrl-U clears the filter`, the hint dropped where the row is too narrow for it —
that is neither under the cursor nor a row a click lands on; one with nothing to
offer at all says that instead. A list overlay marks the row under the cursor with
an accent `›` on the surface ground and puts the key that runs it against
the right-hand edge in the muted colour.

The bottom row is a two-segment status bar. On the left, what the keys do on
this tab and in this mode, cut where one hint ends rather than in the middle of
a key when the row is narrow — the `?` overlay carries the rest. On the right,
how the sync is going: `⠮ Syncing…` while a pull is in flight, `● Synced 2m`
after one, `! Sync failed`, `◌ Stale` when another writer has changed the
database, `◌ Sync paused 2m` while Azure DevOps is throttling, and `⊘ Offline`
for a run with no project to pull from — in the success, error, warning and
muted colours, with the project's name beside it when the row is wide enough.
A notification takes the left segment over with a leading `✓` or `✗` and
expires as it always did; it never covers the sync, which is on screen
whatever else is being said. The tickets pane's title says nothing about the
sync any more.

The search is one row under the tab bar, not a box three rows tall: a `/`
prompt in the muted colour with the placeholder beside it, a bold `›` and the
surface ground while it has the keyboard, a braille spinner in the prompt cell
while a search is still running, and a `[×]` at the right end once there is a
query to clear. Where a tab is searching inside something — a saved pull
request view, the runs of one pipeline — that name reads muted at the right end
of the row. `Commands` and `?` are chips at the right end of the tab bar rather
than titles on the search box, because both open over every tab; the shell
answers them, as it does a click on a tab. On the bar itself the tab showing
reads in the accent on the surface ground, bold — reversed under `NO_COLOR`,
where there is no ground — the others are muted, and a badge saying what is
waiting on a tab reads in the warning colour wherever that tab sits. The facet pills below are filled
chips: the one the cursor is on reverses, one carrying a filter reads in the
accent, and the rest are muted — distinctions that survive `NO_COLOR`, where
the first two become reverse and bold.

Every pane wears the same frame: the theme's corners — rounded in `terminal`,
`terminal-light` and `custom`, plain under `NO_COLOR` — the accent and a bold
name while it has the focus, and the neutral border colour when it has not.
Two panes side by side, or stacked, share one border rather than leaving a gap
between them: that column is the seam, drawn as `┬` and `┴` where it meets the
frame, painted in the neutral colour because it belongs to neither pane, and it
is the divider you drag. A list pane says what it is on its top border and what
it holds at the right end of the bottom one — `─ 106/106 · Changed ↑ ─╯` — in
both layouts. Stacked over another pane, that border is the seam the pane below
paints last, so the list hands its count to the seam, which writes it over the
bare border once both panes are down. `Relevance →` leads the order only while
the search box holds words to rank by; filters alone keep the field order and
say only that. The table header is muted and bold with no rule under it, so the row
a rule would take goes to the list, and columns stand two cells apart. The
details pane is padded a column in from each side, with the scrollbar
in a column of its own at the edge.

Every tab is arranged by the same pane system, so all four look and behave
alike. Each shows a list and the details of whatever its cursor is on, and the
width decides how: side by side from 110 columns, stacked between 70 and 110,
and one at a time below 70. The one-pane layout wears the two chips that swap
them on its top border where the pane's name would go — ` [Repos] [Repository] `,
` [Pipelines] [Run] ` — the pane on screen in the accent and the other waiting
to be clicked; `d` switches between them from the keyboard on every tab, and
`Tab` brings the pane it moves the focus to on screen with it. The
seam between the panes is draggable on every tab, and the split is the shell's
rather than a screen's, so a tab opens arranged the way the last one was left,
and the session file remembers it. A pane divided again inside itself follows
the same rules: the pipelines log is stacked under its run in a tall pane, sits
beside it in a short wide one, and stands down altogether where there is room
for neither, leaving `l` to bring it up whole.

Mouse input stays captured so the TUI can provide its own pointer controls
without restoring terminal drag-select. Wheel scrolling moves the hovered
table, details pane, help, or overlay by three rows or lines and does not
change keyboard focus or the selected ticket. Left-click activates the
visible control under the pointer on release: search, filter pills, sort
headers, ticket rows, checkboxes, bookmark markers,
underlined IDs and URLs, details-pane field values, tabs, overlay rows, form
rows, and close/action buttons. A field value in the details pane — the title, the state,
the assignee, the priority, the tags, the iteration, or the area — opens its
editor as a dropdown hung under the value that was clicked, left edge on it and
width fitted to the longest entry. A field with too little room below opens its
dropdown above itself, and one with room neither way falls back to the middle of
the screen. Clicking anywhere outside an open dropdown closes it without a
change, and that click reaches nothing underneath. Assignee and priority share a
line and are two separate targets on it. Dragging over visible text
selects it and copies the plain text on release, a field value included. Bracketed paste inserts at
the caret in search, the command palette, the named-view editor, and the title,
tags, and comment prompts.
Scrollbar tracks page by a viewport-minus-one step; thumbs can be
dragged. Dragging the border two panes share resizes them, on every tab and in
both arrangements; the list keeps at least 40 columns and the details pane at
least 30 side by side, and each keeps six rows when stacked. A seam inside a
pane — the pipelines log under its run — drags the same way, and keeps less
either side because it is dividing one pane's worth of room. `Reset pane split`
in the command palette, on any tab, restores the built-in layout.
Right-click, double-click, and horizontal wheel gestures are not
used. Terminals supporting OSC 22 show a browser-style pointer over external
URL targets and over the details-pane values that can be edited, which underline
under the pointer whether or not the terminal has colours.

Search accepts a compact grammar such as `state:active type:bug
assignee:"Avery Chen" priority:1 tag:rust`, plus `project:`, `area:`, and
`iteration:`. Values in the same field are combined with OR; different fields
are combined with AND. `id:` names work items by number — `id:613 id:614` is
those two and nothing else — which is what a jump from another tab writes into
the search box. It is the one field the `F` overlay does not offer a list of
values for: that list would be as long as the database. `is:bookmarked` limits the table to locally bookmarked
tickets. `changed:` and `created:` take a comparison rather than a value, so
`changed:<7d` is what moved in the last seven days and `changed:>14d` what has
gone untouched for longer, over units of minutes, hours, days, and weeks
(`m`, `h`, `d`, `w`), with `<=` and `>=` taking the edge and `updated:` reading
as `changed:`. An ISO date compares against the instant instead, at UTC
midnight, so `created:>2026-08-01` is everything raised since the start of
August. Relative windows are measured as the filter runs, so a view saved as
`changed:<7d` still means the last seven days tomorrow, and the `F` overlay
offers 24h, 7d, 14d, and 30d presets for both fields, where a date has no list
of values to check off.

The web board's signals are fields too, worked out in `src/signals.rs` from
the revisions feed and compared as numbers of working days (Monday to Friday):
`age:` (days since the work item first went into progress, while it is in
progress), `moved:` (since its state last changed), `quiet:` (since the last
meaningful event: a state change, a comment, a reassignment by a person, a
linked pull request opening or closing — a tag edit or a service account's
write is not one) and `carried:` (past sprints it has sat in while open).
Each takes `>5`, `>=5`, `<3`, `<=3` or `5`, with a `d` after the number
allowed (`moved:>5d`), and `age:` also takes a percentile of finished work's
age, `age:>p85`. `code:` is how far the linked code has got — `none`,
`branch`, `draft`, `open`, `approved`, `merged`, `failing` — and `parent:613`
the work items under 613. Flags read `is:untouched` (assigned, not started,
nothing by the assignee since the assignment), `is:stuck` (in progress past
the 85th percentile of finished work, or past 5 working days while fewer than
ten items have finished), `is:blocked` (the `[serve] blocked_tag`, `Blocked`
here), `is:quiet` (quiet 5 days or more), `is:carried`, `is:started`,
`is:open`, `is:finished` and `is:new`, and `has:` and `no:` with `pr`,
`branch`, `parent`, `children`, `assignee`, `sprint`, `tags` and `estimate`.
A leading `-` negates any of them, `-state:done` or `-is:blocked`, and a comma
is or within a field, `state:doing,review`. A work item with no history on file
has no age, and a comparison it cannot answer matches nothing.

Seven values are written with a leading `@` and stand for something the app
works out as the filter runs rather than when the query is typed:
`assignee:@me` is whoever the last sync signed in as, `assignee:@none` is the
work nobody owns, `iteration:@current` is the sprint the team is in (or the
one whose dates contain today, without a team), `iteration:@past` is any
scheduled sprint that finished before today — where leftovers sit —
`iteration:@future` one that has not started, `iteration:@backlog` an
iteration nobody scheduled, the project root included, and `state:@open` is
anything the workflow has not finished with, read by state category so it
holds whatever the process template calls its states. The three that read the
calendar name nothing until the iteration tree has been read once. They can
be typed straight into the search box, they are stored and shown as written,
and a sentinel the app cannot fill in — nobody signed in, no sprint scheduled —
matches nothing rather than everything. `TICKET_TUI_ME` sets who `@me` is for
anyone whose profile name differs from the name their work items are assigned
to. Active filters appear as removable chips.

Finished work — Done, Closed, Removed, Cut, and whatever else the process
template puts in the Completed and Removed categories — is left off the table,
so the view you open on is the open backlog. A `Finished hidden ×` chip at the
right end of the pill row says so whenever it applies, taking the place of a
pill the width cannot also fit, and its `×` puts the rows back; `Show finished tickets` and
`Hide finished tickets` in the command palette do the same thing, and the choice
is saved with the rest of the session. A query that names a state of its own
takes over from the rule, so `state:done` lists the Done work whether or not the
toggle is on, and `state:@open` — including the **Stale** built-in view written
with it — means exactly what it says rather than being applied twice. The table
title counts what is on the table over the whole database, so the rows left out
are the difference between the two; `i` says how many they are. The details
pane and the family tree reach a hidden work item as they always did: a parent
or child that is finished is still shown there, and the
[sprint summary](#sprint-summary) counts it.

The command palette copies
IDs, URLs, titles, Markdown links, or summaries, edits the title, priority,
tags, iteration, area, or description, leaves a comment, shows or hides finished
tickets, opens the [sprint summary](#sprint-summary), and exports the
ticket under the cursor as JSON or CSV. Press `i` for database path, row counts, how many
finished rows are hidden, freshness, and the last
sync. A database another process writes reloads automatically; the table title
shows `Stale` until that reload finishes, and `Syncing…`, `Synced 2m ago`, or
`Sync failed` for the pulls from Azure DevOps.

States are coloured by category: New, To Do, and Proposed blue; Active, Doing,
and In Progress yellow; Resolved magenta; Done and Closed green; Removed grey;
a state outside those groups stays plain. Work-item types carry fixed
colours — Epic yellow, Feature magenta, Issue, User Story, and Product Backlog
Item blue, Task cyan, Bug and Impediment red, Test Case green — worn as a
bracketed badge in the details pane and as the bare word down the Type column.
Priority 1 is red and 2 yellow; in the table 3 and 4 are muted, so only the
two that want attention stand out. The ID column is muted text rather than a
link painted down every row, and the Assignee column is plain whoever it is;
the details pane is where your own work is marked. Each tag is hashed onto a
stable badge colour so one tag reads the same everywhere. Completed and removed rows are dimmed
wherever they are shown — once the toggle above lists them, and in the family
tree, which never leaves them out — the Area column shows only the last path
segment and the Sprint column the iteration's last segment behind a marker
saying where it sits against today (below), while details keeps the full path,
the Pri cell reads `P1`–`P4`, and matched search characters are underlined and
bold in visible results, in the accent where the cell has no colour of its own
— never yellow, which already means Active, P2 and stale. ID, Title, State, Type, Pri, Assignee, and Sprint are the
columns a fresh session shows; Area, Created, Tags, Repo, and Progress are
there under `c` and stay hidden until they are switched on, after which the
choice is saved with the rest of the layout. A table that cannot fit the columns it has been given drops the
right-most optional one for as long as the Title would otherwise fall under 24
characters — so a narrow pane loses Assignee, then Changed, rather than the
title, and each comes back as soon as there is room for it again. ID and Title
are pinned and never go. The scrollbar has a column of its own at the right
edge, reserved whether or not the list overflows, so the last cell keeps every
character it was given. A
parent whose children have all finished goes green and bold, in the Progress
column and in the details heading alike. A hovered row is tinted with a
256-colour background rather than repainted, so its coloured cells keep their own
foregrounds; hovered controls reverse instead. Those are the `terminal` theme's
colours; the `custom` theme maps a palette from `config.toml` onto the same
roles — state, type, priority and tag colours included — and `terminal-light`
keeps them readable on a white ground (see [`--theme`](#--theme-ticket_tui_theme-and-configtoml)).
Setting the standard `NO_COLOR` environment variable selects the `mono` theme,
where weight carries the same distinctions: badges keep their brackets,
finished rows dim instead of fading, state glyphs and your own work items go
bold, and a hovered row reverses.

**The Sprint column** is the Iteration field read against today, because
where a work item sits against the sprint is how its owner thinks about it
and the iteration path is too long to say so in a column. The cell leads with
the signal — `now` for the sprint the team is in or any iteration whose dates
contain today, `-2` for the sprint two back and `+1` for the next, `past` or
`later` for a dated iteration under some other parent, and `backlog` for one
nobody scheduled, the project root included — and follows it with the
iteration's name, so a long sprint name loses its tail and never the signal;
the root's own name is left off, since it is only the project's. Leftovers are
painted in the warning colour, this sprint in the accent, and what has not
started or was never planned recedes. The offsets count the dated sprints that
share the current sprint's parent, so a quarter kept beside them does not push
the neighbours a step apart. Sorting on the column orders by the calendar
rather than by name — leftovers oldest first, then this sprint, then what is
coming, then the backlog, Sprint 9 before Sprint 10 — and the path breaks the
ties. Until the iteration tree has been read once the cell is the bare last
segment and the sort is by name, as they always were.

The saved views live in the database's `local_views`, which the web board
reads and writes too, so a view saved in either is in both. The first run of
a build that knows this carries the session file's views over to a database
that has none; after that the database is where they are read from and
written to (a save or a delete writes at once), and a reload after another
process changed them reads them again. A view's body is the TUI's fields —
query, sort, columns, density — and the board's own choices under `web`, and
each side writes its own over what the body already held, so neither loses
the other's.

`v` opens the views, and `v` or `Esc` closes them. Seven built-in ones are listed under a **Built-in**
heading, above whatever you have saved: **Mine** (`assignee:@me`),
**Unassigned** (`assignee:@none`), **Doing** (`state:doing`), **Stale**
(`changed:>14d state:@open`, oldest first, leaving out work that is finished),
**Current sprint** (`iteration:@current`), **Leftovers** (`iteration:@past
state:@open`, sorted on the Sprint column so the oldest sprint's leftovers
come first), and **Backlog** (`iteration:@backlog`). A fresh run — one with no
session file yet — opens on **Mine**; a session that remembers a query or a
view is restored over it, an empty query included. A built-in sets the query and
the sort and leaves the columns and the row density as you have them; it is
never written to the session file, cannot be deleted, and owns its name, so
saving a view called `Mine` is refused. `n` saves the current query, sort,
columns, and density under a name of your own, `Enter` loads the view under the
cursor, and `d` deletes one you saved.

Changed dates use compact relative labels, falling back to the local calendar
day, and exact local timestamps remain available in details. Press `c` to switch between compact and comfortable row
density. Named views, column layout, bookmarks, the pane split, the stale
threshold, whether finished tickets are listed, and the last query are saved
beside the cache as `*.session.json`.

### Stale-item highlighting

Work that nobody has touched for a fortnight, and that the workflow has not
finished with, is flagged on the details pane's Changed line, beside the age,
as `Changed    21d ago, stale · 2026-08-08 07:00:00 CDT`: `stale` is
warning-coloured and bold, so it still stands out where `NO_COLOR` leaves no
palette.

Nothing dims — dim already means finished — and finished work is never flagged
however long it has sat: nobody is waiting on a work item that is done or
removed. Whether a state counts as finished is read from its Azure DevOps state
category, not from its name, so every process template's spelling of Done,
Closed, Removed, or Cut is understood.

The threshold is exclusive, and it is exactly the `changed:` comparison the
query language already takes, so a flagged row is precisely a row `changed:>14d
state:@open` lists — the built-in **Stale** view. An item last touched exactly
fourteen days ago has not crossed the threshold; one touched a moment before
that has. Change it with `--stale-days`, `TICKET_TUI_STALE_DAYS`, or **Set
stale threshold** in the palette, which remembers what it was given. The
[sprint summary](#sprint-summary)'s stale figure counts by the same rule and
moves with the same threshold.

## The web board

`ticket-tui serve` opens a web board over the same database, for the work a
terminal is cramped for: boards by person, long lists grouped any way, and a
detail panel beside them. The TUI keeps working beside it, unchanged. What
the board is for, its screens and the order they are built in are in
[WEB_UI_PLAN.md](WEB_UI_PLAN.md), which keeps a status table of what is built.

```console
ticket-tui serve                      # http://127.0.0.1:8796/, pulling as the TUI does
ticket-tui serve --port 0             # a free port, printed on the first line
ticket-tui serve --no-sync            # the database as it is, pulling nothing
ticket-tui serve --openapi            # print the API's OpenAPI document and exit
```

| Flag | Does |
|---|---|
| `--bind ADDRESS` | The address to listen on; `127.0.0.1` unless given. Another address, such as a Tailscale one, is for looking at the board from another machine while it is being worked on |
| `--port PORT` | The port; `8796` unless given, `0` for one the system picks |
| `--allow-origin ORIGIN` | An origin besides the board's own that may write, such as `vp dev`'s `http://localhost:23756`; repeatable |
| `--no-sync` | Serve the database offline, as the TUI does without an organization; every write is refused (`409 offline`) |
| `--demo` | Take every edit, comment and new work item into the database itself, sending nothing anywhere: for `scripts/seed_team_db.py`'s synthetic team. Nothing is pulled |
| `--openapi` | Print the OpenAPI document and exit |

The organization, project, teams, scope and `--refresh` resolve exactly as
they do for the TUI, and `serve` refuses a database that holds another
project, as `sync` does. `TICKET_TUI_ME` names who `@me` is, as everywhere.

### What the page may do

The board edits work items as you, and every page open in the same browser
can send requests to `127.0.0.1`. Three checks close that off, in this order,
before a request is read:

1. **`Host`** must name the server by an address it listens on
   (`127.0.0.1:PORT`, `localhost:PORT`, `[::1]:PORT`, or the `--bind`
   address), or the answer is `421 wrong-host`. A site whose name has been
   pointed at `127.0.0.1` (DNS rebinding) gets nothing.
2. **The per-run token**: every `/api/` request carries
   `Authorization: Bearer TOKEN`, or the answer is `401 invalid-token`. The
   token is 32 random bytes made when the server starts, written into the page
   it serves as `<meta name="ticket-tui-token">`, so only a page this server
   served knows it. `TICKET_TUI_SERVE_TOKEN` (16 characters or more) fixes it,
   for `vp dev`.
3. **`Origin`** must be the server's own, or one `--allow-origin` names, on
   every request that is not a `GET`, or the answer is `403 wrong-origin`.

Every error is an RFC 9457 problem (`application/problem+json`). The Azure
DevOps token never leaves the process: the sync worker reads it from the Azure
CLI or `AZURE_DEVOPS_EXT_PAT` as the TUI's does, and no answer carries it.
Pages are served with a `Content-Security-Policy` that loads nothing from
another origin and forbids framing.

### One process pulls

Only one process pulls into a database: the first to take an exclusive lock
on `<database>.sync.lock`, which the operating system lets go of when the
process ends, however it ends. A `serve` that finds the lock held — the TUI
or another `serve` is pulling — says so, and follows instead: it reads the
database again whenever another process writes it, and sends its own edits,
but never pulls. Its sync status reads `Following another sync`. The TUI
takes the lock when it is free and otherwise runs as it always has.

### How the server works

One thread, the coordinator, owns the sync worker exactly as the TUI's event
loop does: it books timer pulls with the same `SyncScheduler`, hands the
worker the page's requests, and folds every answer into the rows. Reads never
touch Azure DevOps. A few request threads (`tiny_http`, blocking, like the
rest of the crate) answer the page from the rows in memory.

Every row is drawn once, on the server, into what the page shows — the
state's category, the code chip, the child progress — and numbered by the
change that last made it read differently. Reloading the database renumbers
only the rows that now read differently, so `GET /api/changes?since=SEQ`,
which the page asks every two seconds, sends the handful that moved. A page
whose number the server no longer knows (it restarted, or a page slept
through 10,000 removals) is told `reset` and reads the snapshot again. Rows
are drawn again every ten minutes as well, for what changes with the clock.

The query language is the TUI's, read by `filter.rs` on the server: the page
holds every row but asks `POST /api/query` which ids a query matches. Words
rank as the TUI ranks them; finished work is left out unless the page asks
for it or the query names a state, as in the TUI, and the answer counts what
that rule kept back. A `word:value` whose word names no field is listed as
searched for as text.

Writes take the TUI's path. A field edit (`state`, `title`, `assignee`,
`priority`, `tags`, `iteration`, `area`, `description` and
`acceptanceCriteria`, the long ones as Markdown) is applied to the row at once,
answered with the row as it now reads and with the field's value before, and
handed to the sync worker as a `FieldEdit` with a revision test. The
coordinator keeps the edits sent and not yet answered per work item, oldest
first, and sends an item one edit at a time: an edit that arrives while one
is out on the same item waits, and goes when that one lands, tested against
the revision it left, since sent at once its revision would already be stale.
An answer settles the oldest, and what is still out or waiting is laid over
what Azure DevOps kept again, so quick edits to one item all land, and an
undo of several fields of one item goes through the same queue. A refusal
puts the work item back as it was before that edit, drops what waited behind
it with a notice saying how many, raises a notice that names the
field (`#613 changed in Azure DevOps since it was loaded; State not saved —
syncing the latest copy`), and a conflict books a pull. While edits are out,
the database is not read again behind them. A comment and a new work item are
not optimistic, as in the TUI: they land as a notice (`Commented on #613`,
`Created #614 …`) and the board reads the database again. An assignment is sent
as the person's sign-in address when the identities table knows it.

A work item's comments and history are read as the TUI reads them: lazily.
`GET /api/items/{id}` answers with what is stored, says `detailsLoading`
while they are behind the item's revision, and asks the sync worker for them;
the row's `detailsRev` moves when they land. Offline, nothing is coming and
`detailsLoading` is false.

| Route | Returns or does |
|---|---|
| `GET /api/snapshot` | Every row, the people, areas, sprints (each with its bucket today), tags, each type's states, the sync status and the `[serve]` settings |
| `GET /api/changes?since=SEQ` | The rows changed and the ids removed since `SEQ`, the sync status, and the notices (a refused edit, a failed pull) |
| `POST /api/query` | `{query, showFinished, highlights}` in; the matching ids, whether they are ranked, how many finished rows were left out, each field's facet counts, the ids each highlight query matches, and each filter as a chip with the query it leaves when taken out |
| `GET /api/items/{id}` | The row, its description and acceptance criteria as text, comments, history, family, pull requests and branches; every state it has been in with its working days (`transitions`), and the days of the last sixty with meaningful events on it (`activity`), both from the revisions feed |
| `POST /api/items/{id}/edit` | `{field, value, rev}`: one field, on the board at once and to Azure DevOps behind it; answers with the row and what undoes it |
| `POST /api/bulk` | `{ids, field, value}`: the same field on many work items, each against the revision the board holds |
| `POST /api/items/{id}/comment` | `{text}`, Markdown: a comment, queued (`204`); it lands as a notice and in the details |
| `POST /api/items` | `{type, title, assignee?, iteration?, area?, priority?, tags?, parent?}`: a new work item, queued (`204`) |
| `GET /api/attention` | Every Attention entry, with its reason in words, its rule, and whether it is open, acknowledged or snoozed |
| `GET /api/today` | What is new to me (with who assigned it, when) and the pull requests waiting on me |
| `POST /api/marks` | `{subject, kind, reason?, until?, clear?}`: acknowledge, snooze, mark seen or mute a work item (its id) or a person (`person:NAME`), or take the mark off |
| `GET /api/views` | The saved views, shared with the TUI, each with its query, the board's choices (`columns` and `summary` null when the view never set them), whether it is pinned, and how many open work items it lists now |
| `PUT`, `DELETE /api/views/{name}` | Save a view (`{query, web}`) over whatever its body held, or delete it |
| `POST /api/items/{id}/start` | Copy branch and start: assigns the item to me and, while it is still to do, moves it to its type's first in-progress state, the two writes one after the other through the queue; answers with the rows, the undo of both, and the branch name the TUI would use (`{id}-{slug}`) |
| `GET /api/insights` | The team's flow, never a person's: cycle time's 50th, 70th and 85th percentiles over the last half year (none with fewer than ten finished), finished per week for six weeks, work in progress, and the ids of open work older than the 85th percentile, carried two sprints or more in the current one, unowned in it, and quiet; each week's work started and created beside what finished, each with its ids; the last 30 working days' work by state category (`flow`); and cycle time's histogram, a bucket a working day to 30 and more (`cycle`), each with its ids |
| `GET /api/digest` | The week holding `date` (today when left out) as Markdown: finished, started, added to the sprint after it began, open past the 85th percentile, carried twice, and the roster's short days of hours when a time system can say |
| `GET /api/sprint` | One sprint, `path` or the current one: dates, working days left, how far behind an even pace, scope (planned, added after start, carried, carried 2+, removed), states (to do, doing, in review, done), each person's counts, Remaining Work and capacity for the days left less days off, the open work with no activity, the open leftovers of earlier sprints, the sprints either side, and the burn-up: in the sprint and done at the end of each working day so far; every figure but the burn-up a list of ids. `404` when there is no current sprint |
| `GET /api/inbox` | What changed since I last looked, one row per work item, newest first, each with its changes and whether it is unread, and the server's clock |
| `POST /api/inbox` | `{item, action}`, the action `read`, `unread`, `done`, `snooze`, `mute` or `unmute`; `204` |
| `GET /api/person` | `name`'s page: the work they hold (open, or finished since the working day before), their Attention entries, what changed on it since the start of the working day before, and their row of the current sprint's figures (`load`), null without one or when they are not in it |
| `GET /api/hours` | Hours by person and day: required, logged, and proposed. `person` is `me`, `team` (the roster, the default) or a name; `range=week` is this week's Monday to Friday, else `from` and `to`, two working weeks to today when left out, at most 31 days |
| `POST /api/hours` | For me only: `{action: "log", date, task, hours}` sets one work item's hours on one day (`0` removes them), `{action: "accept", dates}` logs the proposals for those days, `{action: "copyYesterday", date}` logs the working day before's entries on `date`; `204`, or `422 hours-refused` with the time system's error |
| `POST /api/sync` | Pull now (`204`); a follower or offline server ignores it |
| `GET /api/openapi.json` | The OpenAPI document |

The OpenAPI document is `src/serve/openapi.json`, written by
`scripts/serve_openapi.py` (edit that, then run it), which also writes the
page's copy, `ui/openapi.json`. Tests hold every answer the server builds to
the schema the document gives it, and the two copies to each other.

### `[serve]` in `config.toml`

```toml
[serve]
landing = "today"             # today, team or items: what / opens on
people = ["Avery Chen"]       # the Team screen's rows; left out, the team's members
blocked_tag = "Blocked"       # the tag that marks a work item blocked
wip_limit = 2                 # in progress per person before a row is coloured; never enforced
```

Every key is optional, and each default is the one WEB_UI_PLAN.md's open
decisions took. A `landing` that is none of the three is refused.

### `[timelog]` in `config.toml`: where hours go

Hours are read and logged through one interface, `src/timelog.rs`, with
three kinds behind it. `command` runs the firm's time commands, in the shape
team-skills' `shared/team.toml` already uses, so one set of work commands
serves both:

```toml
[timelog]
program = "agent-cli"          # left out, each command's first word is the program
list   = ["time", "list", "--person", "{person}", "--from", "{since}", "--to", "{until}", "--json"]
create = ["time", "log", "--task", "{task}", "--date", "{date}", "--hours", "{hours}"]
update = ["time", "update", "{entry}", "--hours", "{hours}"]
delete = ["time", "delete", "{entry}"]
fields = { id = "id", task = "task", date = "date", hours = "hours" }   # and optionally person
day_hours = 8                  # every working day carries this many
block_hours = 1                # entries are whole multiples of this
time_off_task = 0              # a day logged here counts as off
others_visible = true          # list answers for other people too
```

Each command is run without a shell, its placeholders (`{person}`,
`{since}`, `{until}`, `{task}`, `{date}`, `{hours}`, `{entry}`) filled in as
whole arguments; `list` prints a JSON list of entries (or `{"entries": [...]}`)
read by the keys `fields` names, a task as a number or `#73098`, a date's
first ten characters. `fixture` keeps entries in a JSON file
(`fixture = "hours.json"`), and a database with no `[timelog]` of its own uses
`<database>.hours.json` beside it when there is one, which is how the
synthetic team has hours. `none`, with nothing set, reads nothing and refuses
to log. `kind` names one outright.

A day requires `day_hours` Monday to Friday and nothing at the weekend, or
what is logged on a day with time off. What a day lacks is proposed, never
logged: the work items the person had in progress that day, from the
revisions feed (an Epic, Feature or Initiative never, since time goes on its
children), weight 1, and each pull request they opened that day on a work
item, weight 2, split by weight into whole blocks, the leftover blocks to the
largest remainders, so a day's proposal and its logged hours add up to
exactly what it requires. Days after today are not proposed. With
`others_visible = false` another person's days carry no logged figures
(`known: false`) and the page shows their proposals in grey, never red.

### Hours

**Hours** has two tabs. **My week** opens on a meter of the week against
what it requires and a chart of the days (logged, proposed in grey, the
required line), then lists the week's work items down — state, id and title,
each opening its peek — and Monday to Friday across, each day headed by a
small meter and today's column tinted: a logged cell is a box to type hours
into (an empty box removes them, on Enter or when it loses focus); a proposal
shows dotted, and one click logs it. **Accept today**, **Accept week** and
**Copy yesterday** do the same for a day, the week, or the working day before,
each saying in its title what it will log; the last row totals each day, a
tick when it is full, amber short, red missing. Arrows go back a week and
forward again (`from`, a Monday, in the address). **Team** is everyone on the
roster over the last two working weeks, one row each, as a heat grid: a full
day quiet green, a short one amber, a missing one red, today and later never
red, a day off plain, and, where the time system cannot list someone's hours,
their proposal in grey; each row ends in a meter of the fortnight, and a
click on a cell lists its entries by work item. With no time system set up
the page says how to set one. Nothing is logged for anyone but me.

### The page

The page is a basis-ui app in `ui/`, on `@basis/ui`'s app shell, its client
generated from the OpenAPI document. It signs nobody in: its sign-in adapter's
token is the per-run token. A release build embeds `ui/dist` in the binary
(`build.rs`), so `serve` is one file; a binary built without `ui/dist` serves
a line saying how to build it.

Every page shares one frame and one set of parts. The header holds the current
sprint (its name, the days left, a meter of the days gone), how the sync
stands with a Sync now button, and **Search or jump to…** (`t`): one dialog
over the work items by id or words, the people, the sprints, the views and
the pages, the last items opened when nothing is typed. The sidebar lists the
pages, the pinned views, **People** (each with their work in progress,
coloured past the limit, opening their page) and **Recent**, the last six
items opened, kept in the browser. The framework sets every figure tabular,
which widens the hyphens, colons and digits of prose; the frame sets
proportional figures, and ids, counts and numeric columns ask for tabular
ones.

Whatever names a thing is a link to it, the same everywhere
(`ui/src/components/links.tsx`): a person to their page, a work item to the
peek panel or its page, a sprint to Sprint, an area, tag, state, type,
priority or parent to Items filtered by it (`ui/src/board/filters.ts` writes
the token, quoted as `filter.rs` reads it), each with a card on hover — a
person's load, an item's row, a sprint's dates. Every number is the list
behind it: a count, a tile, a bar or a chart's mark opens the rows it counts,
on Items (by query, or `id:1,2,3` for the server's lists) or in a list under
it. A state is a dot in its category's colour and its name; priority is plain
text but for P1 and P2; a time is how long ago, the full time in its title;
colour is kept for what wants a look. Quantities are drawn
(`ui/src/components/viz/`): a segmented bar for a split, a meter for a value
against a limit, bars, columns, lines, stacked areas, a histogram and a strip
of days, in SVG and DOM on the theme's tokens, with no canvas, worker or
chart library, each named in words for a screen reader and each mark a link
where it has room to be a target. A list is one table
(`row-table.tsx`): a header that sorts on a click (ascending, descending,
off) with a menu to group by or hide its column, a column picker, groups that
fold, headed by a link with their count, remaining hours and a bar of their
stages, and a tick box per row for bulk edits. The peek panel
(`item-panel.tsx`) is the same on every page: previous and next in the page's
order, the item's page, Azure DevOps, close; it covers the page on a phone.

**Items** is any list, board or matrix of work items. One toolbar holds the
views menu, the query box, which takes the TUI's grammar and completes it —
a field's name as it is typed, then its values with how many rows each would
leave, from the query answer's facets —, **Filter**, which offers the same
fields and values with their counts and adds or takes out a token, the three
layouts, what each lays out by, a summary switch and Display. The filters
show as chips under it beside how many rows show and how many finished ones
are hidden, a button that shows them. The page never takes a query apart: it
completes the token under the caret, appends a token, and takes one out with
the query the server says a chip leaves. **Summary** (`summary`) is a strip
over the matched rows — by stage, priority and assignee, the age of work in
progress against the percentiles, remaining hours by sprint — whose every
mark adds its filter. A **list** groups by state, stage, assignee, area,
sprint, type, priority, parent or tag. A **board**'s columns (`columns`) are
workflow stages unless set to assignee, sprint, priority or area, with a lane
per value of any other field; the stages are the same in every area whatever
its process calls its states: To do, Doing, In review (in progress with an
active pull request linked), Done, and a board lists open work and what
finished in the last three days. Dragging a card to another column sets the
field the columns are by (for a stage, the first state of its type in that
category), and to another lane the lanes' field; a card's `⋯` menu does the
same from the keyboard. A **matrix** (`layout=matrix`) counts the rows, or
sums their remaining hours (`measure=hours`), by one field down and another
across, tinted by share, with totals; a cell (`cell`) lists its rows beneath
and opens as a list. Everything is in the address, so a view is a link, a
stale link opens as the default, and Back undoes a change of filter, layout
or grouping.

**A work item** shows the same in the peek panel and on its page,
`/items/ID`. Its parents are a trail above its title; state, assignee and
sprint sit under it, each a button that opens its picker with an arrow beside
it to where it leads, and so do the properties below (priority, area, tags as
chips, code), each to Items filtered by it. **Flow** draws the time it spent
in each state as a bar from the revisions feed, its age on a meter against
the age work gets stuck at, and its last 60 days as a strip of the days
something happened. **Family** is the tree of its parents and children with
a step to each sibling; **Development** a card per pull request with its
reviewers' votes and build, linking to Azure DevOps; the description and
acceptance criteria read as prose and open on their Markdown; comments and
field changes are one timeline under the composer (`Ctrl-Enter` posts). The
page sets these in a main column and a rail. A link inside the panel leaves
the item it came from in the history, so Back returns to it.

| Key | Does |
|---|---|
| `j`, `k` | The next or previous item |
| `/` | The query box; `Esc` leaves it |
| `Esc` | Close the panel |
| `o` | Open the chosen item in Azure DevOps |
| `r` | Pull now |
| `Shift-S`, `a` | Change state, change assignee: a searchable list, the value the item has marked |
| `e` | The actions menu: state, assignee, title, priority, tags, sprint, area, assign to me, new child |
| `Shift-I` | Assign to me |
| `x`, `Ctrl-A` | Select the chosen item, or clear the selection; every edit then acts on the whole selection |
| `u` | Undo the last edit, as the TUI's `u`: one more edit with its own revision test; the last twenty are kept, and the toast after an edit has an Undo button too |
| `+`, `n`, `Shift-N` | Quick capture (an Issue on you, in the current sprint, tagged `inbox`), a new work item, a new child of the chosen one |
| Arrows, `Home`, `End` | On a board, move between cards; `Enter` opens one and `Space` chooses it |
| `1`–`8` | Today, Team, Attention, Sprint, Hours, Items, Inbox, Insights, as the TUI's digits switch its tabs |
| `t` | Search or jump to a work item, a person, a sprint, a view or a page |
| `[`, `]` | On Sprint: the sprint before, the one after |
| `Shift-E`, `Shift-H`, `Shift-M` | On the Inbox: done, snooze to the next working morning, mute until assigned to me |
| `Shift-B` | Copy branch and start: assign to me, move to in progress, and copy the branch name (shown in the toast where a plain-HTTP page has no clipboard) |
| `?`, `Ctrl-K` | Every key; the command palette |

### Signals and Team

Every row the board draws carries its signals — age and its band, days in
state, quiet days, untouched, carried, stuck, blocked — and the snapshot
carries the percentiles they are banded by (`ageHistory`). Until ten items
have finished in the last half year the bands are fixed: amber at 3 working
days, red at 5. After that they are the 50th, 70th and 85th percentiles of
finished work's age, pooled over the areas. A card shows its age as a small
meter coloured by band with the days beside it, the sprints it was carried
through (amber from two), quiet days from 2, `untouched` and `Blocked`
badges, and once it is in progress and quiet for 5 working days its title
goes to the muted colour beside a quiet marker — never faded, which fails
contrast.

**Team** (`/team`) opens on six figures for the team, each opening its rows
on Items — in progress, in review and how many wait on votes, blocked, quiet,
unowned in the sprint, finished in the last three days — over one row per
person on the roster (`[serve] people`, the configured team's members, or
whoever holds open work; always with me) and the workflow columns: To do,
Doing, In review, and Done in the last three days. A row's header is the
person, a meter of their work in progress against `[serve] wip_limit`
(coloured past it, never enforced), a meter of today's hours where a time
system is set up, and links for what is quiet, blocked and open on Attention.
Work in progress is counted one way everywhere (`ui/src/board/people.ts`):
Doing and In review, an Epic, Feature or Initiative never, since it is in
progress for as long as anything under it is. Blocked work sits in an on-hold
strip at the foot of Doing; a person with nothing in progress keeps their
row, and their Doing cell says so. The sprint picker narrows to a sprint (the
current one by default; work in progress shows whatever its sprint), toggles
hide Done and the people with nothing on the board, and the cards go full or
compact. Dragging a card across columns changes its state, across rows its
assignee.

### Views, display options and highlights

The Items page's views menu lists the TUI's built-in views and the saved ones;
a dot beside the name says the page has moved away from the view it opened
on, and Save, Save as, Revert, Pin to the sidebar and Delete act on it. A
pinned view sits in the sidebar under the pages with how many open work items
it lists now. **Display** sets the order (any column, either way, as a header's
click does; a query with words keeps the server's ranking until one is
chosen), the columns a row shows (id, type, state, priority, assignee,
sprint, area, tags, code, age, quiet, carried, children, remaining, changed,
created, parent), the density, how long finished work stays on a board, and highlight rules — a
query and a colour, the server answering which rows each matches — which mark
a row with a bar in that colour. Every choice is in the address, as
`order`, `fields`, `density`, `done` and `hl`, and in a saved view's `web`
part, which also takes a `matrix` layout, the field a board's or a matrix's
columns are by (`columns`), and `summary`; `order` is a column and a direction,
`age:asc`, a bare column reading in its natural direction, as the older
orders did. The query's filters show as chips under the query box; a chip's `×`
sets the text to the query the server says it leaves, so text and chips are
one filter and the page never takes a query apart.

### Today and Attention

**Today** (`/today`) is the landing page unless `[serve] landing` says
otherwise. *New to me* lists every open item assigned to me since I last
marked it seen, with who assigned it and when, read from the revisions feed;
nothing assigned before the board first ran here (`local_state`'s
`new_baseline`) counts, so the first run does not list everything I hold.
`Seen`, or any edit or comment on the item from the board, takes it out.
*Needs me* lists the reviews I owe, and my pull requests with changes asked
for or a failed build, each linking to the pull request. Over them is a row
of figures, each opening what it counts: in progress against the limit,
blocked, new to me, needs me, today's hours, and my work in the sprint by
stage. Beside them is the week: what I finished since Monday and my hours by
day. Under them is my open work in one table: blocked, in progress (the
longest-running first), this sprint not started, leftovers in past sprints,
work in no sprint, later sprints, and the Epics and Features I hold, the last
two folded; a section's name opens the same rows on Items.

**Attention** (`/attention`) is one list of what has slipped, each line a
work item or a person with a chip for each reason. Its summary is its filter:
a bar per reason and a chip per person, each narrowing the list (`reason`,
`person`), open, snoozed or acknowledged (`status`), grouped by person or by
reason (`group`). The reasons:

| Reason | When |
|---|---|
| Stuck | `is:stuck` |
| Quiet | In progress, quiet 5 working days or more |
| Never touched | `is:untouched`, assigned more than 3 working days ago |
| Carried | Open, carried through 2 sprints or more |
| Unplanned | Assigned to someone on the roster, open, in no sprint (Epics aside) |
| In sprint, unowned | In the current sprint, nobody on it |
| Blocked | `is:blocked` |
| Review waiting | A linked pull request open over 2 working days without its votes, or failing |
| Over limit | A person with more in progress than `wip_limit` |
| Idle | A person with nothing in progress |

An Epic, a Feature or an Initiative holds other work and has no age or quiet
of its own. `Ack` (`Shift-A`) acknowledges every reason on the line: it is
hidden for 3 working days and comes back if the reason still holds.
`Snooze` (`Shift-H` for 3 working days) hides it until a date, or until
something happens on the item, whichever comes first. An edit or a comment on
an item from anywhere on the board acknowledges every reason it is open for
and marks it seen: acting is acknowledging. The sidebar counts what is new on
Today and what is open on Attention.

The marks live in `local_marks`, beside `local_state` and `local_views`, in
tables no pull and no schema rebuild clears: every open creates them when they
are missing and leaves them alone otherwise. Nothing in them is sent to Azure
DevOps.

### Working on the page

```console
cd ui && vp install                   # once; @basis/ui comes from ~/dev/basis-ui-dist (ui/.pnpmfile.mjs)
vp dev                                # fixture mode: the answers in ui/fixtures/, no server
TICKET_TUI_SERVE_TOKEN=dev-token-0123456789 ticket-tui serve --allow-origin http://localhost:23756
BASIS_API_URL=http://127.0.0.1:8796/api VITE_TICKET_TUI_TOKEN=dev-token-0123456789 vp dev
vp run verify                         # every check of the page
vp build && cargo build --release     # embed the page
```

`@basis/ui` is not on a registry yet: `ui/package.json` pins its version, and
`ui/.pnpmfile.mjs` installs it from the tarballs basis-ui's `pack.sh` writes in
`~/dev/basis-ui-dist`; after a new tarball, run `vp install` again. `vp
install` points the repository's `core.hooksPath` at `ui/.vite-hooks/_`, whose
hook cannot run from the repository root; run `git config --unset
core.hooksPath` after it, and the page's checks by hand.

`ui/fixtures/` holds answers recorded from `serve` over a synthetic team
database, which fixture mode and the page's route tests answer from:
`python3 scripts/serve_fixtures.py` after `cargo build` records them again,
seeding for today since the server reads the real clock, then `vp check
--fix` in `ui/` formats them. `scripts/seed_team_db.py` makes that database on
its own — a manager and four developers in three areas, two-week sprints
around a given day (`--today`, today unless given), pull requests, every name
made up — for looking at the board: `--database team.sqlite3 serve
--no-sync`. Its revisions feed replays to each row: work is filed into the
backlog and moved into a sprint the morning it starts (a few a day or two
late), carried work moves on through each sprint it sat in, and finished work
finishes inside its sprint after a few working days or, now and then, weeks,
so the burn-up, the flow and the histograms have a history to draw.

### Sprint, Inbox and a person's page

**Sprint** opens on the current sprint, with a picker of every sprint between
arrows to the ones either side (`[` and `]`). Its first line gives the dates,
a meter of the working days gone, and "Trailing by N" when fewer are done
than an even pace over the working days would have by now; under it are links
to the sprint as a board, as a list, and on Team. The burn-up is drawn beside
two bars, state and scope, whose every part opens its list.
Scope is read from the revisions feed: planned is what was in the sprint at
the end of its first day, added what came in after, removed what was in it
then or since and is not now, carried what came from earlier sprints (once,
and two or more times: the forgotten-ticket signal for sprints). State counts
the work in it, in review being in progress with an active pull request, or
resolved. Each person's row has their counts, each opening that list narrowed to them
(`person`), a bar of their mix, and Remaining Work against their capacity for
the days left less their and the team's days off (a meter, coloured past it;
hours left alone once the sprint is over), in the server's order, never
ranked; unassigned work is the last row. Every number opens its list below,
tabs over one table that start on the sprint's work with no activity, the
open leftovers of earlier sprints one click away. Epics, Features and
Initiatives are left out. The classic sprint board is Items with
`iteration:@current`.

The burn-up is one point a working day from the start through today (or the
finish): the work items in the sprint at the end of that day, and how many of
them were done, read from the revisions feed by the rule the state counts
use, so a running sprint's last point is their total and their done. A sprint
that is over ends on its finish as it stood then, which can differ from today's
counts for work moved out or finished since.

**Inbox** is what changed since I last looked, one row per work item under
the day it changed, each change a piece — a state move as its states' dots, a
pull request, an assignment —, unread rows or all (`show`) and one kind of
change (`kind`), built
from the revisions feed and the pull requests the sync reads, so it fills
while no browser is open: state moves, assignments, sprint moves, comments,
pull requests opened, merged or abandoned. My own changes are left out, and
the list reaches back two weeks, or to the board's first run if later.
Choosing a row reads it, and a new change makes it unread again; the sidebar
counts the unread rows. `Shift-E` marks it done, until its next change;
`Shift-H` snoozes it to eight in the morning of the next working day;
`Shift-M` mutes it until a change assigns it to me. The marks are
`local_marks` of kinds `inbox-read`, `inbox-done`, `inbox-snooze` and
`inbox-mute`, with when in `until`.

**A person's page**, `/people/NAME`, is reached from their name anywhere:
figures for their work in progress against the limit, in review, their
sprint's remaining hours against capacity, quiet and blocked; their Attention
entries with Ack and Snooze; what changed on their work since the start of
the working day before (anybody's changes on their items, and theirs on any)
as a timeline; their week of hours as a chart; and the work they hold as a
list by stage or a board — the stand-up and 1:1 page, with arrows to the
person before and after on the roster.

A query value's `+` is a space, as a form writes one; a path segment's stays a
plus.

### Insights, the weekly digest, copy branch and start

**Insights** (`/insights`, `8`) is the team's flow on one page: cycle time's
percentiles, what is in progress, and last week's finished against the weeks
before, as figures; throughput, six weeks of finished beside started (or
created, `compare`); cycle time's histogram over the work the percentiles are
taken over, one bucket a working day from 0 to 30, the last holding 30 and
more, with the percentiles marked; a cumulative flow over the last 30 working
days — to do, doing (resolved too), and done, counting only what finished
from the window's first day so the band grows from there —; work in progress
by age against the same percentiles; the four exceptions — older than the
85th percentile, carried 2+, unowned in the sprint, quiet —; and open work by
area, type and sprint. Every figure, column and bar opens its work items on
Items. Epics, Features and Initiatives are left out of all of it. It counts
the team and never ranks a person. Sprint draws a burn-up, which Jacob asked
for on 2026-11-27 where the plan had left burndowns to Azure DevOps; there is
still no velocity chart. An older `/team?insights=true` link opens the page.

**Weekly digest**, a button on Today, is the week in Markdown to paste into a
message or mail, with a Copy button where the page may use the clipboard.
`ticket-tui digest [--week-of YYYY-MM-DD]` prints the same from the database
alone, without the hours, for a scheduled job to send.

**Copy branch and start** (`Shift-B`, the actions menu, the palette) assigns
the chosen item to me, moves it to in progress if it was still to do, and
copies its branch name, the one `ticket-tui link-branch` and the TUI's branch
picker would make. `u` undoes both.

### Building it at work

`cargo build --release` embeds whatever `ui/dist` holds; with no `ui/dist` the
binary serves the API and no page. To build the page where the binary is
built: Node and Vite+ (`vp`), basis-ui's packed tarballs in
`../basis-ui-dist/` beside the repo (basis-ui's `pack.sh` writes them, and
`ui/.pnpmfile.mjs` points there), then

```sh
cd ui && vp install && vp build && cd ..
git config --unset core.hooksPath   # vp install sets it, which breaks the Rust repo's commits
cargo build --release
```

## Database reference

The default database is `ticket-tui/tickets.sqlite3` under the platform data
directory:

- macOS: `~/Library/Application Support/ticket-tui/tickets.sqlite3`
- Linux: `$XDG_DATA_HOME/ticket-tui/tickets.sqlite3`, normally
  `~/.local/share/ticket-tui/tickets.sqlite3`

The `work_items` table stores these columns:

| Column | Meaning |
|---|---|
| `organization`, `project` | Azure DevOps location |
| `work_item_id`, `revision` | Work-item identity and revision |
| `work_item_type`, `title`, `state`, `reason` | Core work-item fields |
| `assigned_to`, `priority` | Ownership and priority |
| `area_path`, `iteration_path`, `tags` | Planning metadata |
| `description` | Detail content, rendered as plain text |
| `description_html` | The same field as Azure DevOps stores it |
| `acceptance_criteria` | `Microsoft.VSTS.Common.AcceptanceCriteria`, rendered as plain text |
| `acceptance_criteria_html` | The same field as Azure DevOps stores it |
| `created_at`, `changed_at` | UTC RFC 3339 timestamps |
| `web_url` | HTTPS browser URL for the work item |
| `details_rev` | Revision whose comments and history are stored, `0` for none |
| `planning` | JSON: `state_changed_at`, `activated_at`, `resolved_at`, `closed_at` (from `Microsoft.VSTS.Common.*Date`), `remaining_work`, `completed_work`, `original_estimate` (hundredths of an hour) and `stack_rank`, each left out when the process has no such field |

The primary key is `(organization, work_item_id)`. Tags use Azure DevOps-style
semicolon separation. The `work_item_relations`, `work_item_artifact_links`,
`work_item_comments`, and `work_item_history` tables hold the graph around each
work item: links to other work items and to the pull requests, commits and
builds it was worked on with, both from every pull, and comments and revision
history for every work item whose `details_rev` says they have been read. A work
item the project stops listing takes all four with it. The `sync_meta`
key/value table describes the sync itself rather than the work items, so a full
pull clears the other tables but leaves it alone. These keys live there, beside
the `classification_nodes_fetched_at` below:

| Key | Meaning |
|---|---|
| `me_display_name` | The signed-in display name that marks your own work items |
| `watermark_changed_at` | The greatest `System.ChangedDate` the last successful pull saw, as an RFC 3339 UTC timestamp |
| `organization`, `project` | Where the stored work items were pulled from |
| `sync_scope` | The extra WIQL condition that pull narrowed the project with, empty for a project pulled whole |
| `revisions_token` | Where the next read of the reporting-revisions feed starts |
| `team_capacity` | The configured teams' capacity for the sprint before the current one, the current one and the one after, as JSON: each sprint's path, dates and team days off, and each member's hours a day and days off |
| `pr_refresh_pending` | The pull requests whose work items, threads or build policy the last pull could not read in full, or passed over for its budget, as a JSON list of ids the next pull reads again |

The watermark is where the next incremental pull starts asking; a database
without one is pulled in full and left with one. The organization and project
are what a run resolving a different pair refuses to sync over, and the scope is
what a pull compares its own against: a scope that has moved forces one full
pull. Those three are written by every successful pull and only when they
change, so an idle project's pull still leaves the file untouched.

The `identities` table holds what the assignee picker offers beyond the people
the rows already name: `display_name`, the primary key, and `unique_name`, the
sign-in address a write is addressed to when one is known. It is filled from the
project's teams the first time that picker is opened in a run, and read back at
startup so the next run's picker is complete before any network call. Like
`sync_meta` it describes the project rather than its work items, so a pull
leaves it alone; it is rewritten whole when the teams are read.

The `classification_nodes` table holds what the iteration and area pickers
offer: `kind` (`area` or `iteration`), `path` — the value a work item's field
carries, such as `development\Sprint 1` — `depth`, the level the row is
indented to, `start_date` and `finish_date`, an iteration's schedule as RFC 3339
UTC timestamps or null, and `position`, the order the trees were flattened in,
keyed on `(kind, path)`. `sync_meta` carries `classification_nodes_fetched_at`
beside it, the RFC 3339 UTC time the trees were last read; a cache younger than
an hour is used as it stands rather than fetched again. Like `sync_meta` the
table describes the project's plan rather than its work items, so a pull leaves
it alone; both trees are rewritten whole when they are read, so a deleted sprint
stops being offered.

The `work_item_type_states` table holds what the state picker offers:
`work_item_type`, `name`, `category` (`Proposed`, `InProgress`, `Resolved`,
`Completed`, or `Removed`), and `position`, the order the process template lists
the state in, keyed on `(work_item_type, name)`. Like `sync_meta` it describes
the project's process rather than its work items, so a pull leaves it alone; a
type is rewritten whole when its states are fetched, so a retired state stops
being offered.

The `work_item_types` table holds what the new work item form's Type field
offers: `name`, the primary key, and `position`, the order the process listed
the type in. It is filled the first time a form is opened in a run and read back
at startup, so the next run's picker is complete before any network call, and it
holds only the types worth filing by hand — the disabled and hidden ones are
dropped on the way in. Like `sync_meta` it describes the project's process
rather than its work items, so a pull leaves it alone; it is rewritten whole
when the types are read, so a retired type stops being offered.

`work_item_revisions` holds the revisions feed: `work_item_id`, `revision`,
`changed_at`, `changed_by`, `state`, `assigned_to`, `iteration_path` and
`comment_count`, keyed on `(organization, work_item_id, revision)`, each the
field as it stood after that revision. A full pull leaves it alone, as it
leaves `sync_meta`, since the feed is read on from its token whatever the work
items do; it holds every work item the project revised in the window, in scope
or not, so one that moves into scope later already has its history.

The database carries `PRAGMA user_version = 20`. Because Azure DevOps is the
record of truth, there are no migrations: a database at any other version has
its tables dropped and recreated at startup, and a pull runs immediately to
refill it, whatever `--refresh` says. Deleting the file has the same effect. The
sync worker and background reloads instead open the database without touching
its schema and report the version mismatch, ending in `restart ticket-tui`, so a
running instance can never empty a database a newer build owns. The worker
checks the version again before every write, so an instance left running from
before a bump stops writing the moment a newer build has rebuilt the file —
its inserts name only the columns it knows, and a row it wrote would carry the
new ones empty. After upgrading the binary, restart any running ticket-tui.

An edited work item is written to Azure DevOps first and stored from the copy
that comes back, so these records only ever hold what the server accepted.
Parent and child links render as a family tree in the details pane, drawn as
the chain above, the rows beside, and the rows below: every ancestor up to the
root, one per line; the siblings at the current work item's own level, windowed
to three either side of it; and its direct children under it, capped at twenty.
A `… N more siblings` line closes the level when the window cut some, and a
`… N more children` line closes the children when the cap did; neither is a
cursor stop or a click target. Sibling subtrees and grandchildren are never
drawn — every row already carries how far its own children have got, and
selecting a row re-roots the tree on it. Click a family row, or press `Enter`
on the family cursor, to select that ticket in the table. Search covers ID,
title, assignee, state, type, area, iteration, and tags; it intentionally
excludes descriptions. Structured `field:value` tokens are parsed out of the
query first, and every word left over has to appear in a row literally for it
to match — the letters have to sit together, in order.

The application uses WAL mode and a busy timeout so external SQLite readers can
query the cache while the TUI is running.

`local_marks` (`subject`, `kind`, `reason`, `until`, `created_at`),
`local_state` (`key`, `value`) and `local_views` (`name`, `body`, `position`,
`updated_at`) are this machine's own: the web board's marks, its first run and
its saved views. The schema rebuild above drops every other table and leaves
these, which every open creates when they are missing.

`<database>.sync.lock` beside the file is held by whichever process pulls into
it; see [One process pulls](#one-process-pulls).

## Subcommands

A bare `ticket-tui` opens the TUI. Every subcommand does one thing and exits,
which is what lets an agent — or a script — read and change work items without
a terminal to drive. `--database`, `--org`, `--project`, `--code-project`,
`--team`, `--workspace`, `--refresh` and `--stale-days` apply to all of them and
may be written either side of the subcommand; the WIQL `--query` goes before
it. Every one of them falls back
to `config.toml`, so a shop that has edited that file writes none of them.

```console
ticket-tui sync [--full]
ticket-tui show <id> [--json]
ticket-tui list [--query '<filter>'] [--json]
ticket-tui edit <id> [--state S] [--assignee A] [--priority N] [--iteration I] [--area A] [--title T] [--tags a,b] [--description-file F] [--acceptance-criteria-file F]
ticket-tui comment <id> ["text" | -]
ticket-tui create --type Issue --title T [--parent ID] [--iteration I] [--assignee A] [--priority N] [--tags a,b]
ticket-tui repos list [--query '<filter>'] [--json]
ticket-tui repos show <name> [--json]
ticket-tui prs list [--query '<filter>'] [--json]
ticket-tui prs show <id> [--json]
ticket-tui prs vote <id> approve|suggest|wait|reject|none
ticket-tui prs complete <id> [--strategy squash|merge|rebase] [--keep-source] [--no-transition]
ticket-tui prs abandon <id>
ticket-tui prs autocomplete <id> on|off
ticket-tui prs link <id> <work-item>
ticket-tui prs comment <id> ["text" | -]
ticket-tui prs create --repo NAME --source BRANCH [--target BRANCH] --title T [--description-file F] --work-item ID... [--draft] [--json]
ticket-tui pipelines [--json]
ticket-tui runs list [--pipeline NAME] [--query '<filter>'] [--json]
ticket-tui runs show <id> [--json]
ticket-tui runs logs <id> [--job NAME | --task NAME] [--follow]
ticket-tui runs trigger <pipeline> --branch NAME [--follow]
ticket-tui runs cancel <id>
ticket-tui runs retry <id>
ticket-tui runs wait <id>
ticket-tui approvals list [--json]
ticket-tui approvals approve <id> [--comment TEXT]
ticket-tui approvals reject <id> [--comment TEXT]
ticket-tui status [--json]
ticket-tui teams
ticket-tui agent launch <id> [--repo NAME] [--herdr-workspace NAME] [--provider copilot|cursor] [--new] [--note TEXT] [--json]
ticket-tui agent prompt <id> [--repo NAME] [--note TEXT]
ticket-tui agent list [--json]
```

`sync` pulls and exits, printing what moved — `Synced 3 changes from
my-org/my-project`. It is incremental by default, starting from the watermark
the last pull left behind; `--full` replaces every stored work item, which is
also how a database is pointed at another project. A running TUI notices the
new rows through the same file watcher it uses for any other writer, within a
second. Anything that stopped the pull is an error and exits non-zero.

`show` and `list` read the database and never touch the network, so they work
without an Azure DevOps organization configured at all. `--query` takes the
TUI's own [filter grammar](#controls): `field:value` pairs narrow,
`assignee:@me` means whoever the last sync signed in as, and whatever is left
over has to appear literally, and orders the rows. Without a search term
the rows come back newest change first. `is:bookmarked` matches nothing out here:
bookmarks live in the TUI's session file, which a one-shot read does not open.
A `word:value` whose word names no field is searched for as text, as in the
TUI, and every `--query` in the CLI says so on stderr — ``note: `stat:` is not
a filter field; matched as text`` — so a typo does not pass for an empty answer.

```console
ticket-tui list --query 'state:doing assignee:@me' --json
```

`--json` prints one object per work item, with the fields under the names the
filter grammar uses — `id`, `organization`, `project`, `rev`, `type`, `title`,
`state`, `assignee`, `priority`, `area`, `iteration`, `tags`, `created`,
`changed`, `url` — and `show --json` adds `description`. An unset field is
`null`.

`edit`, `comment`, and `create` write over the same REST API the TUI writes
over, and store the copy Azure DevOps answers with straight into the database,
so a running TUI shows the change without a pull. They print the work item and
its new revision:

```console
$ ticket-tui edit 613 --state Doing --tags cli,agents
#613 rev 5: State → Doing, Tags → cli; agents
```

Every field named in one `edit` travels in one document, led by the revision the
database holds for that work item, so a work item somebody else moved on is
refused rather than overwritten — run `ticket-tui sync` and try again.
`--assignee` takes a display name, a sign-in address, or `@me`, and an empty
value takes the work item off whoever holds it; `--tags` replaces the tag list;
`--description-file` reads Markdown and writes the HTML Azure DevOps stores,
the same conversion the Actions menu's description editor makes.

`comment` takes its body as an argument or down a pipe, and `prs comment` the
same way. `-` reads standard input to end of file, which is also what leaving
the body out does when standard input is not a terminal; leaving it out **at** a
terminal is a usage error naming both forms rather than a wait for input nobody
is going to type.

```console
$ cargo test 2>&1 | tail -30 | ticket-tui comment 642 -
#642 comment 91 posted
```

A body that came down a pipe is program output, so it is posted as a fenced
code block — `<pre>` on a work item, a ` ``` ` fence on a pull-request thread,
which is what each API stores — and its columns line up in the portal and in
the TUI's own comment view. A body typed as an argument is a sentence and stays
plain text, as it always has. The trailing newline a pipe carries comes off; the
tabs a test runner lines its output up with do not. Over 64 kB the post stops
and says the size — `that is a log, not a comment: 212 kB. Pipe it through
tail` — because truncating silently would keep the half that does not matter.

`repos` and `prs` are the Repos and Pull requests tabs without the tab. Both
reads answer from the database and take the tab's own filter grammar —
`repos list --query 'local:dirty'`, `prs list --query 'reviewer:@me vote:none'`,
which is what the To review count counts. `repos` also reads the workspace, so
the Local column says what `git status` says; `prs list`, `pipelines` and
`status` read it too, the cheap way — one `git remote get-url` a directory —
because they are narrowed to the repositories with a verified clone there, as
the tabs are. That is the only thing any of these reads touches beyond SQLite,
and none of them fetches.

```console
$ ticket-tui prs list
!7  pr-checkout-smoke  Jacob Ragsdale  0/0  —          Checks test PR
!1  development        Jacob Ragsdale  1/1  succeeded  ado-cli PR smoke test
```

The columns are `!id repo author votes build title`, where votes counts the
reviewers who have approved out of those asked. `repos list` prints
`name branch prs pipelines local`. `prs show` adds the reviewers and their
votes, the work items it carries, the build and the discussion; `--json` prints
the same, with `list` leaving out the reviewers, work items, threads and
description the way `list` leaves out a work item's body.

The six writes go out over the same REST API the TUI uses and store the copy
Azure DevOps answers with, so a running TUI shows the change without a pull. A
completion carries the head commit the stored copy was read at, so a merge that
raced somebody else's push is refused rather than landing over it; a refusal
exits non-zero in Azure DevOps's own words. `prs vote` writes as whoever is
signed in — read once from Azure DevOps and kept in the database, since no
work-item endpoint ever reports it.

```console
$ ticket-tui prs vote 7 approve
!7 vote: approve
$ ticket-tui prs complete 7 --strategy squash
!7 completed
$ ticket-tui prs link 7 613
#613 linked to !7
```

`prs link` writes the artifact link on the work item, which is where Azure
DevOps keeps it, so it needs the project GUID the last pull recorded: a
database that has never synced is told to sync rather than sent a URL with a
hole in it.

`prs create` opens a pull request for one or more work items and is safe to
run again. It looks for an active pull request from the same source into the
same target in that repository first: none, and one is opened with the title,
description file, draft state and `workItemRefs` it was given; one, and that
one is kept exactly as it is — its title, description and draft state are not
rewritten — and only the work-item links it lacks are added, the way `prs
link` adds one; two, and it refuses to guess between them. Azure DevOps does
not promise that a pull request and the links it was created with land
together, so after either path the pull request's own work-item list is read
back, whatever is missing is written on the work item, and the list is read
once more. What is still missing is printed and the command exits 1 naming
the pull request, so a retry repairs links rather than opening another. The
copy Azure DevOps answered with is stored, so a running TUI's Pull requests
tab shows it at once; the work item's own Related section follows at the
next pull.

```console
$ ticket-tui prs create --repo payments-api --source 715-fix-duplicate-imports \
    --target main --title "Fix duplicate imports" --description-file pr.md \
    --work-item 715 --draft
!42 created: https://dev.azure.com/org/Fiquants/_git/payments-api/pullrequest/42 (draft)
linked #715
```

`--json` prints `{id, url, repo, source, target, status, is_draft, created,
work_items, missing_links}`; `created` says whether this run opened it.

`pipelines` and `runs list` read the database; everything else under `runs` and
`approvals` reads or writes Azure DevOps, because a timeline, a log and a run's
own progress are not things a pull stores. `runs list` takes `--pipeline` and
the tab's run grammar (`status:`, `result:`, `branch:`, `by:`, `reason:`).
`runs show` prints the header and the timeline as a tree, with the same glyphs
the tab draws.

```console
$ ticket-tui runs show 4
✓ run 4 · succeeded · 20260516.2
ado-helper-smoke on main
…
Timeline
  ✓ __default  1m 00s
    ✓ Job  1m 00s
      ✓ Wait briefly  59s
```

`runs logs` prints one node's log — `--job` names a job and `--task` a task, so
a stage sharing its job's name is passed over, and with neither it takes the
deepest node still running, which is what the tab's log pane shows. `--follow`
keeps printing as the node writes, at the watcher's own cadence and honouring
the same throttling, and returns when the node finishes; a node that finished
without writing a log is said rather than waited on.

The blocking pair is what an agent wants: `runs trigger <pipeline> --branch main
--follow` starts a build, tails its log, and exits when it stops; `runs wait
<id>` just waits. Both exit with the result rather than making you parse
anything — **0** succeeded, **1** failed, **2** canceled, **3** partially
succeeded — so a script can branch on `$?`. A read Azure DevOps turns away to
shed load is waited out for as long as it asks rather than reported, so a
throttled poll never reads as a failed run.

```console
$ ticket-tui runs trigger 'ticket-tui CI' --branch main --follow
run 51 queued: ticket-tui CI on main
…
run 51 succeeded · 20260829.4
```

`create` adds a work item of any type the process template offers, and
`--parent` links it under an existing one. A refusal prints what Azure DevOps
said and exits 1.

### `digest`: the week in Markdown

`ticket-tui digest` prints this week's digest — what finished, started, was
added to the current sprint after it began, is open past the 85th percentile
of cycle time, and has been carried two sprints or more — as Markdown, read
from the database alone. `--week-of 2026-11-17` digests the week holding that
day. The web board's digest adds the short days of hours from the time
system.

### `status`: the tab badges outside the app

`ticket-tui status` prints the numbers the [tab bar](#tabs) badges as one line,
with no ANSI in it, for a herdr status bar or a shell prompt that wants the
same glance without switching panes. It answers from SQLite and one `git remote
get-url` per clone in the workspace — no network, no `az` — in a few
milliseconds, so a prompt can call it every time it draws. The pull request and
run figures are narrowed to the repositories with a verified clone, as the tabs
they mirror are.

```console
$ ticket-tui status
doing 4 · stale 2 · review 3 · rejected 1 · ◐1 · failed 1 · synced 14m ago
```

Segments are left out when they are zero, and the glyphs and the ` · `
separator are the tab bar's and the status bar's, so there is one vocabulary
rather than two:

- `doing` — work items in the `InProgress` category assigned to the signed-in
  name the database holds, and `stale` those of yours untouched past
  `--stale-days`, resolved the way the TUI resolves it: the flag, then
  `TICKET_TUI_STALE_DAYS`, then the session file, then 14. With no signed-in
  name nothing is anybody's and both are zero.
- `review` — `reviewer:@me vote:none status:active`, the same number the Pull
  requests tab badges, counted by the same function; `rejected` — open pull
  requests you raised that somebody has voted `✗` on.
- `◐N` — runs going, the Pipelines tab's own badge arithmetic; `failed N` —
  runs that finished failed in the last 24 hours.
- `synced Nm ago` — only once the rows are older than twice the refresh
  interval (`--refresh`, then `TICKET_TUI_REFRESH`, then 60), so a stale number
  says that it is stale and a current one says nothing at all.

Nothing to say prints nothing and exits 0, so a prompt stays clean. `--json`
prints one object with every figure under its own name and the zeros left in,
plus `synced_at` and `context`:

```console
$ ticket-tui status --json
{"context":"live","doing":4,"failed_runs":1,"live_runs":1,"rejected":1,"review":3,"stale":2,"synced_at":"2026-08-31T11:46:00Z"}
```

`context` is `live` when a context file is there and the process that wrote it
is still up, `stale` when the file was left behind by a run that is gone, and
`absent` when there is no file. Liveness is `/proc/<pid>` on Linux and one
`ps -p` on macOS, and only when a context file exists at all.

`synced_at` is when the stored rows last moved, read off the database and its
write-ahead log rather than from a stamp of its own: a pull that finds nothing
deliberately writes nothing, which is what keeps every other reader from
reloading for no reason, so this is the age of the data rather than the age of
the last attempt.

The counts the tab bar also shows are computed in one place — `awaiting_review`
and `live_runs` in `model.rs`, which the Pull requests and Pipelines badges call
too, so the line and the bar cannot drift apart; `rejected_of_mine` and
`runs_failed_since` sit beside them and are the status line's alone, since no
tab badges those two.

## Working a ticket with an agent in Herdr

`w` on a work item puts a coding CLI — Copilot or Cursor — in a Herdr pane, in
that work item's repository, with the ticket already in front of it, and the
conversation is then the CLI's own. ticket-tui owns the ticket and repository
context, the routing of repositories into Herdr workspaces, the launch and the
way back to it, the handoff files and the portable workflow skill, and `prs
create`; Herdr owns the terminals, the tabs and the panes; the agent's CLI
owns the chat. There is no chat pane, transcript, queue or dashboard here.

### Topology

Herdr workspaces are the user's own groupings — `Payments`, `Reporting` —
each holding one tab per repository, and each agent in a pane of its
repository's tab. A second agent on the same repository goes in a pane split
to the right of the last one; a plain shell pane already in the tab, with
nothing in its foreground, is taken instead of splitting. Workspaces and tabs
are made only when a launch first needs them, so a `config.toml` naming fifty
repositories opens nothing until `w` is pressed. Tabs are named for
repositories; the pane and the agent carry the ticket: the pane is labelled
`Copilot · #715` and the agent is `wi-715` (`wi-715-2` when that name is
taken).

### The flow behind `w`

1. The repository: the one the work item's links name — a Branch link first,
   then a pull request, then a commit. None or several, and a picker asks.
2. The Herdr workspace: what `[[herdr.workspaces]]` routes the repository
   to, else `herdr.unmapped_workspace`, else a picker over the configured
   and live workspace names, where a typed name makes a new one. `Enter`
   uses the answer once; `Ctrl-S` uses it and writes the routing into
   `config.toml`, adding the repository to that workspace's `repos` list — or
   a new `[[herdr.workspaces]]` block — and leaving every other line and
   comment as it was.
3. The provider: `[agents] default`, or a picker for **Start another agent
   session**, which is the explicit way to put a second agent on a work item
   that already has one. `w` itself becomes **Return to agent** while one is
   live, so repeated presses never make duplicates.
4. The checkout, on the agent thread: the clone the Repos tab's scan claims
   for the repository, or the path `[herdr.paths]` names. A repository with
   no clone is cloned into the workspace under its own name first, where
   `C` on the Repos tab would put it. By default (`[agents] checkout =
   "worktree"`) the agent gets a git worktree of its own under
   `<clone>/../.worktrees/<repo>/<branch>`, for the branch the work item is
   linked to, else the open pull request's source, else `{id}-{slug}` from
   the title: a worktree already on that branch is reused (the clone itself
   included), a branch on origin is tracked, a branch nowhere is made from
   the default branch, and a *linked* branch that is nowhere is a refusal
   rather than a competing branch of the same name. Nothing is reset,
   cleaned, deleted or pushed. `checkout = "shared"` works in the clone as
   it stands and refuses a second managed session in it. Before the prompt
   has been seen the checkout is only *named* — the worktree already on the
   branch, else the path one would be added at, by the same decision — so
   closing the prompt leaves nothing behind.
5. The handoff: `context.md` under `<database dir>/handoffs/<org>-<id>/`
   with the ticket in full (identity, URL, revision, title, description and
   acceptance criteria as Markdown, parent and children, its own comments,
   its links), the repository and checkout, the workflow and checkout policy,
   the exact `ticket-tui --database … --org … --project … --code-project …`
   invocation and the binary's path, and the user's note when there is one;
   beside it the workflow skill, written from the copy embedded in the
   binary, and `prompt.md`, the prompt exactly as sent. Never inside a
   repository.
6. The prompt, on screen: the thread hands the prompt back and it opens in
   the prompt editor, a modal over the work items tab, as it will be sent —
   the skill's slash command `/ticket-agent-workflow` on the first line,
   then the ticket, the checkout, the two files to read, and the ask for
   discussion before implementation. It is edited in place: `Enter` a
   newline, the wheel or `↑`/`↓`/`PgUp`/`PgDn` through a long one, a click
   placing the caret, a paste keeping its lines, `Ctrl-U` clearing,
   `Ctrl-R` putting the generated text back. The title says `· edited` while
   the text differs from what ticket-tui wrote. `Ctrl-S` (or **Launch**)
   sends exactly what is shown; `Esc` (or **Close**) keeps an edited prompt
   as a draft for this run, which the next `w` on the same work item and
   repository opens on. An empty prompt is refused with the editor left
   open. Nothing is launched, and no worktree is made, until `Ctrl-S`.
7. Herdr: the checkout made for real; workspace, tab and pane found by the
   ids of an earlier session for the same repository or by label, else
   made; `agent start <name> --kind <provider> --pane <id> [-- args]`;
   `agent prompt` with the prompt as one argv element — the ticket's text
   goes through no shell; then `agent focus`.

Each stage is written to `<database>.agents.json` before the next begins,
with the ids Herdr answered with. A launch that stops part way says which
stage failed; `w` again opens the prompt editor on the text that was sent —
the draft kept in memory, else the unsent prompt the half-made session holds
— and `Ctrl-S` carries on from what was made: the same workspace, tab and
pane, the agent started only if it was not, the prompt sent only if it was
not. Before anything remembered is reused it is checked against Herdr
from the outside in, so a closed tab is remade without a second workspace,
and a pane since taken by something else is left alone. **Return to agent**
checks the pane still hosts an agent of the recorded kind and name before
focusing it; one that does not is forgotten and said to be gone, never
claimed as recovered. A Herdr that does not answer is an error, not a stale
session.

`w` outside a Herdr pane says so and stops; **Copy agent prompt** writes the
handoff, opens the same editor with **Copy** on its button, and `Ctrl-S` puts
the prompt as edited on the clipboard for a terminal already open; it needs
no Herdr. `ticket-tui agent launch <id>` is the same launch from a shell
inside a Herdr pane, `agent prompt <id>` prints the prompt, and `agent list`
prints the sessions on file.

### The workflow skill

`.agents/skills/ticket-agent-workflow/SKILL.md` is portable: it names none of
this repository's own conventions. Its `name:` is the slash command every
prompt opens with, `/ticket-agent-workflow`, for an agent that has the skill
installed under that name; the path to the copy in the handoff stays on the
next lines for one that does not. It asks the agent to read the handoff and
the ticket live, read the repository's own agent instructions, inspect the
code, refine the problem, scope and acceptance criteria with the user, save
the agreed ticket text with `edit --description-file` and
`--acceptance-criteria-file` before implementing, handle a refused write by
syncing and reconciling, implement only when told, verify the way the
repository verifies, push and open a linked draft pull request with `prs
create`, comment a summary on the ticket, and stop there — the pull request
is a draft awaiting a person, and the ticket's state is the person's. The
refinement-first rule is a conversational agreement, not an enforced
boundary; no permission-bypass flag is set on the agent's behalf.

## Live agent context

While ticket-tui is running, it atomically publishes a compact JSON snapshot
beside the cache. For `tickets.sqlite3`, the file is `tickets.context.json`.
This is the supported interface for an LLM agent to understand the current view
without scraping terminal cells or causing SQLite reloads; the
[subcommands](#subcommands) above are how one acts on what it reads.

Schema 4 describes the whole workspace rather than one tab. At the top level:
the cache path, the signed-in display name that marks your own work items, the
process ID and last-change timestamp, a `sync` block, the `pending_edits` not
yet answered, and `active_tab` — `work_items`, `repos`, `pull_requests` or
`pipelines`. Under those, one block per tab, **all of them filled whether or not
the tab is showing**, so an agent asked about a pull request need not ask the
user to press `3`:

- `work_items` — everything schema 2 kept at the top level, unchanged and one
  level down: the selected ticket, the rows in the viewport with the
  matching and total counts and whether finished work is off the table, the
  complete query with its search text and parsed filters, and the sort order,
  named view, mode, focused pane, family cursor and details scroll. The selected
  ticket also carries `related`, its artifact links.
- `repos` — the rows on the table and the selected one, each with its default
  branch, its pull-request and pipeline counts, its `build` — the worst of its
  pipelines' last runs, as `run_id`, `build_number`, `status` and `result`, or
  `null` while none of them has run — and the clone on this machine (path,
  branch, dirty, ahead, behind, and what git is doing to it), plus the
  `workspace` they live in.
- `pull_requests` — the queue and the selected request with its reviewers and
  their votes, the work items it carries, its build, whether auto-complete is
  set and how many threads are unresolved, plus `to_review_count` and whether
  closed ones are shown. Every row carries `my_vote`.
- `pipelines` — the `level` (`pipelines` or `runs`), the selected pipeline and
  run — the run with its stages, each stage's state and result — the log being
  tailed (`run_id`, `log_id`, `node`, `line_count`, `following`), how many runs
  are going, which are watched, and how many approvals are pending.
- Every tab block also carries `follow`: where `g` would go from the row
  under that tab's cursor, written the way a jump is stored — `{"kind":
  "pull-request", "at": {"repo": "ticket-tui", "id": 812}}` — or `null` when
  the row points nowhere.

Schema 2 consumers read the work-item fields at the top level and will find them
under `work_items` instead. Schema 4 dropped the `aks`, `acr`, `key_vault`,
`arm` and `environments` blocks schema 3 had carried; adding a block, or a field
to one, is additive and leaves the version where it is, and a reader should
ignore fields it does not know rather than refuse them.

The file is replaced after meaningful rendered-state changes and removed on a
clean exit. A crash or forced termination can leave a stale file, so consumers
must check its process ID and treat stale data as the last observed view.

This repository includes the `ticket-tui-context` agent skill and a compact
reader:

```console
uv run .agents/skills/ticket-tui-context/scripts/read_context.py
```

Pass `--database PATH` for a custom cache, `--json` for the exact snapshot,
or `--details` to join the selected ticket to its full SQLite records. See the
skill's [context schema reference](.agents/skills/ticket-tui-context/references/context-schema.md)
for field-level semantics.

## Roadmap

Planned work is tracked as work items in the same Azure DevOps project
ticket-tui is pointed at, so the tool browses its own backlog. Sync the
database and read it there for the current list; `HANDOFF.md` names where the
last round of work stopped.

## Develop and verify

Run the same checks used by CI:

```console
cargo fmt --all -- --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --all-targets
cargo build --release
```

CI exercises these checks on current Linux runners. The web board's page has
its own, run in `ui/` as [Working on the page](#working-on-the-page) says:
`vp run verify`, and `vp build` before a release build so the binary embeds
it.

The dogfood project is small, so a database the size of a real one is made
rather than pulled: `scripts/seed_large_db.py bench.sqlite3` fills a file with
about 35,000 work items in a four-level hierarchy, every row in the
organization `bench`, which a running ticket-tui refuses to sync over. Open it
with `--database bench.sqlite3 --refresh 0`. `TICKET_TUI_TRACE=<file>` appends
one line for every drawn frame and every event-loop turn slower than 30 ms —
how long the polls, the draw, the context publish and the input handling took
— which is how a slow machine says where its time goes.

The renderer tests assert through the theme's tokens rather than through
colour names, so the suite is run again in each palette that changes what a
token holds:

```console
NO_COLOR=1 cargo test --all-targets
TICKET_TUI_THEME=terminal-light cargo test --all-targets
TICKET_TUI_THEME=mono cargo test --all-targets
```

`Theme::from_env` reads both variables, so a run under one of them paints in
that palette from end to end — which is what makes the matrix worth running:
a colour that reads on one ground and vanishes on another fails there rather
than on somebody's screen.
