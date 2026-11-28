/* The team's flow and the week's digest, as the server works them out, asked again whenever the rows change; and what
 * Insights draws from them and from the rows the page holds. Every figure is the team's, never a person's, and every
 * mark that counts rows comes with the Items address that lists them: `id:1,2,3` for a set the server named, or the
 * query that matches the same rows. */

import { useQuery } from "@tanstack/react-query";

import { getDigest, getInsights } from "#api/client.ts";
import type {
  CycleBucketOutput,
  DigestOutput,
  InsightsOutput,
  RowOutput,
  SnapshotOutput,
  WeekOutput,
} from "#api/client.ts";
import { filterQuery, itemsSearch } from "#board/filters.ts";
import type { ItemsSearch } from "#board/search.ts";
import { leaf } from "#board/rows.ts";
import type { MarkTarget } from "#components/viz/tones.ts";

function useInsights(seq: number | undefined, enabled = true): InsightsOutput | undefined {
  const answer = useQuery({
    enabled: enabled && seq !== undefined,
    queryFn: async () => {
      const response = await getInsights();
      return response.data;
    },
    queryKey: ["insights", seq],
    staleTime: Number.POSITIVE_INFINITY,
  });
  return answer.data;
}

function useDigest(seq: number | undefined, enabled: boolean): DigestOutput | undefined {
  const answer = useQuery({
    enabled: enabled && seq !== undefined,
    queryFn: async () => {
      const response = await getDigest();
      return response.data;
    },
    queryKey: ["digest", seq],
    staleTime: Number.POSITIVE_INFINITY,
  });
  return answer.data;
}

/** Items' search parameters that list exactly these ids, finished ones too; none for no ids. */
function idsSearch(ids: readonly number[]): ItemsSearch | undefined {
  if (ids.length === 0) {
    return undefined;
  }
  const unique = [...new Set(ids)].toSorted((left, right) => left - right);
  return itemsSearch(`id:${unique.join(",")}`, true);
}

/** The rows behind a chart's mark, as a link to Items; none for no rows, which leaves the mark a picture. */
function idsTarget(ids: readonly number[]): MarkTarget | undefined {
  const search = idsSearch(ids);
  return search === undefined ? undefined : { link: { search, to: "/items" } };
}

/** The cycle-time buckets from `from` to `to`, both included, `to` undefined for everything from `from` on: their
 * ids, together. */
function cycleIds(
  cycle: readonly CycleBucketOutput[],
  from: number,
  to?: number,
): readonly number[] {
  return cycle
    .filter((bucket) => bucket.days >= from && (to === undefined || bucket.days <= to))
    .flatMap((bucket) => bucket.ids);
}

/** Days past which an age or a cycle time gathers in the histogram's last bucket, "30+". */
const lastBucket = 30;

/** Open work in progress, containers left out: what the age histogram counts, as `is:started` lists it. */
function workInProgress(rows: readonly RowOutput[]): readonly RowOutput[] {
  return rows.filter(
    (row) => row.age !== null && row.category !== "Completed" && row.category !== "Removed",
  );
}

/** Work in progress by age in working days, one bucket a day to 30, the last holding 30 and more. */
function ageBuckets(rows: readonly RowOutput[]): readonly {
  readonly bucket: number;
  readonly count: number;
}[] {
  const counts = Array.from({ length: lastBucket + 1 }, () => 0);
  for (const row of workInProgress(rows)) {
    const at = Math.min(row.age ?? 0, lastBucket);
    counts[at] = (counts[at] ?? 0) + 1;
  }
  return counts.map((count, bucket) => ({ bucket, count }));
}

/** The ids of work in progress aged from `from` to `to` working days, `to` undefined for `from` and older. */
function ageIds(rows: readonly RowOutput[], from: number, to?: number): readonly number[] {
  return workInProgress(rows)
    .filter((row) => {
      const age = Math.min(row.age ?? 0, lastBucket);
      return age >= from && (to === undefined || age <= to);
    })
    .map((row) => row.id);
}

