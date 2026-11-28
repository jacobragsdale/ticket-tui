# Plan: a web board for ticket-tui

Status: phases 0 to 8 built, 2026-11-24 to 2026-11-27, and the page redesigned
on 2026-11-27 (phase 9); the table under
[Status](#status) says what each holds and what is unverified, and is updated
in the same commit as the work. The research behind it is
`~/dev/reports/Issue tracker views and features.md` (16 trackers and a dozen
manager, flow and time tools), with notes in
`~/dev/research_notes/Issue tracker views and features/`.

## Goal

`ticket-tui serve` opens a web board over the database ticket-tui already keeps.
It is for one person, an engineering manager with four developers working in
three area paths of one Azure DevOps project. It has to do four things the Azure
Boards pages do badly:

1. Stop tickets being assigned and forgotten, his own and the team's.
2. Answer every click and keystroke at once.
3. Make a custom filter or view a matter of seconds.
4. Show what is in progress, and who is short of 8 logged hours, at a glance.

The TUI stays as it is. Both read the same database, speak the same query
language and share saved views.

## What the research changed

- **No product covers this.** Each has a piece: Linear the speed, keys and
  views; Shortcut the row-per-person page and card aging; Jira the "stuck" rule;
  Tempo and YouTrack the hours grid. None joins item age, quiet days, sprint
  carry-over and hours by person, because each lacks history, or time data, or
  is scoped to one team. The local mirror can.
- **Signals go on the item.** The stale-work features people defend (Shortcut
  and Trello aging, Jira's dots, Plane's badge) mark the card where it sits.
  The ones people ignore live in a report. Every signal here shows on the card
  first and is a filter or a queue second.
- **A queue must clear itself.** GitLab's to-dos close when you act on the
  item, and Linear's snooze wakes on a date or on new activity, whichever comes
  first. Without both, an attention list becomes a second inbox to clean.
- **Hours are the emptiest row in the comparison.** Only YouTrack flags a short
  day natively, and Jira only through Tempo. The pattern that works is "suggest,
  then confirm".
- **Private, exceptions first, no scores.** Every source on per-person metrics
  warns they get gamed and cost trust. The board lists items that need a
  conversation; it never ranks people.
- **"Vercel Board"** is real (launched 2026-11-18) but is a message board for
  coding agents, not a tracker. Linear is the reference for look and feel.

## Principles

1. **Local and instant.** Every interaction under 100 ms, no spinners, no
   skeletons. Reads never touch Azure DevOps.
2. **Decorate, don't hide.** Age and quiet show on the card in every view.
3. **One view object.** Every screen is the same rows under a filter plus
   display options. A screen is a saved view with a fixed layout.
4. **Acting is acknowledging.** Changing or commenting on an item clears it
   from the queues it was in.
5. **One grammar, in Rust.** The web, the TUI and the CLI parse the same query
   text, so a saved view means the same thing in all three.
6. **Azure DevOps owns the truth.** Fields, states, order and history are its
   own. What is only mine (acknowledged, snoozed, seen) stays local and is
   never written back.

## Screens

The shell is a sidebar, a top bar and a main area, with a detail panel that
opens on the right.

```
┌──────────────┬─────────────────────────────────────────────────────────────────┐
│ ticket-tui   │ / assignee:@me state:@open          [All areas ▾]  ● Synced 12s │
│              ├─────────────────────────────────────────────────────────────────┤
│ Today      3 │                                                                 │
│ Team         │                                                                 │
│ Attention  7 │                        (the screen)                             │
│ Sprint       │                                                                 │
│ Hours     6/8│                                                                 │
│ Items        │                                                                 │
│ Inbox     12 │                                                                 │
│ ──────────── │                                                                 │
│ Pinned views │                                                                 │
│  Blocked   2 │                                                                 │
│  QA ready  5 │                                                                 │
│  No parent 9 │                                                                 │
└──────────────┴─────────────────────────────────────────────────────────────────┘
```

- The **area switch** (All, or one of the three) applies to every screen at
  once. This replaces three team-scoped boards.
- Sidebar counts are live. A count is the number of items that need something,
  never a total.
- The query box is on every screen and narrows whatever is showing.

### 1. Today (the landing page)

My own work, in the order I should look at it.

```
 Today · Tue 24 Nov · Sprint 18, 3 working days left          Hours today  6 / 8  [Fill]
┌ New to me (2) ────────────────────────────┐ ┌ Needs me ──────────────────────────┐
│ 73211 Add retry to settlement job   P1    │ │ !812 wants your review       2d    │
│       assigned by Dana · 3h ago  [Seen]   │ │ !807 changes requested on yours    │
│ 73190 Fix duplicate imports         P2    │ │ 73104 pipeline failed on main      │
└───────────────────────────────────────────┘ └────────────────────────────────────┘
 Blocked (1)
   73120 Vendor feed schema change     Blocked 4d · waiting on Dana
 In progress (3)                                              age   quiet   code
   73098 Rework position loader        P1  Sprint 18          ▇ 6d    1d   PR open ✓✓·
   73131 Apple Pay in checkout         P2  Sprint 18          ▅ 3d    0d   branch
   73002 Migrate pricing cache         P2  Sprint 16 ⟲2       █ 14d   6d   none
 This sprint, not started (4)
 No sprint (5)                                         ← where forgotten work hides
 Backlog (12, collapsed)
```

- **New to me** is the landing zone: every item assigned to me since I last
  marked it seen, with who assigned it. `Seen` (or any edit) moves it down into
  its section. Nothing is assigned to me without passing through here.
- **Needs me** is the code side: reviews I owe, my pull requests with changes
  requested or a failed build, runs waiting on my approval. ticket-tui already
  syncs all of these.
- Sections follow Linear's Focus order, adapted: blocked, in progress (started
  first, oldest first), this sprint not started, other active, no sprint,
  backlog. A section shows only when it holds something.
- **No sprint** is always visible when non-empty. Undated work is where
  assigned-and-forgotten lives.
