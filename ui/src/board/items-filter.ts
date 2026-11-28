/* What Items offers to filter by, without anyone knowing the grammar: each field the Filter button lists and the query
 * box completes, the values it can take with the count each would match, the special values first (`@me`, `@none`,
 * `@current`, `@open`), and whether the query already asks for one. Choosing a value adds its token to the query's
 * text, quoted as the server reads it; choosing it again sets the text to what the server's chip for it leaves. The
 * page never parses the grammar: the server's facets and chips say what the query holds. */

import type {
  ChipOutput,
  FacetOutput,
  IterationOutput,
  RowOutput,
  SnapshotOutput,
} from "#api/client.ts";
import { quoteValue } from "#board/filters.ts";
import { flagOptions } from "#board/items-flags.ts";
import { leaf } from "#board/rows.ts";

/** One value a field can take, as a line of the Filter menu or of the box's completion. */
interface FilterOption {
  /** The token that selects it, as the query holds it: `assignee:"Avery Chen"`. */
  readonly token: string;
  /** How the server's chip for it reads: the token unquoted, `assignee:Avery Chen`. */
  readonly chip: string;
  readonly label: string;
  /** The full value when the label shortens it, such as an area's path. */
  readonly hint?: string | undefined;
  /** How many rows it would match; `undefined` where nothing counts it. */
  readonly count: number | undefined;
  readonly selected: boolean;
}

/** A field the Filter menu lists, by the key the grammar reads. */
interface FilterSpec {
  readonly key: string;
  readonly label: string;
}

/** The fields the Filter menu lists, in its order; `is` stands for every flag (`is:`, `has:`, `no:`). */
const filterSpecs: readonly FilterSpec[] = [
  { key: "state", label: "State" },
  { key: "assignee", label: "Assignee" },
  { key: "iteration", label: "Sprint" },
  { key: "area", label: "Area" },
  { key: "type", label: "Type" },
  { key: "priority", label: "Priority" },
  { key: "tag", label: "Tag" },
  { key: "code", label: "Code" },
  { key: "repo", label: "Repo" },
  { key: "changed", label: "Changed" },
  { key: "is", label: "Signals" },
];

/** The grammar's other names for a field, as `src/filter.rs` reads them. */
const aliases: Readonly<Record<string, string>> = {
  assigned: "assignee",
  instate: "moved",
  pri: "priority",
  repository: "repo",
  sprint: "iteration",
  tags: "tag",
  updated: "changed",
};

function canonical(key: string): string {
  const lower = key.toLowerCase();
  return aliases[lower] ?? lower;
}

/** What the page knows that the facets do not: who is signed in, the sprints' buckets and each state's category. */
interface FilterContext {
  readonly me: string | null;
  readonly iterations: readonly IterationOutput[];
  /** The names of open states, lower-cased. */
  readonly openStates: ReadonlySet<string>;
}

function filterContext(snapshot: SnapshotOutput | undefined): FilterContext {
  const open = (snapshot?.states ?? []).flatMap((type) =>
    type.states
      .filter((state) => state.category !== "Completed" && state.category !== "Removed")
      .map((state) => state.name.toLowerCase()),
  );
  return {
    iterations: snapshot?.iterations ?? [],
    me: snapshot?.me ?? null,
    openStates: new Set(open),
  };
}

/** What a list of values is drawn from: the server's facets and chips for the query, the rows it shows, and the
 * page's context. */
interface FilterInputs {
  readonly facets: readonly FacetOutput[];
  readonly rows: readonly RowOutput[];
  readonly chips: readonly ChipOutput[];
  readonly context: FilterContext;
}

/** The server's chip for a token, read without regard to case: whether the query asks for it, and what it leaves. */
function chipFor(chips: readonly ChipOutput[], chip: string): ChipOutput | undefined {
  const wanted = chip.toLowerCase();
  return chips.find((entry) => entry.label.toLowerCase() === wanted);
}

interface Value {
  readonly key: string;
  readonly value: string;
  readonly label: string;
  readonly count: number | undefined;
  readonly hint?: string | undefined;
  /** Whether the server's facet marks it chosen, beside its chip. */
  readonly selected?: boolean;
}

function option(value: Value, chips: readonly ChipOutput[]): FilterOption {
  const chip = `${value.key}:${value.value}`;
  return {
    chip,
    count: value.count,
    hint: value.hint,
    label: value.label,
    selected: value.selected === true || chipFor(chips, chip) !== undefined,
    token: `${value.key}:${quoteValue(value.value)}`,
  };
}

type Facet = FacetOutput["values"];