/** The finished count of the last complete week (the last in the list is this week, still going), and the average of
 * the complete weeks before it. */
function lastWeek(weeks: readonly WeekOutput[]): {
  readonly week: WeekOutput | undefined;
  readonly average: number | undefined;
} {
  const complete = weeks.slice(0, -1);
  const week = complete.at(-1);
  const before = complete.slice(0, -1);
  return {
    average:
      before.length === 0
        ? undefined
        : before.reduce((sum, entry) => sum + entry.finished, 0) / before.length,
    week,
  };
}

/** One bar of a breakdown: its name, how much open work, and the query that lists it. */
interface Share {
  readonly key: string;
  readonly label: string;
  readonly count: number;
  readonly query: string;
}

function isOpen(row: RowOutput): boolean {
  return row.category !== "Completed" && row.category !== "Removed";
}

/** Open work counted by a field's value, largest first, each with the query `field:value is:open`. */
function sharesBy(rows: readonly RowOutput[], field: "area" | "type"): readonly Share[] {
  const counts = new Map<string, number>();
  for (const row of rows.filter((entry) => isOpen(entry))) {
    counts.set(row[field], (counts.get(row[field]) ?? 0) + 1);
  }
  return [...counts]
    .map(([value, count]) => ({
      count,
      key: value,
      label: field === "area" ? leaf(value) : value,
      query: `${filterQuery(field, value)} is:open`,
    }))
    .toSorted((left, right) => right.count - left.count || left.label.localeCompare(right.label));
}

/** Open work by where it is planned: the current sprint, the next, later ones, sprints already past (left over) and
 * the backlog, each with its query. A bucket with nothing in it is left out. */
function sharesBySprint(snapshot: SnapshotOutput): readonly Share[] {
  const buckets = new Map(
    snapshot.iterations.map((iteration) => [iteration.path, iteration.bucket]),
  );
  const [next] = snapshot.iterations
    .filter((iteration) => iteration.bucket === "future" && iteration.start !== null)
    .toSorted((left, right) => (left.start ?? "").localeCompare(right.start ?? ""));
  const open = snapshot.rows.filter((row) => isOpen(row));
  const count = (test: (row: RowOutput) => boolean): number =>
    open.filter((row) => test(row)).length;
  const shares: readonly Share[] = [
    {
      count: count((row) => buckets.get(row.iteration) === "current"),
      key: "current",
      label: "This sprint",
      query: "iteration:@current is:open",
    },
    ...(next === undefined
      ? []
      : [
          {
            count: count((row) => row.iteration === next.path),
            key: "next",
            label: `Next: ${next.name}`,
            query: `${filterQuery("iteration", next.path)} is:open`,
          },
        ]),
    {
      count: count(
        (row) => buckets.get(row.iteration) === "future" && row.iteration !== next?.path,
      ),
      key: "later",
      label: "Later sprints",
      query: `iteration:@future is:open${next === undefined ? "" : ` -${filterQuery("iteration", next.path)}`}`,
    },
    {
      count: count((row) => buckets.get(row.iteration) === "past"),
      key: "past",
      label: "Left in past sprints",
      query: "iteration:@past is:open",
    },
    {
      count: count((row) => {
        const bucket = buckets.get(row.iteration);
        return bucket === "backlog" || bucket === null || bucket === undefined;
      }),
      key: "backlog",
      label: "Backlog",
      query: "iteration:@backlog is:open",
    },
  ];
  return shares.filter((share) => share.count > 0);
}

export {
  ageBuckets,
  ageIds,
  cycleIds,
  idsSearch,
  idsTarget,
  lastBucket,
  lastWeek,
  sharesBy,
  sharesBySprint,
  useDigest,
  useInsights,
  workInProgress,
  type Share,
};
