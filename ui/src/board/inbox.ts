/* The Inbox and a person's page, as the server reads them from the revisions feed: asked again whenever the rows
 * change, and at once after a mark. */

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { getInbox, getPerson, markInbox } from "#api/client.ts";
import type {
  InboxAction,
  InboxOutput,
  InboxRowOutput,
  ItemChangeOutput as ChangeOutput,
  PersonOutput,
} from "#api/client.ts";

const httpOk = 200;

function useInbox(seq: number | undefined): InboxOutput | undefined {
  const answer = useQuery({
    enabled: seq !== undefined,
    queryFn: async () => {
      const response = await getInbox();
      return response.data;
    },
    queryKey: ["inbox", seq],
    staleTime: Number.POSITIVE_INFINITY,
  });
  return answer.data;
}

function useMarkInbox(): (action: InboxAction) => void {
  const client = useQueryClient();
  return (action) => {
    markInbox(action)
      .then(async () => client.invalidateQueries({ queryKey: ["inbox"] }))
      .catch(reportError);
  };
}

function usePerson(name: string, seq: number | undefined): PersonOutput | undefined {
  const answer = useQuery({
    enabled: seq !== undefined,
    queryFn: async () => {
      const response = await getPerson({ name });
      return response.status === httpOk ? response.data : undefined;
    },
    queryKey: ["person", name, seq],
    staleTime: Number.POSITIVE_INFINITY,
  });
  return answer.data;
}

/** One change in words: `Avery: To do → Doing`, `2 comments`, `PR opened: …`. */
function changeText(change: ChangeOutput): string {
  const who = change.by === null ? "" : `${change.by.split(" ")[0] ?? change.by}: `;
  const texts: Readonly<Record<ChangeOutput["kind"], string>> = {
    assigned: `assigned to ${change.text}`,
    comments: change.text === "1" ? "a comment" : `${change.text} comments`,
    prClosed: `PR ${change.text}`,
    prOpened: `PR opened: ${change.text}`,
    sprint: `moved to ${change.text}`,
    state: change.text,
  };
  return `${who}${texts[change.kind]}`;
}

/** A row's changes in one line, each kind once, newest last. */
function summary(changes: readonly ChangeOutput[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const change of changes.toReversed()) {
    if (!seen.has(change.kind)) {
      seen.add(change.kind);
      parts.unshift(changeText(change));
    }
  }
  return parts.join(" · ");
}

const minuteMs = 60_000;
const hourMinutes = 60;
const dayHours = 24;

/** How long ago `at` was, against `now`: `5m`, `2h`, `3d`. */
function ago(at: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / minuteMs));
  if (minutes < hourMinutes) {
    return `${String(minutes)}m`;
  }
  const hours = Math.floor(minutes / hourMinutes);
  return hours < dayHours ? `${String(hours)}h` : `${String(Math.floor(hours / dayHours))}d`;
}

/** Marks every unread row read at once, then has the Inbox asked again. */
function useMarkAllRead(): (rows: readonly InboxRowOutput[]) => void {
  const client = useQueryClient();
  return (rows) => {
    Promise.all(
      rows
        .filter((row) => row.unread)
        .map(async (row) => markInbox({ action: "read", item: row.item })),
    )
      .then(async () => client.invalidateQueries({ queryKey: ["inbox"] }))
      .catch(reportError);
  };
}

export { ago, changeText, summary, useInbox, useMarkAllRead, useMarkInbox, usePerson };
