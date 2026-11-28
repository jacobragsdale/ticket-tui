/* A long field, description or acceptance criteria, as readable prose: its Markdown drawn as paragraphs, headings and
 * lists, with bold, code and links, folded to a few lines behind "Show more" when long; Edit puts the composer on its
 * Markdown in its place. */

import { Button } from "@basis/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import { isLong, proseBlocks, proseRuns } from "#components/detail-prose-model.ts";
import type { ProseBlock } from "#components/detail-prose-model.ts";
import { Composer } from "#components/composer.tsx";
import { useReturnFocus } from "#components/return-focus.ts";
import { Section } from "#components/detail-section.tsx";
import type { DetailEdits } from "#components/detail-actions.ts";

function Runs({ text }: { readonly text: string }): ReactElement {
  return (
    <>
      {proseRuns(text).map((run, index) => {
        const key = `${String(index)}-${run.kind}`;
        if (run.kind === "bold") {
          return (
            <strong key={key} className="font-semibold">
              {run.text}
            </strong>
          );
        }
        if (run.kind === "code") {
          return (
            <code key={key} className="rounded-sm bg-muted px-1 text-xs">
              {run.text}
            </code>
          );
        }
        if (run.kind === "link") {
          return (
            <a
              key={key}
              href={run.href}
              target="_blank"
              rel="noreferrer"
              className="text-primary underline underline-offset-2"
            >
              {run.text}
            </a>
          );
        }
        return <span key={key}>{run.text}</span>;
      })}
    </>
  );
}

function Block({ block }: { readonly block: ProseBlock }): ReactElement {
  if (block.kind === "heading") {
    return (
      <p className="font-semibold">
        <Runs text={block.text} />
      </p>
    );
  }
  if (block.kind === "list") {
    const items = block.items.map((item, index) => (
      // The items of a list have no identity but their place.
      <li key={`${String(index)}-${item}`}>
        <Runs text={item} />
      </li>
    ));
    return block.ordered ? (
      <ol className="flex list-decimal flex-col gap-0.5 pl-5">{items}</ol>
    ) : (
      <ul className="flex list-disc flex-col gap-0.5 pl-5">{items}</ul>
    );
  }
  return (
    <p className="whitespace-pre-wrap">
      <Runs text={block.text} />
    </p>
  );
}

/** Markdown as prose, folded behind "Show more" when long. */
function Prose({
  markdown,
  empty,
}: {
  readonly markdown: string;
  readonly empty: string;
}): ReactElement {
  const long = isLong(markdown);
  const [open, setOpen] = useState(false);
  if (markdown.trim() === "") {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <div
        className={
          long && !open
            ? "flex max-h-32 min-w-0 flex-col gap-2 overflow-hidden text-sm leading-relaxed break-words"
            : "flex min-w-0 flex-col gap-2 text-sm leading-relaxed break-words"
        }
      >
        {proseBlocks(markdown).map((block, index) => (
          <Block key={`${String(index)}-${block.kind}`} block={block} />
        ))}
      </div>
      {long ? (
        <Button
          variant="link"
          size="xs"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? "Show less" : "Show more"}
        </Button>
      ) : null}
    </div>
  );
}

/** A long field under its label: its prose, or the composer on its Markdown while it is edited. */
function LongField({
  title,
  field,
  text,
  markdown,
  empty,
  edits,
  folds,
}: {
  readonly title: string;
  readonly field: "description" | "acceptanceCriteria";
  readonly text: string;
  readonly markdown: string;
  readonly empty: string;
  readonly edits: DetailEdits;
  readonly folds: boolean;
}): ReactElement {
  const [editing, setEditing] = useState(false);
  const trigger = useReturnFocus(editing);
  const save = edits.onSaveText;
  // The Markdown is read from the field's HTML; a field with text and no Markdown shows its text.
  const shown = markdown.trim() === "" ? text : markdown;
  return (
    <Section
      name={field}
      title={title}
      folds={folds}
      aside={
        save === undefined || editing ? null : (
          <Button
            ref={trigger}
            variant="ghost"
            size="xs"
            aria-label={`Edit ${title.toLowerCase()}`}
            onClick={() => {
              setEditing(true);
            }}
          >
            Edit
          </Button>
        )
      }
    >
      {editing && save !== undefined ? (
        <Composer
          label={title}
          initial={shown}
          action="Save"
          onCancel={() => {
            setEditing(false);
          }}
          onSave={(next) => {
            setEditing(false);
            save(field, next);
          }}
        />
      ) : (
        <Prose markdown={shown} empty={empty} />
      )}
    </Section>
  );
}

export { LongField };
