/* A long field's Markdown read into what the details draw: paragraphs, headings and lists, and in a line its bold,
 * code and links. Only what Azure DevOps' HTML turns into is read; anything else stays text. */

/** A block of a long field's Markdown: a paragraph, a heading, or a list of items. */
type ProseBlock =
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "heading"; readonly text: string }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: readonly string[] };

/** A line as read: blank, a heading, an item of a list, or text. */
type Line =
  | { readonly kind: "blank" }
  | { readonly kind: "heading"; readonly text: string }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "item"; readonly ordered: boolean; readonly text: string };

type Draft = ProseBlock | { readonly kind: "break" };

const bullet = /^\s*[-*+]\s+(?<text>.*)$/u;
const numbered = /^\s*\d+[.)]\s+(?<text>.*)$/u;
const heading = /^#{1,6}\s+(?<text>.*)$/u;

function lineOf(line: string): Line {
  if (line.trim() === "") {
    return { kind: "blank" };
  }
  const title = heading.exec(line)?.groups?.["text"];
  if (title !== undefined) {
    return { kind: "heading", text: title };
  }
  const point = bullet.exec(line)?.groups?.["text"];
  const step = numbered.exec(line)?.groups?.["text"];
  if (point !== undefined || step !== undefined) {
    return { kind: "item", ordered: point === undefined, text: point ?? step ?? "" };
  }
  return { kind: "text", text: line };
}

/** The blocks with one more line of text: it carries on the item or the paragraph before it, else opens one. */
function withText(blocks: readonly Draft[], text: string): readonly Draft[] {
  const last = blocks.at(-1);
  const head = blocks.slice(0, -1);
  if (last?.kind === "list") {
    const items = [...last.items.slice(0, -1), `${last.items.at(-1) ?? ""} ${text.trim()}`];
    return [...head, { ...last, items }];
  }
  return last?.kind === "paragraph"
    ? [...head, { kind: "paragraph", text: `${last.text}\n${text}` }]
    : [...blocks, { kind: "paragraph", text }];
}

/** The blocks with one more line: a blank ends a block, an item joins the list before it of its kind, a line of text
 * carries on what is before it. */
function withLine(blocks: readonly Draft[], line: Line): readonly Draft[] {
  if (line.kind === "blank") {
    return [...blocks, { kind: "break" }];
  }
  if (line.kind === "heading") {
    return [...blocks, { kind: "heading", text: line.text }];
  }
  if (line.kind === "text") {
    return withText(blocks, line.text);
  }
  const last = blocks.at(-1);
  return last?.kind === "list" && last.ordered === line.ordered
    ? [...blocks.slice(0, -1), { ...last, items: [...last.items, line.text] }]
    : [...blocks, { items: [line.text], kind: "list", ordered: line.ordered }];
}

/** Markdown read into blocks: a blank line ends a block, `#` opens a heading, `-`, `*` or `1.` an item of a list. Text
 * inside a paragraph keeps its line breaks. */
function proseBlocks(markdown: string): readonly ProseBlock[] {
  let blocks: readonly Draft[] = [];
  for (const line of markdown.replaceAll("\r\n", "\n").split("\n")) {
    blocks = withLine(blocks, lineOf(line));
  }
  return blocks.filter((block): block is ProseBlock => block.kind !== "break");
}

/** A run of a line's text: plain, bold, code, or a link. */
type ProseRun =
  | { readonly kind: "text" | "bold" | "code"; readonly text: string }
  | { readonly kind: "link"; readonly text: string; readonly href: string };

const inline =
  /\*\*(?<bold>[^*]+)\*\*|`(?<code>[^`]+)`|\[(?<label>[^\]]+)\]\((?<href>https?:\/\/[^)\s]+)\)/gu;

function runOf(match: RegExpExecArray): ProseRun {
  const { bold, code, label, href } = match.groups ?? {};
  if (bold !== undefined) {
    return { kind: "bold", text: bold };
  }
  if (code !== undefined) {
    return { kind: "code", text: code };
  }
  return { href: href ?? "", kind: "link", text: label ?? "" };
}

/** A line's bold, code and links, the rest as it is. Only an http or https link is a link. */
function proseRuns(text: string): readonly ProseRun[] {
  const runs: ProseRun[] = [];
  let at = 0;
  for (const match of text.matchAll(inline)) {
    if (match.index > at) {
      runs.push({ kind: "text", text: text.slice(at, match.index) });
    }
    runs.push(runOf(match));
    at = match.index + match[0].length;
  }
  if (at < text.length) {
    runs.push({ kind: "text", text: text.slice(at) });
  }
  return runs;
}

/** Lines and characters past which a long field starts folded. */
const foldLines = 8;
const foldCharacters = 600;

/** Whether a long field is long enough to fold behind "Show more". */
function isLong(text: string): boolean {
  return text.length > foldCharacters || text.split("\n").length > foldLines;
}

export { isLong, proseBlocks, proseRuns, type ProseBlock, type ProseRun };