- `⟲2` is the number of sprints an open item has been carried through.
- **Hours today** shows logged against 8 and opens the fill dialog (screen 6).

### 2. Team (the people board)

One row per person, the four developers and me. The whole team on one screen.

```
 Team · All areas                     [Sprint 18 ▾]  [x] hide done  [ ] hide empty people
              To do              Doing                          In review        Done (3d)
┌ Avery ────┬──────────────────┬──────────────────────────────┬────────────────┬──────────┐
│ WIP 2/2   │ 73140 Feed alerts│ 73098 Position loader  ▇6d   │ 73055 ✓✓· 2d   │ 73012    │
│ 8/8 h     │ 73141 Index pass │ 73131 Apple Pay        ▅3d   │                │ 73020    │
├ Blake ────┼──────────────────┼──────────────────────────────┼────────────────┼──────────┤
│ WIP 4/2 ! │ 73150 …          │ 73002 Pricing cache  █14d ⟲2 │ 73061 ✗ 5d     │          │
│ 5/8 h     │                  │ 73077 Ladder report  ▇ 7d    │                │          │
│ 2 quiet   │                  │ 73090 …              ▂ 1d    │                │          │
│           │                  │ ┄ on hold ┄                  │                │          │
│           │                  │ 73120 Vendor feed  Blocked 4d│                │          │
├ Casey ────┼──────────────────┼──────────────────────────────┼────────────────┼──────────┤
│ WIP 0/2   │ 73160 …          │        (nothing in progress) │                │ 73033    │
│ 0/8 h     │                  │                              │                │          │
└───────────┴──────────────────┴──────────────────────────────┴────────────────┴──────────┘
```

- **Columns are state categories**, not one team's board columns, so the three
  areas line up whatever their process calls its states. In review is derived:
  an item in progress with an active pull request linked.
- **Row header:** in-progress count against a soft limit (default 2, never
  enforced, only coloured), today's hours against 8, and how many of the
  person's cards have gone quiet.
- **Blocked work stays in its column**, in an on-hold strip at the bottom of
  Doing, so it is seen beside the active work.
- **Done** shows the last N days (default 3) and can be hidden.
- A person with nothing in progress is shown, not hidden: an empty Doing cell
  is a signal too.
- Dragging a card across columns changes its state, across rows its assignee.
  Both show an undo toast. The single keys do the same without the mouse.
- Clicking a name opens the person page (screen 8).

### The card

The same card is used on every board, and the same signals appear as columns in
every list.

```
┌────────────────────────────────────────┐
│ 73002  Bug · P2            ▇ 14d  ⟲2   │   age bar and days, carried count
│ Migrate pricing cache to the new store │
│ quiet 6d   PR ✗   3/5   [Blocked]      │   quiet days, code state, children done, tags
└────────────────────────────────────────┘
```

- **Age** is working days since the item first went into progress. The bar is
  coloured by band (see Signals).
- **Quiet** is working days since anything meaningful happened. At 5 the whole
  card fades. Cards not started, or done, never fade.
- **Code** is one chip: none, branch, draft PR, PR open with reviewer votes,
  build failing, merged.
- Density has two settings. Compact is the first line only.

### 3. Attention (needs a conversation)

One computed list of the items that have slipped, each with the reason. This is
the screen that answers "what have we forgotten?".

```
 Attention · 7 open · grouped by person                    A ack   H snooze   Space peek
 Blake (3)
   █ 73002 Migrate pricing cache      Stuck 14d (past 85%) · Carried 2 sprints
   ▇ 73077 Ladder report              Quiet 6 working days
     73061 Fix ladder rounding        PR failing 5d
 Casey (2)
     73160 Add audit columns          Assigned 9d ago, never touched
     —                                Nothing in progress
 Me (2)
     73190 Fix duplicate imports      Assigned 6d ago, never touched
   ▇ 73055 Curve export               In review 5d, 0 of 2 votes
 Snoozed (4, collapsed)   Acknowledged this week (9, collapsed)
```

The rules, each a line of the query language so it can be read and changed:

| Reason | Rule |
|---|---|
| Stuck | Age past the 85th percentile of finished work, or over 5 working days while history is thin |
| Quiet | In progress, 5 or more working days with no meaningful event |
| Never touched | Assigned more than 3 working days ago, no event by the assignee since |
| Carried | Open and carried through 2 or more sprints |
| Unplanned | Assigned to the team, open, in no sprint |
| In sprint, unowned | In the current sprint with no assignee |
| Blocked | Carries the blocked tag |
| Review waiting | A linked pull request open over 2 days without the votes it needs, or failing |
| Over limit | A person with more in progress than the soft limit |
| Idle | A person with nothing in progress |

The verbs:

- **`A` acknowledge:** I have seen this and talked about it. The item leaves the
  list and comes back only if the same reason still holds after a review
  interval (default 3 working days).
- **`H` snooze:** hide until a date, or until something happens on the item,
  whichever comes first.
- **Acting clears it.** A comment, a state change or a reassignment made from
  here removes the row; no second step.
- **Walk one person.** A command on a person's group opens their items one at
  a time, list on the left and detail on the right, for a 1:1.

### 4. Sprint

The current sprint, with arrows to the ones either side.

```
 Sprint 18 · 16–27 Nov · 3 working days left · Trailing by 4
 Scope      Planned 21   Added after start 5   Carried over 4   Carried 2+ 2   Removed 1
 State      To do 9      Doing 8      In review 3      Done 11 (35%)
 ┌ By person ───────────────────────────────────────────────────────────────────────────┐
 │           To do  Doing  Review  Done   Remaining   Capacity                           │
 │ Avery       2      2      1      4       11 h        24 h     ▇▇▇▇▁▁▁▁                │
 │ Blake       3      4      1      2       38 h        24 h     ▇▇▇▇▇▇▇▇▇▇▇ over        │
 │ Unassigned  2      0      0      0                                                    │
 └──────────────────────────────────────────────────────────────────────────────────────┘
 In the sprint, no activity (3)        Leftovers from earlier sprints (6)
```

