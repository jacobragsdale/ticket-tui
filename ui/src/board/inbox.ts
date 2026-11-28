/* The Inbox and a person's page, as the server reads them from the revisions feed: asked again whenever the rows
 * change, and at once after a mark. */

import { useQueryClient } from "@tanstack/react-query";

import { getInbox, getPerson, markInbox } from "#api/client.ts";
import type { InboxAction, InboxOutput, InboxRowOutput, PersonOutput } from "#api/client.ts";
import { useSeqQuery } from "#board/seq-query.ts";

const httpOk = 200;

function useInbox(seq: number | undefined): InboxOutput | undefined {
  return useSeqQuery(["inbox"], seq, async () => getInbox().then((response) => response.data)).data;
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
  return (
    useSeqQuery(["person", name], seq, async () => {
      const response = await getPerson({ name });
      return response.status === httpOk ? response.data : null;
    }).data ?? undefined
  );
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

export { useInbox, useMarkAllRead, useMarkInbox, usePerson };
