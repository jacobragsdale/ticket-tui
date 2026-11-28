/* Completion in Items' query box, purely lexical: the token under the caret, found by splitting the text at spaces
 * outside quotes, completes to a field's name while it has no colon, and after `field:` to that field's values with
 * their counts, as the Filter menu offers them. Nothing here reads the grammar beyond that one split. */

import { aliases, canonical, isFlagKey, matchesText, optionsFor } from "#board/items-filter.ts";
import type { FilterInputs, FilterOption } from "#board/items-filter.ts";

/** Every key the box completes, with a word on what it takes. */
const fieldWords: readonly { readonly key: string; readonly hint: string }[] = [
  { hint: "workflow state", key: "state" },
  { hint: "person, @me, @none", key: "assignee" },
  { hint: "sprint path, @current", key: "sprint" },
  { hint: "area path", key: "area" },
  { hint: "work item type", key: "type" },
  { hint: "1 to 4", key: "priority" },
  { hint: "tag", key: "tag" },
  { hint: "branch, open, merged…", key: "code" },
  { hint: "repository", key: "repo" },
  { hint: "parent's id", key: "parent" },
  { hint: "<7d, >2026-01-01", key: "changed" },
  { hint: "<7d, >2026-01-01", key: "created" },
  { hint: "working days, >5, >p85", key: "age" },
  { hint: "quiet days, >3", key: "quiet" },
  { hint: "sprints carried, >0", key: "carried" },
  { hint: "days in state, >5", key: "moved" },
  { hint: "blocked, stuck, new…", key: "is" },
  { hint: "pr, parent, children…", key: "has" },
  { hint: "pr, assignee, estimate…", key: "no" },
  { hint: "work item id", key: "id" },
];

/** The token the caret is in or at the end of: where it starts and ends in the text. */
interface Token {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const space = /\s/u;

/** Where each token starts, up to `caret`, and whether the caret is inside quotes. */
function scan(text: string, caret: number): { readonly start: number; readonly quoted: boolean } {
  let start = 0;
  let quote = "";
  for (let at = 0; at < caret; at += 1) {
    const character = text.charAt(at);
    if (quote === "" && space.test(character)) {
      start = at + 1;
    } else if (quote === "" && (character === '"' || character === "'")) {
      quote = character;
    } else if (character === quote && text[at - 1] !== "\\") {
      quote = "";
    }
  }
  return { quoted: quote !== "", start };
}

function tokenAt(text: string, caret: number): Token {
  const { start, quoted } = scan(text, caret);
  const rest = text.slice(caret);
  const length = quoted ? 0 : rest.search(space);
  const end = caret + (length === -1 ? rest.length : length);
  return { end, start, text: text.slice(start, caret) };
}

/** One line the box offers to complete the token under the caret with. */
interface Completion {
  readonly key: string;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly count?: number | undefined;
  /** What the token becomes. */
  readonly insert: string;
  /** Whether a space follows, so the next token can start: after a value, not after a field's name. */
  readonly done: boolean;
}

const shownCompletions = 8;

function fieldCompletions(typed: string, sign: string): readonly Completion[] {
  const lower = typed.toLowerCase();
  if (!/^[a-z]+$/u.test(lower)) {
    return [];
  }
  return fieldWords
    .filter((word) => word.key.startsWith(lower))
    .slice(0, shownCompletions)
    .map((word) => ({
      done: false,
      hint: word.hint,
      insert: `${sign}${word.key}:`,
      key: word.key,
      label: `${word.key}:`,
    }));
}

function knows(key: string): boolean {
  const lower = key.toLowerCase();
  return fieldWords.some((word) => word.key === lower) || aliases[lower] !== undefined;
}

/** Whether a value matches what was typed after the colon: a flag by the start of its name, the rest anywhere. */
function offers(field: string, entry: FilterOption, typed: string): boolean {
  return isFlagKey(field)
    ? entry.token.startsWith(`${field}:${typed.toLowerCase()}`)
    : matchesText(entry, typed);
}

function valueCompletions(
  key: string,
  typed: string,
  sign: string,
  inputs: FilterInputs,
): readonly Completion[] {
  const field = canonical(key);
  const offered = optionsFor(field, inputs).filter((entry) => offers(field, entry, typed));
  if (
    offered.length === 1 &&
    offered[0]?.chip.toLowerCase() === `${field}:${typed.toLowerCase()}`
  ) {
    return [];
  }
  return offered.slice(0, shownCompletions).map((entry) => ({
    count: entry.count,
    done: true,
    hint: entry.hint,
    insert: `${sign}${entry.token}`,
    key: entry.token,
    label: entry.label,
  }));
}

/** What a token can complete to: a field's name while no colon is typed, then that field's values with their counts.
 * Nothing for an empty token, a value already whole, or a field the grammar does not know. */
function completions(token: string, inputs: FilterInputs): readonly Completion[] {
  const sign = token.startsWith("-") ? "-" : "";
  const bare = token.slice(sign.length);
  const colon = bare.indexOf(":");
  if (colon === -1) {
    return fieldCompletions(bare, sign);
  }
  const key = bare.slice(0, colon);
  if (!knows(key)) {
    return [];
  }
  return valueCompletions(key, bare.slice(colon + 1).replace(/^["']/u, ""), sign, inputs);
}

/** The text with the token under the caret completed, and where the caret goes: after the space that follows a value,
 * or after the colon of a field's name. */
function complete(
  text: string,
  token: Token,
  chosen: Completion,
): { readonly text: string; readonly caret: number } {
  const after = text.slice(token.end);
  const spaced = chosen.done && !after.startsWith(" ") ? `${chosen.insert} ` : chosen.insert;
  const caret = token.start + spaced.length + (chosen.done && spaced === chosen.insert ? 1 : 0);
  return { caret, text: `${text.slice(0, token.start)}${spaced}${after}` };
}

export { complete, completions, tokenAt, type Completion, type Token };
