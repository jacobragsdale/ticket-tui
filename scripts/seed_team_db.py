#!/usr/bin/env python3
"""Fill a ticket-tui database with one small team's work, for the web board.

    python3 scripts/seed_team_db.py team.sqlite3
    target/release/ticket-tui --database team.sqlite3 serve --no-sync

A manager and four developers in three area paths of one project, two-week
sprints around today, work in every state, some of it stuck, quiet, carried
over or never touched, pull requests with votes and builds, and comments.
Every name and title is made up. The schema is read out of src/db.rs, so the
file is whatever the build expects, and every row belongs to the organization
`team`, which a running ticket-tui refuses to sync over. `--today` fixes the
calendar, so the fixtures recorded from it do not move. Stdlib only.
"""

import argparse
import datetime as dt
import json
import random
import re
import sqlite3
import sys
from pathlib import Path

ORG = "team"
PROJECT = "Ledger"
ME = "Jordan Lee"
DEVELOPERS = ["Avery Chen", "Blake Okoro", "Casey Nguyen", "Dana Ruiz"]
PEOPLE = [ME, *DEVELOPERS]
AREAS = [f"{PROJECT}\\Payments", f"{PROJECT}\\Pricing", f"{PROJECT}\\Platform"]
STATES = {
    "Epic": [("To Do", "Proposed"), ("Doing", "InProgress"), ("Done", "Completed"), ("Removed", "Removed")],
    "Issue": [("To Do", "Proposed"), ("Doing", "InProgress"), ("Done", "Completed"), ("Removed", "Removed")],
    "Task": [("To Do", "Proposed"), ("Doing", "InProgress"), ("Done", "Completed"), ("Removed", "Removed")],
    "Bug": [("To Do", "Proposed"), ("Doing", "InProgress"), ("Done", "Completed"), ("Removed", "Removed")],
}
VERBS = "Add Fix Rework Migrate Retry Index Split Reconcile Export Cache Audit Validate".split()
NOUNS = ("settlement job, position loader, pricing cache, vendor feed, ladder report, curve export, "
         "duplicate imports, audit columns, rounding, batch window, fee schedule, rate limiter, "
         "reconciliation report, holiday calendar, ledger snapshot, FX rates, payment retries").split(", ")
REPOS = [("r-ledger", "ledger"), ("r-pricing", "pricing"), ("r-platform", "platform")]
# Calendar days from start to finish of finished work: mostly a few, now and then weeks.
CYCLE_DAYS = [0.3, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 11, 13, 16, 21, 28, 40]


def schema() -> tuple[str, int]:
    source = (Path(__file__).resolve().parents[1] / "src" / "db.rs").read_text()
    ddl = re.search(r'const RESET_SCHEMA: &str = r"(.*?)";', source, re.S).group(1)
    version = int(re.search(r"SCHEMA_VERSION: i64 = (\d+)", source).group(1))
    return ddl, version