- Every number filters the list below it when clicked.
- Scope separates what was planned from what was added after the start and
  what was carried in. Carried 2+ is the forgotten-ticket signal for sprints.
- Remaining is Azure DevOps Remaining Work, not the original estimate, set
  against the team capacity ADO holds.
- The classic sprint board is the Items screen with `iteration:@current`.

### 5. Items (any list or board)

The general screen: a filter, display options and the rows.

```
 / state:@open area:Payments quiet:>3                                  ● unsaved  [Save ▾]
 [State: open ×] [Area: Payments ×] [Quiet: > 3d ×] [+]        Layout [List|Board|Grid]
 Group [Assignee ▾]  Sub-group [None ▾]  Order [Age ▾]  Fields [▾]  Done within [3d ▾]
 ────────────────────────────────────────────────────────────────────────────────────────
 Blake (4 · 38 h remaining)
   73002  Migrate pricing cache      Doing   P2  ▇14d  quiet 6d  ⟲2  PR ✗
   …
```

- **Text and chips are one filter.** Typing changes the chips; clicking a chip
  rewrites the text. Each field offers its values with live counts.
- **Display options** are layout, group, sub-group (swimlanes on a board),
  order, visible fields, density, and how long finished items stay.
- **A view stores all of it.** A dot marks unsaved changes, with Save, Save as
  and Revert. A tweak costs nothing until it is saved.
- The filter is in the URL, so a view can be bookmarked or pasted.
- A new item made under a filter takes the filter's values.
- Pinned views sit in the sidebar with counts.
- Layouts: List (grouped rows), Board (columns by any grouping, cards as above)
  and Grid (the parallax grid, for the whole mirror with pivoting).
- **Highlight rules:** a view can colour rows by a query, such as amber for
  `quiet:>3`.

### 6. Hours

Two tabs over the time interface (see "The time interface").

```
 My week · 23–27 Nov                             [Copy yesterday]  [Accept day]  [Accept week]
                          Mon    Tue    Wed    Thu    Fri
 73098 Position loader     5      4     ·3·                       ·n· = proposed, not logged
 73131 Apple Pay           3      2     ·4·
 73055 Curve export               2     ·1·
 Time off
 ──────────────────────────────────────────────────
 Day total                8 ✓    8 ✓   ·8·     0      0
```

```
 Team · last 10 working days
            Mon Tue Wed Thu Fri │ Mon Tue Wed Thu Fri
 Avery       8   8   8   8   8  │  8   8   ·   ·   ·
 Blake       8   6   8   0   8  │  8   5   ·   ·   ·        short = amber, missing = red
 Casey       8   8  off  8   8  │  8   0   ·   ·   ·
```

- **Proposed entries** come from what the mirror knows about the day: tickets
  that were in progress, pull requests opened, commits and reviews, weighted in
  that order, split and rounded to the configured block so the day sums to
  exactly 8.
- Accept one cell, a day or the week. Nothing is logged without a click.
- The team grid shows everyone, including a person with nothing logged. Days
  off count as zero required.
- Clicking a cell lists that day's entries by ticket.
- If the real time system cannot be read back for other people, the team tab
  says so and shows proposed hours in grey. It never shows red on a guess.

### 7. Inbox

What changed since I last looked, one row per ticket.

```
 73098 Position loader     Avery: To do → Doing · 2 comments · PR opened         2h
 73120 Vendor feed         Dana: tagged Blocked · "waiting on schema from…"      5h
```

- Built from history as the sync runs, so it fills while the browser is shut.
- My own changes are left out. A new change makes a row unread again.
- `E` done, `H` snooze, `M` mute until I am mentioned.

### 8. Person page

Reached from a name on Team. One developer on one page: their row of the
board, their attention items, what changed since yesterday (state moves, pull
requests, failed builds, hours), and their week of hours. This is the stand-up
and 1:1 page.

### 9. Detail panel and page

`Space` opens the panel beside the list, and moving through the list retargets
it. `Enter` opens the full page.

- Fields edit in place: title, state, assignee, priority, iteration, area,
  tags, remaining work.
- Description, acceptance criteria, comments with a composer, family tree.
- **Transitions:** every state the item has been in and how long it spent
  there.
- **Development:** branches and pull requests with status, votes and build
  result.
- **Activity:** a dot per day something happened, so empty days stand out.
- Time logged against the item.

### Keys

One grammar on every screen. Where ticket-tui already binds a key, the web
keeps it.