function sum(values: Facet): number {
  return values.reduce((total, value) => total + value.count, 0);
}

function inBucket(
  values: Facet,
  context: FilterContext,
  bucket: IterationOutput["bucket"],
): number {
  const paths = new Set(
    context.iterations.filter((entry) => entry.bucket === bucket).map((entry) => entry.path),
  );
  return sum(values.filter((value) => paths.has(value.value)));
}

/** The special values each field offers first, with the count each would match. */
const specials: Readonly<
  Record<string, (values: Facet, context: FilterContext) => readonly Omit<Value, "key">[]>
> = {
  assignee: (values, context) => [
    {
      count: values.find((value) => value.value === context.me)?.count ?? 0,
      label: context.me === null ? "Me" : `Me (${context.me})`,
      value: "@me",
    },
    {
      count: values.find((value) => value.value === "Unassigned")?.count ?? 0,
      label: "Unassigned",
      value: "@none",
    },
  ],
  iteration: (values, context) => [
    { count: inBucket(values, context, "current"), label: "Current sprint", value: "@current" },
    { count: inBucket(values, context, "past"), label: "Past sprints", value: "@past" },
    { count: inBucket(values, context, "future"), label: "Future sprints", value: "@future" },
    { count: inBucket(values, context, "backlog"), label: "Backlog", value: "@backlog" },
  ],
  state: (values, context) => [
    {
      count: sum(values.filter((value) => context.openStates.has(value.value.toLowerCase()))),
      label: "Open (not finished)",
      value: "@open",
    },
  ],
};

/** A facet's value as a line's words: a path by its last segment, a priority as `P2`, no priority in words. */
function facetWords(
  key: string,
  value: string,
): { readonly label: string; readonly hint?: string } {
  if (key === "priority") {
    return { label: value === "—" ? "No priority" : `P${value}` };
  }
  return key === "iteration" || key === "area"
    ? { hint: value, label: leaf(value) }
    : { label: value };
}

function facetOptions(key: string, values: Facet, chips: readonly ChipOutput[]): FilterOption[] {
  return values
    .filter((value) => key !== "assignee" || value.value !== "Unassigned")
    .map((value) =>
      option(
        {
          count: value.count,
          key,
          selected: value.selected,
          value: value.value,
          ...facetWords(key, value.value),
        },
        chips,
      ),
    );
}

const codes = ["branch", "draft", "open", "failing", "approved", "merged", "none"] as const;

function isFlagKey(key: string): boolean {
  return key === "is" || key === "has" || key === "no";
}

/** The values a field offers: its special values first, then each value the facets count, most first; the code
 * chips and the flags counted over the rows shown. */
function optionsFor(key: string, inputs: FilterInputs): readonly FilterOption[] {
  const field = canonical(key);
  if (field === "code") {
    return codes.map((code) =>
      option(
        {
          count: inputs.rows.filter((row) => row.code === code).length,
          key: field,
          label: code,
          value: code,
        },
        inputs.chips,
      ),
    );
  }
  if (isFlagKey(field)) {
    return flagOptions(inputs.rows, (token) => chipFor(inputs.chips, token) !== undefined);
  }
  const values = inputs.facets.find((facet) => facet.field === field)?.values ?? [];
  const special = specials[field]?.(values, inputs.context) ?? [];
  return [
    ...special.map((value) => option({ ...value, key: field }, inputs.chips)),
    ...facetOptions(field, values, inputs.chips),
  ];
}

/** Whether a line matches what was typed to narrow a list: in its label, its value or its full path. */
function matchesText(entry: FilterOption, text: string): boolean {
  const wanted = text.trim().toLowerCase();
  return (
    wanted === "" ||
    entry.label.toLowerCase().includes(wanted) ||
    entry.chip.toLowerCase().includes(wanted) ||
    (entry.hint?.toLowerCase().includes(wanted) ?? false)
  );
}

/** A query with one more token at its end. */
function withToken(query: string, token: string): string {
  const before = query.trimEnd();
  return before === "" ? token : `${before} ${token}`;
}

/** The query after choosing a line: the token added, or, when the query has it, the server's query without it. */
function toggled(query: string, entry: FilterOption, chips: readonly ChipOutput[]): string {
  if (!entry.selected) {
    return withToken(query, entry.token);
  }
  return chipFor(chips, entry.chip)?.without ?? query;
}

export {
  aliases,
  canonical,
  filterContext,
  filterSpecs,
  isFlagKey,
  matchesText,
  optionsFor,
  toggled,
  withToken,
  type FilterContext,
  type FilterInputs,
  type FilterOption,
  type FilterSpec,
};