def stamp(when: dt.datetime) -> str:
    return when.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def sprints(today: dt.date) -> list[tuple[str, dt.date, dt.date]]:
    """Two-week sprints starting on Mondays, eight back and two ahead of the one holding today."""
    monday = today - dt.timedelta(days=today.weekday())
    epoch = dt.date(2026, 1, 5)
    current_start = monday - dt.timedelta(days=((monday - epoch).days // 7 % 2) * 7)
    out = []
    for offset in range(-8, 3):
        start = current_start + dt.timedelta(days=14 * offset)
        number = (start - epoch).days // 14 + 1
        out.append((f"{PROJECT}\\Sprint {number}", start, start + dt.timedelta(days=11)))
    return out


def parse(stamp_text: str) -> dt.datetime:
    return dt.datetime.strptime(stamp_text, "%Y-%m-%dT%H:%M:%S.000Z").replace(tzinfo=dt.timezone.utc)


def working_day_at(day: dt.date, rng) -> dt.datetime:
    """A time in working hours on `day`, or the Friday before when it is a weekend."""
    while day.weekday() >= 5:
        day -= dt.timedelta(days=1)
    return dt.datetime.combine(day, dt.time(rng.randint(9, 16), rng.randint(0, 59)), dt.timezone.utc)


def revisions_of(rows, rng, now, calendar, current, comments, never_touched, assigned_by):
    """Each work item's revisions, as the reporting-revisions feed would hold them, and its planning dates.

    Filed by the manager into the backlog; moved into a sprint at its planning, the morning of its first day (a few a
    day or two late, which is work added after the start), or filed straight into one that had begun or is ahead;
    carried work moved on through each sprint it sat in; assigned; started by its assignee; commented on while it is
    worked; finished. Each revision holds the state, assignee and sprint after it, so the feed replays to the row as it
    is now. Work that is quiet has nothing since it went quiet, and work never touched has nothing by its assignee
    after the assignment.
    """
    revisions, plans = [], {}
    comment_counts = {}
    for comment in comments:
        comment_counts[comment[1]] = comment_counts.get(comment[1], 0) + 1
    dated = {path: (start, finish) for path, start, finish in calendar}
    past_paths = [path for path, start, _ in calendar if start < now.date() and path != current]
    latest = now - dt.timedelta(minutes=5)

    def planning_of(path):
        start = dated[path][0]
        return dt.datetime.combine(start, dt.time(9, 30), dt.timezone.utc)

    for row in rows:
        item, kind, state, assignee, iteration, tags = row[2], row[4], row[6], row[8], row[11], row[12]
        created, changed = parse(row[15]), parse(row[16])
        span = max((changed - created).total_seconds(), 3600)
        untouched = item in never_touched
        # Where it sat: (when, path), the first at its creation.
        places = [(created, iteration)]
        carried_through = []
        if state != "Done" and iteration == current and "Blocked" not in tags and rng.random() < 0.12:
            carried_through = past_paths[-2:]
        if carried_through:
            chain = [*carried_through, iteration]
            places = [(created, chain[0])]
            for index, path in enumerate(chain[1:], start=1):
                places.append((max(planning_of(path), created + dt.timedelta(hours=index)), path))
        elif kind != "Epic" and iteration in dated and not untouched and planning_of(iteration) < now:
            planned_at = planning_of(iteration)
            if created < planned_at:
                if state == "To Do" and iteration == current and rng.random() < 0.15:
                    late = rng.choice([1, 1, 2, 3])
                    planned_at = min(planned_at + dt.timedelta(days=late, hours=rng.randint(0, 5)), latest)
                places = [(created, PROJECT), (planned_at, iteration)]
        # What happened to it: (when, by, state, assignee, comments).
        events = [(created, ME, "To Do", None, 0)]
        assigned_at = created + dt.timedelta(seconds=span * 0.1)
        count = 0
        if assignee is not None:
            events.append((assigned_at, assigned_by.get(item, ME), "To Do", assignee, 0))
        if state in ("Doing", "Done") and not untouched:
            if state == "Done":
                activated = changed - dt.timedelta(days=rng.choice(CYCLE_DAYS), hours=rng.randint(0, 6))
            else:
                activated = created + dt.timedelta(seconds=span * 0.6)
                in_sprint = places[-1][0]
                # Most work in progress in the sprint was started in it, at its own pace.
                if iteration == current and in_sprint < changed and not carried_through and rng.random() < 0.6:
                    activated = in_sprint + (changed - in_sprint) * rng.uniform(0.05, 0.7)
            activated = min(max(activated, assigned_at + dt.timedelta(hours=1)), changed - dt.timedelta(minutes=30))
            events.append((activated, assignee or ME, "Doing", assignee, count))
            for _ in range(comment_counts.get(item, 0)):
                count += 1
                when = activated + (changed - activated) * rng.random() if changed > activated else activated
                events.append((when, assignee or ME, "Doing", assignee, count))
            events.append((changed, assignee or ME, state, assignee, count))
            plans[item] = {"activated_at": stamp(activated), "state_changed_at": stamp(changed if state == "Done" else activated)}
            if state == "Done":
                plans[item]["closed_at"] = stamp(changed)
            else:
                plans[item]["remaining_work"] = rng.choice([100, 200, 300, 400, 600, 800])
        elif state == "Removed":
            events.append((changed, ME, "Removed", assignee, 0))
            plans[item] = {"state_changed_at": stamp(changed), "closed_at": stamp(changed)}
        elif not untouched and assignee is not None:
            # Planned work: its assignee has looked at it.
            events.append((max(changed, assigned_at + dt.timedelta(minutes=30)), assignee, "To Do", assignee, 0))
            plans[item] = {"state_changed_at": stamp(created), "remaining_work": rng.choice([200, 400, 600])}
        else:
            plans[item] = {"state_changed_at": stamp(created)}
        # One revision a change, each holding everything after it.
        merged = sorted([(when, 0, event) for when, *event in events] +
                        [(when, 1, (ME, path)) for when, path in places[1:]], key=lambda entry: (entry[0], entry[1]))
        path, at_state, holder, comment_count = places[0][1], "To Do", None, 0
        for rev, (when, which, event) in enumerate(merged, start=1):
            if which == 0:
                by, at_state, holder, comment_count = event
            else:
                by, path = event
            revisions.append((ORG, item, rev, stamp(when), by, at_state, holder, path, comment_count))
    return revisions, plans


def capacity_of(calendar, current):
    """The team's capacity for the sprints either side of the current one, as the team's settings would hold it: six
    hours a day for each developer and two for the manager; Casey off at the end of this sprint, Dana for two days of
    the next, and a team day off in the one after the current."""
    index = next(i for i, (path, _, _) in enumerate(calendar) if path == current)
    out = []
    for offset, (path, start, finish) in enumerate(calendar[max(index - 1, 0):index + 2], start=-1):
        members = []
        for person in PEOPLE:
            off = []
            if offset == 0 and person == "Casey Nguyen":
                off.append([(finish - dt.timedelta(days=1)).isoformat(), finish.isoformat()])
            if offset == 1 and person == "Dana Ruiz":
                off.append([(start + dt.timedelta(days=2)).isoformat(), (start + dt.timedelta(days=3)).isoformat()])
            members.append({"person": person, "per_day": 2.0 if person == ME else 6.0, "days_off": off})
        team_off = [[(start + dt.timedelta(days=4)).isoformat()] * 2] if offset == 1 else []
        out.append({"iteration": path, "start": start.isoformat(), "finish": finish.isoformat(),
                    "team_days_off": team_off, "members": members})
    return out


def hours_of(rows, rng, today):
    """Two working weeks of logged hours for the team: eight a day over each person's work in progress, with the
    gaps a real team has. Blake ran short twice and missed a day; Casey missed a day; today is half logged."""
    days = []
    day = today
    while len(days) < 10:
        if day.weekday() < 5:
            days.append(day)
        day -= dt.timedelta(days=1)
    gaps = {("Blake Okoro", 2): 6, ("Blake Okoro", 4): 5, ("Blake Okoro", 6): 0, ("Casey Nguyen", 1): 0, (ME, 0): 6,
            ("Avery Chen", 0): 4, ("Dana Ruiz", 0): 2, ("Blake Okoro", 0): 0, ("Casey Nguyen", 0): 0}
    entries, next_id = [], 1
    for person in PEOPLE:
        work = [row[2] for row in rows if row[8] == person and row[6] in ("Doing", "Done")][:6] or [rows[0][2]]
        for index, when in enumerate(days):
            total = gaps.get((person, index), 8)
            tasks = rng.sample(work, k=min(len(work), rng.choice([1, 2, 2, 3])))
            split = [total // len(tasks)] * len(tasks)
            split[0] += total - sum(split)
            for task, hours in zip(tasks, split):
                if hours > 0:
                    entries.append({"id": str(next_id), "person": person, "task": task, "date": when.isoformat(),
                                    "hours": hours})
                    next_id += 1
    return entries


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("database", type=Path)
    parser.add_argument("--today", type=dt.date.fromisoformat, default=dt.date.today())
    parser.add_argument("--seed", type=int, default=4)
    parser.add_argument("--force", action="store_true", help="overwrite an existing file")
    args = parser.parse_args()
    if args.database.exists():
        if not args.force:
            print(f"{args.database} exists; pass --force to rebuild it", file=sys.stderr)
            return 2
        args.database.unlink()

    rng = random.Random(args.seed)
    now = dt.datetime.combine(args.today, dt.time(15, 0), dt.timezone.utc)
    ddl, version = schema()
    db = sqlite3.connect(args.database)
    db.executescript(ddl)
    db.execute(f"PRAGMA user_version = {version}")
    calendar = sprints(args.today)
    current = next(path for path, start, finish in calendar if start <= args.today <= finish + dt.timedelta(days=2))
    past = [path for path, start, _ in calendar if start < args.today and path != current]

    rows, relations, comments, history, links, prs, reviewers, pr_items = [], [], [], [], [], [], [], []
    next_id = [73000]
    never_touched = set()
    assigned_by = {}

    dated = {path: (start, finish) for path, start, finish in calendar}

    def finished_in(path):
        """A working hour of a sprint's days so far, when finished work in it was finished."""
        start, finish = dated[path]
        last = min(finish, args.today)
        if last < start:
            return None
        when = working_day_at(start + dt.timedelta(days=rng.randint(0, (last - start).days)), rng)
        return min(when, now - dt.timedelta(minutes=rng.randint(10, 300)))

    def add(kind, title, *, state, assignee, area, iteration, parent=None, priority=None, tags="",
            created_days=30, changed_days=2):
        next_id[0] += 1
        item = next_id[0]
        created = now - dt.timedelta(days=created_days, hours=rng.randint(0, 8))
        changed = now - dt.timedelta(days=changed_days, hours=rng.randint(0, 5))
        # Finished work in a sprint was finished during it; worked items were filed a while before.
        if state == "Done" and kind != "Epic" and iteration in dated:
            changed = finished_in(iteration) or changed
        if state in ("Doing", "Done") and changed - created < dt.timedelta(days=2):
            created = changed - dt.timedelta(days=rng.randint(2, 12), hours=rng.randint(0, 8))
        changed = max(changed, created)
        reason = {"Done": "Completed", "Removed": "Cut"}.get(state)
        description = f"{title}.\n\nWhy: the desk asked for it in the last review.\n\n- Done when the report matches."
        html = f"<div><p>{title}.</p><p>Why: the desk asked for it in the last review.</p>" \
               "<ul><li>Done when the report matches.</li></ul></div>"
        rows.append((ORG, PROJECT, item, rng.randint(2, 9), kind, title, state, reason, assignee,
                     priority or rng.choice([1, 2, 2, 3, 3, 4]), area, iteration, tags, description, html,
                     stamp(created), stamp(changed),
                     f"https://dev.azure.com/{ORG}/{PROJECT}/_workitems/edit/{item}", 0))
        if parent is not None:
            relations.append((ORG, item, parent, "parent"))
            relations.append((ORG, parent, item, "child"))
        return item

    def title():
        return f"{rng.choice(VERBS)} {rng.choice(NOUNS)}"

    epics = [add("Epic", name, state="Doing", assignee=ME, area=area, iteration=PROJECT, created_days=160,
                 changed_days=10)
             for name, area in [("Settlement rework", AREAS[0]), ("Pricing service", AREAS[1]),
                                ("Platform upkeep", AREAS[2]), ("Fee engine", AREAS[0]),
                                ("Market data feeds", AREAS[1]), ("Observability", AREAS[2])]]
    epics.append(add("Epic", "Year-end close", state="To Do", assignee=ME, area=AREAS[0], iteration=PROJECT,
                     created_days=40, changed_days=30))

    # Each developer: two or three in progress (one person over the limit, one with none), some to do this
    # sprint, done work, and a few that slipped.
    plans = {
        "Avery Chen": dict(doing=2, todo=5, done=9, review=1, nosprint=2),
        "Blake Okoro": dict(doing=4, todo=3, done=6, review=1, blocked=1, carried=1, quiet=2, nosprint=3),
        "Casey Nguyen": dict(doing=0, todo=4, done=5, untouched=2, nosprint=1),
        "Dana Ruiz": dict(doing=1, todo=4, done=8, review=1, quiet=1, blocked=1, nosprint=2),
        ME: dict(doing=2, todo=2, done=3, untouched=1, new=2, nosprint=4),
    }
    in_review = []
    for person, plan in plans.items():
        for index in range(plan.get("doing", 0)):
            quiet = index < plan.get("quiet", 0)
            item = add(rng.choice(["Issue", "Bug", "Task"]), title(), state="Doing", assignee=person,
                       area=rng.choice(AREAS), iteration=current, parent=rng.choice(epics),
                       created_days=rng.randint(8, 30), changed_days=rng.choice([8, 9]) if quiet else rng.randint(0, 2))
            if index == 0 and plan.get("carried"):
                rows[-1] = rows[-1][:11] + (current,) + rows[-1][12:]
                for path in past[-2:]:
                    history.append((ORG, item, 3, stamp(now - dt.timedelta(days=20)), ME, "System.IterationPath",
                                    path, current))
        for _ in range(plan.get("review", 0)):
            in_review.append((person, add("Issue", title(), state="Doing", assignee=person, area=rng.choice(AREAS),
                                          iteration=current, parent=rng.choice(epics),
                                          created_days=rng.randint(5, 20), changed_days=rng.randint(1, 4))))
        for _ in range(plan.get("blocked", 0)):
            add("Issue", "Vendor feed schema change", state="Doing", assignee=person, area=AREAS[0],
                iteration=current, tags="Blocked", created_days=15, changed_days=4, parent=epics[0])
        for _ in range(plan.get("todo", 0)):
            add(rng.choice(["Issue", "Task"]), title(), state="To Do", assignee=person, area=rng.choice(AREAS),
                iteration=current, parent=rng.choice(epics), created_days=rng.randint(3, 14),
                changed_days=rng.randint(1, 5))
        for _ in range(plan.get("done", 0)):
            add(rng.choice(["Issue", "Bug", "Task"]), title(), state="Done", assignee=person,
                area=rng.choice(AREAS), iteration=rng.choice([current, *past[-3:]]), parent=rng.choice(epics),
                created_days=rng.randint(10, 60), changed_days=rng.randint(0, 20))
        for _ in range(plan.get("untouched", 0)):
            never_touched.add(add("Issue", title(), state="To Do", assignee=person, area=rng.choice(AREAS),
                                  iteration=current, created_days=12, changed_days=9))
        for _ in range(plan.get("new", 0)):
            assigned_by[add("Issue", title(), state="To Do", assignee=person, area=rng.choice(AREAS),
                            iteration=current, created_days=1, changed_days=0, priority=1)] = rng.choice(DEVELOPERS)
        for _ in range(plan.get("nosprint", 0)):
            add("Issue", title(), state="To Do", assignee=person, area=rng.choice(AREAS), iteration=PROJECT,
                created_days=rng.randint(20, 50), changed_days=rng.randint(10, 30))

    # Unowned work: in the sprint with nobody on it, a backlog, and leftovers in past sprints.
    for _ in range(3):
        add("Issue", title(), state="To Do", assignee=None, area=rng.choice(AREAS), iteration=current)
    # The backlog: unscheduled work, the oldest of it long untouched.
    for _ in range(70):
        add(rng.choice(["Issue", "Issue", "Bug", "Task"]), title(), state="To Do", assignee=None,
            area=rng.choice(AREAS), iteration=PROJECT, parent=rng.choice(epics + [None]),
            created_days=rng.randint(10, 300), changed_days=rng.randint(5, 120))
    # Planned ahead: the next two sprints, partly assigned.
    future = [path for path, start, _ in calendar if start > args.today]
    for _ in range(45):
        add(rng.choice(["Issue", "Task", "Bug"]), title(), state="To Do",
            assignee=rng.choice(DEVELOPERS + [None]), area=rng.choice(AREAS), iteration=rng.choice(future),
            parent=rng.choice(epics), created_days=rng.randint(2, 30), changed_days=rng.randint(1, 10))
    # Leftovers: open work still sitting in sprints that have ended.
    for path in past[-4:]:
        for _ in range(4):
            add("Issue", title(), state=rng.choice(["To Do", "To Do", "Doing"]),
                assignee=rng.choice(DEVELOPERS), area=rng.choice(AREAS), iteration=path, parent=rng.choice(epics),
                created_days=45, changed_days=rng.randint(15, 30))
    # Tasks under the in-flight issues, so progress and families have something to show.
    for row in [r for r in rows if r[4] == "Issue" and r[6] == "Doing"]:
        for _ in range(rng.randint(2, 4)):
            add("Task", f"{rng.choice(VERBS)} {rng.choice(NOUNS)}", state=rng.choice(["To Do", "Doing", "Done", "Done"]),
                assignee=row[8], area=row[10], iteration=row[11], parent=row[2], created_days=rng.randint(6, 14),
                changed_days=rng.randint(0, 6))
    # History behind the sprint: half a year of finished work for the age percentiles.
    for _ in range(250):
        add(rng.choice(["Issue", "Bug", "Task"]), title(), state="Done", assignee=rng.choice(DEVELOPERS),
            area=rng.choice(AREAS), iteration=rng.choice(past), parent=rng.choice(epics),
            created_days=rng.randint(30, 170), changed_days=rng.randint(20, 160))
    for _ in range(8):
        add("Issue", title(), state="Removed", assignee=None, area=rng.choice(AREAS), iteration=rng.choice(past),
            created_days=80, changed_days=60)

    # Pull requests: one per item in review, and a few elsewhere, with votes and builds.
    pr_id = [800]

    def pull_request(author, item, *, status="active", draft=False, votes=(), build=None, days=2, closed=None):
        pr_id[0] += 1
        repo_id, repo = rng.choice(REPOS)
        opened = now - dt.timedelta(days=days) if closed is None else closed - dt.timedelta(days=days)
        prs.append((pr_id[0], repo_id, f"{item} {title()}", "", status, int(draft), author, None,
                    stamp(opened), None if status == "active" else stamp(closed or now),
                    f"refs/heads/{item}-work", "refs/heads/main", "succeeded", "abc123", None,
                    f"https://dev.azure.com/{ORG}/{PROJECT}/_git/{repo}/pullrequest/{pr_id[0]}",
                    build, None))
        for position, (name, vote, required) in enumerate(votes):
            reviewers.append((pr_id[0], f"id-{name}", name, None, vote, int(required), position))
        pr_items.append((pr_id[0], item))
        links.append((ORG, item, "pull_request", repo_id, str(pr_id[0]), ""))
        return pr_id[0]

    shapes = [
        dict(votes=[(ME, 10, True), ("Dana Ruiz", 10, False)], build="approved", days=1),
        dict(votes=[(ME, 0, True), ("Avery Chen", -10, False)], build="rejected", days=5),
        dict(votes=[(ME, 0, True), ("Casey Nguyen", 0, False)], build="approved", days=3),
    ]
    for (person, item), shape in zip(in_review, shapes):
        pull_request(person, item, **shape)
    # Reviews the manager owes, and one of the manager's own with changes asked for.
    reviews = [(person, item) for person, item in in_review]
    if reviews:
        pull_request("Blake Okoro", reviews[-1][1], votes=[(ME, 0, True)], build="approved", days=2)
    mine = [row[2] for row in rows if row[8] == ME and row[6] == "Doing"]
    if mine:
        pull_request(ME, mine[0], votes=[("Avery Chen", -5, True)], build="approved", days=1)
        links.append((ORG, mine[-1], "branch", "r-ledger", f"refs/heads/{mine[-1]}-work", ""))

    # More code in flight: about half of the rest of the work in progress has a pull request or a branch.
    others = [r for r in rows if r[6] == "Doing" and r[8] is not None and r[2] not in {i for _, i in pr_items}]
    for row in others:
        roll = rng.random()
        reviewer = rng.choice([name for name in PEOPLE if name != row[8]])
        if roll < 0.25:
            pull_request(row[8], row[2], draft=True, votes=[(reviewer, 0, True)], days=rng.randint(1, 4))
        elif roll < 0.5:
            pull_request(row[8], row[2], votes=[(reviewer, rng.choice([0, 0, 5, 10, -5])), (ME, 0, False)][:1]
                         if False else [(reviewer, rng.choice([0, 0, 5, 10, -5]), True)],
                         build=rng.choice(["approved", "approved", "rejected", None]), days=rng.randint(1, 7))
        elif roll < 0.7:
            links.append((ORG, row[2], "branch", rng.choice(REPOS)[0], f"refs/heads/{row[2]}-work", ""))
    # Merged work behind the finished items, each merged as its item finished.
    for row in [r for r in rows if r[6] == "Done"][:40]:
        pull_request(row[8] or ME, row[2], status="completed", votes=[(ME, 10, True)], build="approved",
                     days=rng.choice([0.2, 0.5, 1, 1, 2, 3]), closed=parse(row[16]))

    # Comments on a few of the active items.
    for index, row in enumerate(r for r in rows if r[6] == "Doing"):
        if index % 3 == 0:
            comments.append((ORG, row[2], 1000 + index, stamp(now - dt.timedelta(days=2)), row[8] or ME,
                             "Picked this up; the fixture data needs a refresh first.",
                             "<p>Picked this up; the fixture data needs a refresh first.</p>"))

    revisions, plans = revisions_of(rows, rng, now, calendar, current, comments, never_touched, assigned_by)
    rows = [row + (json.dumps(plans.get(row[2], {})),) for row in rows]

    with db:
        db.executemany("INSERT INTO work_items (organization, project, work_item_id, revision, work_item_type,"
                       " title, state, reason, assigned_to, priority, area_path, iteration_path, tags, description,"
                       " description_html, created_at, changed_at, web_url, details_rev, planning)"
                       " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
        db.executemany("INSERT OR REPLACE INTO work_item_revisions VALUES (?,?,?,?,?,?,?,?,?)", revisions)
        db.executemany("INSERT INTO work_item_relations VALUES (?,?,?,?)", relations)
        db.executemany("INSERT INTO work_item_comments VALUES (?,?,?,?,?,?,?)", comments)
        db.executemany("INSERT OR IGNORE INTO work_item_history VALUES (?,?,?,?,?,?,?,?)", history)
        db.executemany("INSERT INTO work_item_artifact_links VALUES (?,?,?,?,?,?)", links)
        db.executemany("INSERT INTO pull_requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", prs)
        db.executemany("INSERT INTO pr_reviewers VALUES (?,?,?,?,?,?,?)", reviewers)
        db.executemany("INSERT INTO pr_work_items VALUES (?,?)", pr_items)
        db.executemany("INSERT INTO repos VALUES (?,?,?,?,?,?,?,?,?)",
                       [(rid, name, PROJECT, "refs/heads/main", f"https://dev.azure.com/{ORG}/{PROJECT}/_git/{name}",
                         "", f"https://dev.azure.com/{ORG}/{PROJECT}/_git/{name}", 0, 1000) for rid, name in REPOS])
        db.executemany("INSERT INTO work_item_type_states VALUES (?,?,?,?)",
                       [(kind, name, category, position) for kind, states in STATES.items()
                        for position, (name, category) in enumerate(states)])
        db.executemany("INSERT INTO identities VALUES (?,?)",
                       [(name, name.lower().replace(" ", ".") + "@example.com") for name in PEOPLE])
        nodes = [("area", PROJECT, 0, None, None, 0)] + [("area", area, 1, None, None, i + 1)
                                                         for i, area in enumerate(AREAS)]
        nodes += [("iteration", PROJECT, 0, None, None, 100)]
        nodes += [("iteration", path, 1, stamp(dt.datetime.combine(start, dt.time(0), dt.timezone.utc)),
                   stamp(dt.datetime.combine(finish, dt.time(0), dt.timezone.utc)), 101 + i)
                  for i, (path, start, finish) in enumerate(calendar)]
        db.executemany("INSERT INTO classification_nodes VALUES (?,?,?,?,?,?)", nodes)
        # The board's first run: work assigned before it is not new to me.
        db.execute("CREATE TABLE IF NOT EXISTS local_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        db.execute("INSERT OR REPLACE INTO local_state VALUES ('new_baseline', ?)", (stamp(now - dt.timedelta(days=3)),))
        db.executemany("INSERT INTO sync_meta (key, value) VALUES (?, ?)",
                       [("organization", ORG), ("project", PROJECT), ("me_display_name", ME),
                        ("watermark_changed_at", max(row[16] for row in rows)),
                        ("classification_nodes_fetched_at", stamp(now)),
                        ("team_current_iteration", current),
                        ("team_capacity", json.dumps(capacity_of(calendar, current)))])
    hours_file = args.database.with_name(args.database.name + ".hours.json")
    hours_file.write_text(json.dumps({"entries": hours_of(rows, rng, args.today)}, indent=1) + "\n")
    print(f"{len(rows)} work items, {len(prs)} pull requests, current sprint {current} -> {args.database}")
    print(f"hours for the last two working weeks -> {hours_file}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