| Key | Does |
|---|---|
| `j` `k`, arrows | Move (as the TUI) |
| `1`–`7` | Today, Team, Attention, Sprint, Hours, Items, Inbox (the TUI's digits switch its tabs) |
| `/`, `f` | Query box, filter chips (as the TUI) |
| `S`, `a` | Change state, change assignee (as the TUI) |
| `e` | Actions menu: title, priority, tags, iteration, area, description, comment (as the TUI) |
| `s`, `c` | Sort, fields (as the TUI) |
| `p`, `:`, Ctrl-K | Command palette, with each command's key shown (Ctrl-K is new) |
| `n`, `N`, `+` | New item, new child, quick capture (as the TUI) |
| `v`, `V` | Views, save view (as the TUI) |
| `g`, `o`, `r`, `u`, `m`, `y` | Go to the linked pull request, open in Azure DevOps, sync, undo, bookmark, copy ids (as the TUI) |
| `x`, Shift-click | New: select; `S`, `a` and `e` then act on the whole selection |
| `Space`, `Enter` | New: peek, open |
| `I` | New: assign to me |
| `A`, `H` | New: acknowledge, snooze |
| `?` | Every key, generated from the binding table (as the TUI) |

## Signals

Computed in Rust, in one place, and exposed three ways: on the card, as a
column, and as a query token.

| Signal | Definition | Token |
|---|---|---|
| Age | Working days since the item first entered an in-progress state | `age:>5`, `age:>p85` |
| In state | Working days since the last state change | `moved:>5d` |
| Quiet | Working days since the last meaningful event: a state change, a comment, a human reassignment, a linked pull request or its votes, a build | `quiet:>3` |
| Untouched | Assigned, and no event by the assignee since | `is:untouched` |
| Carried | Past sprints the item has sat in while open | `carried:>1` |
| Stuck | Age past the 85th percentile of finished work in the last 6 months, pooled over the three areas | `is:stuck` |
| Blocked | Carries the configured tag | `is:blocked` |
| Code | none, branch, draft, open, approved, failing, merged | `code:failing`, `has:pr`, `no:pr` |
| New | Assigned to me and not yet marked seen | `is:new` |

- **Bands.** Until an in-progress state has 10 finished items behind it, age
  uses fixed thresholds: amber at 3 working days, red at 5. After that the
  bands are the 50th, 70th and 85th percentiles.
- **Quiet ignores churn.** A tag edit, an iteration move by someone else or a
  bot's field write does not reset it. Trello's aging reset on any change, and
  that is too weak for Azure DevOps.
- **Working days** are Monday to Friday, less the team's days off once
  capacity is synced.

## What changes in ticket-tui

### Sync and schema

- **New fields on every item:** state change date, activated, resolved and
  closed dates, remaining work, completed work, original estimate, stack rank.
- **History for every item in scope, from the reporting-revisions feed.**
  Today history is read only for an item whose details pane has been opened.
  Age, quiet, untouched and carried all need it. Spike 3 measured the
  per-item read against the feed, and the feed won: the first pull reads 6
  months of the project's revisions in pages, paced under the rate limit,
  and every pull after reads on from the stored continuation token. They land
  in a table of their own, beside the details pane's history, which is
  unchanged.
- **Capacity and days off** per person per sprint, for the Sprint screen and
  working days.
- The schema number goes up, so each database repulls once.

### Local state

New tables that a full pull never clears, as `sync_meta` is not: acknowledged,
snoozed, seen and muted marks, reminders, the inbox's read line, and saved
views. Views move here from the TUI's session file, which two processes cannot
safely share; the TUI reads them from the same place.

### The query language

Add to the existing fields (`state`, `assignee`, `iteration`, `area`, `tag`,
`type`, `priority`, `repo`, `changed`, `created`, `id`): `age`, `moved`,
`quiet`, `carried`, `code`, `parent`, `is:`, `has:` and `no:`, a leading `-`
for not, and a comma for or within a field. Existing spellings (`changed:>14d`,
`@me`, `@current`) stay as they are.

### The time interface

A `TimeLog` with five calls:

- entries for a person and a date range;
- required hours for a person and a day (default 8);
- create, update and delete an entry.

Three implementations: `none` (the Hours screen says it is not set up),
`fixture` (a JSON file, for home), and `command`, which runs the commands a
`[timelog]` table names. That table has the shape team-skills' `team.toml`
already uses (`list`, `create`, `update`, `delete`, `day_hours`, `block_hours`,
`time_off_task`), so one set of work commands serves both.

### `ticket-tui serve`

- Binds to 127.0.0.1 unless `--bind` names another address, which is how the
  page is looked at from another machine during development. The Azure DevOps
  token stays in the server and never reaches the browser.
- Every write needs a per-run token the page is given at load, and the server
  refuses any request whose Origin is not its own. Without this, any web page
  open in the same browser could edit work items as me.
- It owns the sync worker through `SyncHandle`, exactly as the TUI does, and
  refuses to start a second sync on a database another process is syncing.
- **Edits are applied on the server at once and sent to Azure DevOps behind
  that**, which is how the TUI already works. The browser shows the server's
  answer, which on localhost arrives in a few milliseconds, so the page needs
  no second copy of the rules. A refused write reverts that field and says
  what was reverted.
- The page keeps every in-scope row and asks the server only for which ids
  match a query. If that round trip ever shows, the grammar compiles to
  WebAssembly, the way parallax's engine already does.

| Route | Returns or does |
|---|---|
| `GET /api/snapshot` | Every in-scope row with its signals, plus people, sprints, states, areas and tags |
| `GET /api/changes?since=` | Rows changed and removed since a sequence number |
| `POST /api/query` | Matching ids and facet counts for a query |
| `GET /api/items/{id}` | Description, comments, history, transitions, pull requests |
| `POST /api/items/{id}/edit`, `/comment` | One field change with its expected revision; a comment |
| `POST /api/items`, `/api/bulk` | Create; one change to many items |
| `GET /api/team`, `/attention`, `/sprint/{id}`, `/inbox` | The computed screens |
| `GET`/`POST /api/hours` | Entries, proposals, and logging through the time interface |
| `GET`/`PUT`/`DELETE /api/views` | Saved views |
| `POST /api/marks` | Acknowledge, snooze, seen, mute, remind |

The server publishes an OpenAPI document; the UI's client is generated from it.

### The UI

- Lives in `ticket-tui/ui/`, a basis-ui app with anonymous sign-in.
- A release build embeds the built page in the binary, so `ticket-tui serve`
  is one file. In development the page runs under `vp dev` against a running
  server, or in fixture mode with none.
- **basis-ui gains a board:** columns, lanes, cards and drag, built on the
  browser's own drag and drop with no new dependency, and a "Move to…" menu
  on each card instead of keyboard dragging. Long lists use
  `content-visibility` before any windowing library.
- **Built for a desktop with no GPU:** no blur, no large shadows, no animated
  placeholders.
- The board is DOM, not canvas. The parallax grid is used only for the Grid
  layout.

## Build order

Each phase ends with something usable. Phases 1 to 4 are the product; the rest
make it pleasant.

| Phase | Builds | Usable result |
|---|---|---|
| 0 | Spikes, below | The open risks answered |
| 1 | `serve`, snapshot and changes, the shell, Items as list and board with today's query language and built-in views, the detail panel | A fast read-only board |
| 2 | Single-key edits, the palette, bulk edits, drag, quick capture, comments, undo, refused writes | It replaces the Azure Boards pages for daily edits |
| 3 | New fields and history, the signals, card decorations, new query tokens, Team | In-progress and stale work at a glance |
| 4 | Local marks, Attention, Today with New to me | Assigned-and-forgotten is caught |
| 5 | Display options, saved views shared with the TUI, pins with counts, URLs, highlight rules | Custom views in seconds |
| 6 | The time interface, My week with proposals, the team grid | Hours |
| 7 | Sprint, capacity, the person page, Inbox | Sprint and 1:1 pages |
| 8 | Later: an insights panel, a weekly digest, copy-branch-and-start | |
| 9 | A redesign: everything a link, quantities drawn, lists as tables, a matrix, an Insights page | It reads at a glance and one click leads to the next |

### Spikes (phase 0)

1. **basis-ui against a Rust server.** Generate the client from the server's
   OpenAPI document and run the shell with anonymous sign-in. Settle how an app
   outside basis-ui's workspace installs its unpublished packages; its drift
   check refuses `file:` specs today.
2. **The server.** A blocking HTTP server on threads, matching the crate, or
   an async one. Embedding the built page. How changes reach the page:
   polling every second or two, or a held connection.
3. **History cost.** Per-item reads for every open item against the
   reporting-revisions feed, measured against the rate limit on the sandbox
   organization.
4. **Refused writes.** What Azure DevOps answers when the revision check
   fails, on the sandbox organization.
5. **A board on a desktop with no GPU.** Three hundred cards on the Windows
   sandbox that stands in for the Citrix desktop.

### Spike results

Run on 2026-11-24 against the sandbox organization (267 work items, 1,803
revisions), Rust 1.99, Vite+ 1.5.0, `@basis/ui` 0.1.0 from
`~/dev/basis-ui-dist`.

1. **basis-ui against a Rust server.** *Install: yes.* An app outside the
   workspace keeps exact versions in `package.json`, as the drift check asks,
   and `ui/.pnpmfile.cjs` points both at the tarballs `pack.sh` writes
   (`BASIS_UI_DIST`, default `~/dev/basis-ui-dist`) — the same hook basis-ui's
   own template proof uses. A rebuilt tarball needs `vp install` again.
   *Hooks: no.* `vp install` points the enclosing repository's
   `core.hooksPath` at `ui/.vite-hooks/_`, whose hook runs from the
   repository root and fails there (`No "staged" config`), so it would block
   every Rust commit. Fallback: `core.hooksPath` is unset after an install and
   the UI's checks run by hand, `cd ui && vp run verify`, as DESIGN.md
   "Develop and verify" says. *Sign-in: yes, by an adapter of the app's own*
   (README "Other adapters"): anonymous user, and `token()` answers the
   per-run token the page was served with, so every request carries it as a
   bearer token through the generated client. *Client: yes,* with two
   adjustments to the document: paths leave out `/api`, which the client adds
   and `vp dev`'s proxy strips, and a response with no body is a `204`, since
   orval's mock of an empty-object schema does not type-check. *Shell: yes,*
   `vp run verify` passes all ten stages on the page. Fixture mode matches a
   request's method, path and query but not a POST body, so one recorded
   `/query` answers every query there; real filtering needs `serve`.
   The pnpmfile is `ui/.pnpmfile.mjs` with tarball paths relative to `ui/`:
   pnpm 12 reads no `pnpmfile` from `.npmrc`, and the app's lint refuses a
   CommonJS file.
2. **The server.** *Blocking: yes.* `tiny_http` 0.12 on a pool of threads,
   matching the crate (no tokio). One coordinator thread owns the
   `SyncHandle` — it is not `Sync` — and the rows live behind an `RwLock`, so
   reads never wait for Azure DevOps. *Embedding: yes,* `build.rs` writes
   `include_bytes!` for each file of `ui/dist` when it exists, so a release
   build is one file; without a built page, `serve` says how to build one.
   *Changes: polling,* `GET /api/changes?since=` every 2 seconds. A held
   connection would tie up one blocking thread per open tab for no gain
   at this size; polling is a few hundred bytes when nothing moved.
3. **History cost.** *The reporting-revisions feed wins.* It read every
   revision of the project (1,803) in 3 pages and 1.1 s, and its
   continuation token is a watermark: asked again from it, the feed answered
   nothing new in one request. The per-item `/updates` read cost 0.1 s and
   about 0.01 TSTU each, so the first cut would be one request per open item
   (thousands on the work project) where the feed is one request per pull.
   Amendment: revisions come from
   `_apis/wit/reporting/workitemrevisions`, started at 6 months back
   (`startDateTime`) on the first pull, paged and paced, then read on from
   the stored token on every pull. The feed holds the whole project, so rows
   outside the scope are dropped as they arrive. An item whose first activation
   is older than the window still has its age, from
   `Microsoft.VSTS.Common.ActivatedDate`. Unverified: the feed's size on the
   work project's department board.
4. **Refused writes.** *Yes, as ticket-tui already reads it.* A PATCH whose
   `/rev` test fails is `HTTP 412` with `VS403351: Test Operation for path
   /rev failed, value 2 was not equal to test value 1`
   (`TestPatchOperationFailedException`); `RequestRejected::is_conflict`
   already treats 409 and 412 as a conflict. Nothing changes.
5. **A board on a desktop with no GPU.** *Yes.* The release binary ran in
   winbox's WSL (Ubuntu 24.04) over `scripts/seed_large_db.py`'s 34,260 items,
   and headless Edge 157 on Windows, GPU disabled, drove the board over a
   tunnel to its debugging port, at 1920×1080. `state:active priority:1
   area:Payments`, laid out by person: 245 cards drawn 1.0 s after the
   navigation started, the snapshot of every row read in one 111 ms task and
   no other task over 50 ms; choosing a card and showing its details 115 ms;
   scrolling the board through and back, no long task; a new query to 471
   cards, 109 ms and no long task. `content-visibility` on each card was
   enough: no windowing library. Unverified: a real Citrix session's display
   protocol, which sends each frame's changes as an image.

## Status

| Phase | State | What works, and how it was checked | Unverified |
|---|---|---|---|
| 0 | Done | See [Spike results](#spike-results) | The revisions feed's size on the work project; a real Citrix session |
| 1 | Done, 2026-11-24 | `ticket-tui serve`: the snapshot, changes and query routes, item details read lazily from Azure DevOps, pulls through the same `SyncHandle` and scheduler as the TUI, the sync lock and follower mode, the Host, token and Origin checks, the page embedded in a release build. The page: the shell, Items as a grouped list and as a board by workflow stage with lanes, the TUI's built-in views, the area switch, the detail panel and the item's page, the TUI's movement keys. Checked: `cargo test` (route tests over a socket hold every answer to the OpenAPI schema and refuse a wrong Host, no token and a foreign Origin), `vp run verify` in `ui/` (ten stages), the Board's browser tests in basis-ui, live against the sandbox organization (pull, lazy history), and spike 5 on winbox | The work project's size and scope; the page in a real Citrix session; Windows outside WSL |
| 2 | Done, 2026-11-24 | Edits on the board at once and to Azure DevOps behind them (`/api/items/{id}/edit`, `/api/bulk`), comments, creation, refusals that put the field back with a notice. The page: `Shift-S` and `a` pickers, the `e` actions menu, `Shift-I`, `x` selection for bulk edits, `u` and the toast's Undo, `+`, `n` and `Shift-N`, drag and the Move-to menu on the board (state by column, field by lane), editable fields, description and acceptance criteria in Markdown, a comment composer, palette commands. `serve --demo` takes writes into the database. Checked: route tests through the demo connector (an edit landing, a refusal putting the title back, bulk, comment, create, offline refusal); `vp run verify`; a browser drive of each action on the 522-item team | Writes against the sandbox organization from the page (the TUI's path is unchanged, and the demo connector exercises the coordinator); a refusal from real Azure DevOps through the page |
| 3 | Done, 2026-11-24 | Schema 20: `planning` on every row (state change, activated, resolved and closed dates, hours, rank) and `work_item_revisions` from the reporting-revisions feed, read after each pull from a stored token. `src/signals.rs`: age with percentile bands, moved, quiet, untouched, carried, stuck, blocked, code, in working days. The grammar gains `age`, `moved`, `quiet`, `carried`, `code`, `parent`, `is:`/`has:`/`no:` flags, `-` and commas, in the TUI, the CLI and the board alike. Cards show the signals; Team shows a row per person. Checked: signal and grammar unit tests, the feed parsed and read live from the sandbox (1,697 revisions, an incremental read answering nothing new), `list --query` on the seeded team (`is:stuck` 14, `is:untouched` 11, `quiet:>=5 state:doing` 14), `vp run verify`, Team looked at in a browser | The feed's size and first-read time on the work project; Team with real people; the TUI's `blocked_tag` is fixed at `Blocked` |
| 4 | Done, 2026-11-24 | Local tables that survive pulls and rebuilds (`local_marks`, `local_state`, `local_views`); `/api/attention` with the ten rules and their statuses, `/api/today` with New to me (who assigned it, from the revisions feed) and Needs me, `/api/marks`; acting on an item acknowledges it and marks it seen; `is:new`. The page: Today as the landing page, Attention grouped by person with Ack, Snooze, `Shift-A`/`Shift-H`, and sidebar counts (basis-ui's new `AppShell` badges, `aaa5977`). Checked: route tests (an acknowledgement hiding a reason, clearing it, a comment acknowledging), schema tests, `vp run verify`, both pages looked at on the seeded team (59 open entries over six people, 2 new to me, 4 needing me) | The rules' thresholds against a real team; the approvals waiting on me (not in the database) |
| 5 | Done, 2026-11-24 | Saved views in `local_views`, shared with the TUI (which carries its session file's views over once, then reads and writes them there, keeping the board's fields), `/api/views` with counts, pins in the sidebar with counts (basis-ui's `sidebarSections`), the views menu with the unsaved dot, Save, Save as, Revert, Pin, Delete; display options (order, fields, density, done days, highlight rules); filter chips whose `×` uses the server's formatting; all of it in the address. Checked: a view body round trip test, route tests for views (the TUI's fields kept, counts), `vp run verify`, a browser drive (chips, a highlight rule matching 10 rows, a view saved and pinned with its count of 35) | The Grid layout (the parallax grid) is not built; the TUI shares views but not the board's choices |
| 6 | Done, 2026-11-27 | The time interface (`src/timelog.rs`: none, a fixture file, or the `[timelog]` commands in team-skills' shape, run without a shell); `/api/hours` (by person and day: required, logged, proposed; log, accept, copy yesterday, for me only); proposals from the revisions feed and pull requests, whole blocks summing to the day; the Hours page, My week (type, click a proposal, accept a day or the week, copy yesterday) and Team (two weeks, short amber, missing red, proposed grey where the others can't be read); the synthetic team's hours in `<database>.hours.json`. Checked: unit tests (proposal sums, no shell, field mapping, fixture file), a route test, `vp run verify`, a browser drive (25 proposals, Accept today filled the day to 8, the team grid 14 red and 5 amber) | The firm's real time commands and their JSON; time off as anything but a task; hours on Today and Team's rows |
| 7 | Done, 2026-11-27 | Team capacity read on pull (capacities and team days off for the sprints either side of the current one, `sync_meta` `team_capacity`, at most hourly, written only when it moved); `/api/sprint` (scope from the revisions feed, states, people against capacity for the days left, no activity, leftovers), the Sprint page with arrows and a list behind every number; `/api/inbox` and the Inbox (unread, done, snooze, mute; `local_marks` kinds; badge); `/api/person` and `/people/NAME` from Team and Sprint; `1`–`7` between pages. Checked: unit tests (days off, capacity answers in both shapes, sprints around the current), route tests (shapes, `+` as a space), cargo fmt/clippy/test, `vp run verify` incl. axe on every route, a browser drive (digits, the Added list, the arrows, reading lowers the badge, Shift-E, a person's 34 rows and changes) | Capacity against a real team's settings; mentions (the mirror has no comment text); failed builds and tags in Inbox and the person page |
| 8 | Done, 2026-11-27 | Copy branch and start (`POST /api/items/{id}/start`, `Shift-B`, the actions menu and palette: assign to me, first in-progress state, the TUI's branch name to the clipboard or the toast); edits to one item now queue behind the one out, so chained and quick edits and multi-field undo land; `GET /api/insights` and the Insights panel on Team (cycle-time percentiles, six weeks of throughput, WIP, four exception lists linking to Items; team only); `GET /api/digest`, the Weekly digest dialog on Today, and `ticket-tui digest`. Checked: route tests (start lands both writes on the revision-testing demo connector, two quick edits both land, shapes), cargo fmt/clippy/test, `vp run verify`, a browser drive (Shift-B copied `73088-index-rounding` and the row went Doing on me at rev 5, the insights panel and its Carried 2+ link, the digest's six sections) | The clipboard over plain HTTP on the tailnet (the toast carries the name instead); a mailed digest is left to a scheduled job |
| 9 | Done, 2026-11-27 | The redesign Jacob asked for ("basic, and ugly… think about navigation… graphical representations… sort and filter and adjust columns and rows"), all in the page, on the theme's tokens, basis-ui untouched. **Type:** proportional figures in prose (the framework's tabular figures had widened every hyphen and digit), relative times, a dot and a name for a state. **Links:** every person, work item, sprint, area, tag, state, type, priority and parent goes somewhere, with a card on hover; every count, tile, bar and chart mark opens its rows. **Shell:** the sprint, the sync and Search or jump to… (`t`) in the header; People and Recent in the sidebar. **Lists:** one table with headers that sort, a column picker, folding groups with summaries, tick boxes; one peek panel everywhere. **Charts** (`ui/src/components/viz/`, SVG and DOM, no library): segmented bars, meters, bar lists, columns, lines, stacked areas, histograms, day strips, figure tiles. **Pages:** Items with one toolbar, completion in the query box, a Filter menu with counts, a summary strip, a matrix layout and a board whose columns are any field; Today as figures, queues, the week and one table; Hours as an aligned grid and a team heat grid; Team with figures and meters; a person's page; a new Insights page (`8`); Sprint with a picker, a burn-up, state and scope bars and people's meters; Attention filtered by its own summary; Inbox by day; the work item with its flow drawn, a family tree, pull request cards and one timeline. **Server:** `burnup` on Sprint, `flow`, `cycle` and each week's `started`/`created` with their ids on Insights, `transitions` and `activity` on a work item, `load` on a person, `matrix`, `columns` and `summary` in a saved view. Checked: cargo fmt, clippy and test (new route tests on the numbers), `vp run verify` (ten stages, unit tests for sorting, pivoting, filters, completion, timelines and scales), `vp run shot` of every route clean of console and axe errors in light and dark at 1280 and 390, and each page driven against the demo server by the agent that built it | A real team's data and the work project's size; the Citrix desktop (a long table carries a hover card per link); phone touch; the no-current-sprint and no-time-system states live; field-change lines in a work item's timeline (neither the fixtures nor the demo database holds any); a pull request's link against a real organization; dragging across sprint, priority or area columns |

### Found while building

- **The board in basis-ui** is `Board` (`packages/ui/src/components/board*.tsx`,
  basis-ui `b692802` and `d0cfe0f`): columns, optional lanes, a section
  heading for a run of cards (the on-hold strip), native drag and drop and a
  "Move to" menu through one `onMove`, arrow-key focus. A card's text is its
  accessible name; `cardLabel` names the menu and the drag.
- **The sandbox's mirror was empty**: `~/.local/share/ticket-tui/tickets.sqlite3`
  held schema 19 and no rows, so the live checks synced their own copy of
  `jacobragsdale/development` into a scratch database.
- **The landing page** redirects to Items on Mine until Today exists (phase 4).
- **`TicketGraph`'s index** is a `OnceLock` rather than a `OnceCell`, so the
  rows can sit behind an `RwLock` the request threads share. Nothing else in
  the TUI changed.
- **`serve --demo`** (`src/serve/demo.rs`) takes every write into the
  database, so the synthetic team (now 522 items in eleven sprints and the
  backlog, five made-up people, sixty pull requests) can be edited on the
  board. Jacob chose local synthetic data over seeding the sandbox
  organization, which can only assign work to its one member.
- **A board shows finished work from the last three days** in Done, since the
  TUI's rule of leaving finished work out would leave that column empty. Phase
  5 makes the three days a display option.
- **Revisions are kept for the whole project**, not only rows in scope as the
  plan first said, so an item that moves into scope already has its history;
  a revision is a handful of short fields.
- **The TUI computes the signals too** when it loads, so `age:>5` and
  `is:stuck` mean the same in the TUI, the CLI and the board. Its blocked tag
  is fixed at `Blocked`; the board and the CLI read `[serve] blocked_tag`.
- **Containers have no age.** An Epic, a Feature or an Initiative is "in
  progress" while anything under it is, so it has no age or quiet and is never
  stuck.
- **New to me starts at the first run** (`local_state` `new_baseline`), so
  the first day does not list everything already assigned.
- **Needs me leaves out approvals** waiting on me: ticket-tui reads them live
  in the TUI's Pipelines tab and does not keep them in the database.
- **Hours: Jacob's answers, 2026-11-24.** The time system lists anyone's
  hours for him, so `others_visible` defaults to true; set it false and the
  team grid falls back to grey proposals. The binary is built at work, so
  DESIGN.md has the steps (Node, `vp`, basis-ui's tarballs beside the repo),
  and no release artifact is made.
- **Proposals skip Epics and Features**, as age does: they are "in progress"
  for as long as their children are, and the hours belong to the children.
- **`/items`' budget is 310 kB**: the generated client every page loads grows
  with each route; the display options now load when first opened.
- **Inbox mute lasts until the item is assigned to me**, not until I am
  mentioned: the revisions feed carries no comment text. Tag changes ("tagged
  Blocked") are not in it either, so the Inbox does not show them.
- **Capacity is read per run, hourly**, kept in memory, so an idle pull still
  writes nothing (a test caught the first version writing a timestamp).
- **Query values read `+` as a space.** The generated client form-encodes
  them; the server had read `Blake+Okoro` literally, which `/api/hours` had
  too.
- **Today's sprint line is the server's count.** The page had counted the
  days itself and missed the finish day (4 against Sprint's 6); it now reads
  `/api/sprint`, so the two pages say the same.
- **Edits to one item go one at a time.** The coordinator used to send each
  at once, so a second edit before the first landed carried a stale revision
  and was refused; it now waits and goes tested against the revision the
  first left. Copy-branch-and-start needed it, and undo of two fields gets it
  free.
- **Insights are the team's.** Per the research, no per-person figure and no
  velocity or burndown; the panel names exceptions as lists.
- **No Grid layout yet.** Items offers List and Board; the parallax grid for
  the whole mirror was left for later, since List and Board cover the plan's
  screens and the grid needs the rows as Arrow.
- **Highlights mark list rows** with a coloured bar; a board's card, whose
  look is basis-ui's, is not coloured by them.
- **Phase 9 was built by eight agents in worktrees**, three first (the API,
  the shared table, links and card, the charts and shell) and five on top (one
  per group of pages), each commit cherry-picked onto main. basis-ui was left
  alone: its lint lets a plain element take any class of the theme, which was
  enough for every chart and layout.
- **A burn-up after all.** The plan left burndowns to Azure DevOps; Jacob
  asked for graphics on 2026-11-27, and Sprint draws scope and done by day.
  Still no velocity chart, and still nothing that ranks a person.
- **Charts are SVG and DOM, not parallax's canvas.** Every mark has to be a
  link, the server's Content-Security-Policy allows no worker or WebAssembly,
  and a CPU-drawn desktop pays nothing for them. A mark narrower than a 24 px
  target stays a picture with its title; a histogram gathers buckets into
  wider bins instead.
- **Work in progress is counted one way**: Doing and In review, an Epic,
  Feature or Initiative never. The sidebar, the hover card, Team, Today and a
  person's page had each counted for themselves and disagreed (8 against 2).
- **A toast's Undo used a stale revision**: its button is a closure from the
  render that raised it, so it sent the revision from before the edit it
  undoes and was refused, where `u` worked. Undo now reads the revision the
  board holds when it runs.
- **Fixture mode matches a request's query exactly**, so a fixture recorded
  without the query its page sends never answers and the page draws generated
  junk (Hours and a person's page did). `scripts/serve_fixtures.py` now keeps
  each with its query, and seeds for today, since the server reads the clock.
- **The synthetic team's history was rewritten** (`scripts/seed_team_db.py`):
  each item's revisions end on its current state and sprint, work enters its
  sprint on the first morning and finishes inside it, so the burn-up, the flow
  and the histogram have a shape.
- **Team's column headings do not stay put** when the board scrolls down: the
  lint refuses styling basis-ui's `Board` header from outside, so it needs a
  sticky option there. The framework also has no branch, pull request or bug
  icon; stand-ins are used.
- **The matrix's measure is not saved in a view** (`WebView` has no field for
  it); it lives in the address.
- **Rust 1.89** is the floor now, for `File::try_lock`, which the sync lock
  uses.

## How it is checked

- **Rust:** unit tests on the signals, the new query tokens, the marks and
  the routes, over the fixtures and the fake connector the crate has.
- **UI:** `vp check`, the route tests in fixture mode, fixtures recorded from
  `serve`.
- **Live at home:** the sandbox Azure DevOps organization the TUI is already
  tested against.
- **At work, by hand:** scope and speed on the real project, the `[timelog]`
  commands, and the Citrix desktop. None of these can be checked from here.

## Not building

Each of these is popular, and none earns its place for one person:

- triage rotations, view permissions, sharing and locking;
- an automation engine (a rule here is a query the board evaluates);
- timesheet submit, approve and lock (that belongs to the time system);
- roadmaps, Gantt charts, dependencies and initiatives;
- velocity charts (four people's history is too thin, and Azure DevOps draws
  them); the sprint's burn-up was built in phase 9, when Jacob asked for
  graphics;
- AI triage and auto-filled fields;
- hill charts and status-update rituals, which need the developers to feed
  them;
- any score, rank or leaderboard of people;
- editors for fields, states or workflow, which Azure DevOps owns;
- the TUI's Repos and Pipelines tabs. The web shows code state on tickets and
  the reviews I owe, and leaves the rest to the TUI.

## Open decisions

Each was taken as the plan proposed on 2026-11-24, and where it fits it is a
value in `config.toml`'s `[serve]` table rather than a constant, so changing
the answer is one line.

1. **Landing page: Today.** `[serve] landing = "today"`; `"team"` opens on
   Team instead.
2. **Where the developers come from: the Azure DevOps team.** With
   `[devops] team` set, the people are that team's members, read the way the
   assignee picker reads them. `[serve] people = ["…", "…"]` names them
   instead, and wins when both are given. With neither, the people are
   whoever holds an open in-scope item. The manager is always one of them.
3. **How the binary reaches the work machine: built there** (Jacob,
   2026-11-24). DESIGN.md's "Building it at work" has the steps; no release
   artifact.
4. **Reading other people's hours: yes, anyone's** (Jacob, 2026-11-24).
   `[timelog] others_visible` defaults to true; false falls back to grey
   proposals, never red.
5. **Blocked: a tag named `Blocked`**, matched without regard to case.
   `[serve] blocked_tag` names another.
6. **In review: derived** from a linked active pull request, as proposed.
7. **The soft limit: 2** in progress per person. `[serve] wip_limit`.
