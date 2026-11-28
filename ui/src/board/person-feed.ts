/* A person's page's feed: what changed on their work since the start of the working day before, grouped by day, the
 * newest first, each state move read as the two states it went between with their categories, so each can show its
 * dot. */

import type {
  ItemChangeOutput,
  RowOutput,
  SnapshotOutput,
  StateCategoryOutput,
} from "#api/client.ts";

/** A state move's two ends, each with its category when the item's type names the state. */
interface Move {
  readonly from: { readonly state: string; readonly category: StateCategoryOutput };
  readonly to: { readonly state: string; readonly category: StateCategoryOutput };
}

/** The category a state has for a type, `Unknown` when the type does not list it. */
function categoryOf(snapshot: SnapshotOutput, type: string, state: string): StateCategoryOutput {
  return (
    snapshot.states
      .find((entry) => entry.type === type)
      ?.states.find((option) => option.name === state)?.category ?? "Unknown"
  );
}

/** A state change's `Doing → Done` as its two ends; none for any other change or text. */
function moveOf(
  snapshot: SnapshotOutput,
  change: ItemChangeOutput,
  row: RowOutput | undefined,
): Move | undefined {
  if (change.kind !== "state") {
    return undefined;
  }
  const [from, to, ...rest] = change.text.split(" → ");
  if (from === undefined || to === undefined || rest.length > 0) {
    return undefined;
  }
  const type = row?.type ?? "";
  return {
    from: { category: categoryOf(snapshot, type, from), state: from },
    to: { category: categoryOf(snapshot, type, to), state: to },
  };
}

/** The changes by local day, the newest day first and the newest change first in each. */
function byDay(
  changes: readonly ItemChangeOutput[],
  zone: string,
): readonly { readonly day: string; readonly changes: readonly ItemChangeOutput[] }[] {
  const days = new Map<string, ItemChangeOutput[]>();
  for (const change of changes.toSorted((left, right) => right.at.localeCompare(left.at))) {
    const day = Temporal.Instant.from(change.at).toZonedDateTimeISO(zone).toPlainDate().toString();
    days.set(day, [...(days.get(day) ?? []), change]);
  }
  return [...days].map(([day, list]) => ({ changes: list, day }));
}

export { byDay, categoryOf, moveOf, type Move };
