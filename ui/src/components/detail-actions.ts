/* What the details' parts share that is not drawn: what the details can change, where a "go" arrow leads, and copying
 * a text, said in a toast either way. */

import { toast } from "@basis/ui";
import type { LinkProps } from "@tanstack/react-router";

import type { Field } from "#api/client.ts";
import { filterQuery, itemsSearch } from "#board/filters.ts";

/** What the details can change, when the page gives them a way to. */
interface DetailEdits {
  readonly onEditField?: ((field: Field) => void) | undefined;
  readonly onSaveText?:
    | ((field: "description" | "acceptanceCriteria", text: string) => void)
    | undefined;
  readonly onComment?: ((text: string) => void) | undefined;
  /** Sets one field of this item to a value, as removing a tag does. */
  readonly onEdit?: ((field: Field, value: string | null) => void) | undefined;
  /** Opens the new-item form with this item as the parent, as `N` does. */
  readonly onNewChild?: (() => void) | undefined;
}

/** Where a "go" arrow leads, as the router's `Link` takes it. */
type GoTarget = Pick<LinkProps, "params" | "search" | "to">;

/** A person's page, or Items' unassigned work for nobody. */
function personTarget(name: string | null): GoTarget {
  return name === null
    ? { search: itemsSearch(filterQuery("assignee", null)), to: "/items" }
    : { params: { name }, to: "/people/$name" };
}

/** Sprint on a sprint with dates; Items filtered by it for the backlog or any other path. */
function sprintTarget(path: string, sprint: boolean): GoTarget {
  return sprint
    ? { search: { path }, to: "/sprint" }
    : { search: itemsSearch(filterQuery("iteration", path)), to: "/items" };
}

async function copied(text: string, what: string, clipboard: Clipboard): Promise<void> {
  await clipboard.writeText(text);
  toast.add({ title: `Copied ${what.toLowerCase()} · ${text}` });
}

/** Copies a text where the browser allows it (a secure page: localhost, not a plain-HTTP address on the tailnet), and
 * says so either way, the text in the toast to select by hand. */
function copyText(text: string, what: string): void {
  // A plain-HTTP page has no clipboard.
  const clipboard = globalThis.isSecureContext ? navigator.clipboard : undefined;
  if (clipboard === undefined) {
    toast.add({ title: `${what}: ${text}` });
    return;
  }
  copied(text, what, clipboard).catch(reportError);
}

export { copyText, personTarget, sprintTarget, type DetailEdits, type GoTarget };
