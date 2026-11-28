/* The editable parts of a work item's details: its fields, each a button that opens its editor; a long field, its
 * text or the composer on its Markdown; and the comment box. Each is plain text when the page gives no way to edit. */

import { Button, DateTime, DescriptionList } from "@basis/ui";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";

import type { Field, RowOutput } from "#api/client.ts";
import { fieldLabels } from "#board/edits.ts";
import { leaf } from "#board/rows.ts";
import { CodeChip, PriorityChip, StateChip } from "#components/chips.tsx";
import { Composer } from "#components/composer.tsx";

function Heading({ children }: { readonly children: ReactNode }): ReactElement {
  return <h3 className="pt-2 text-xs font-medium text-muted-foreground uppercase">{children}</h3>;
}

function Text({ text, empty }: { readonly text: string; readonly empty: string }): ReactElement {
  return text.trim() === "" ? (
    <p className="text-sm text-muted-foreground">{empty}</p>
  ) : (
    <p className="text-sm whitespace-pre-wrap">{text}</p>
  );
}

/** What the panel can change, when the page gives it a way to. */
interface DetailEdits {
  readonly onEditField?: ((field: Field) => void) | undefined;
  readonly onSaveText?:
    | ((field: "description" | "acceptanceCriteria", text: string) => void)
    | undefined;
  readonly onComment?: ((text: string) => void) | undefined;
}

/** A field's value, as a button that opens its editor when the panel can edit. */
function Editable({
  field,
  edits,
  children,
}: {
  readonly field: Field;
  readonly edits: DetailEdits;
  readonly children: ReactNode;
}): ReactElement {
  const open = edits.onEditField;
  if (open === undefined) {
    return <span>{children}</span>;
  }
  return (
    <Button
      variant="ghost"
      size="xs"
      title={`Change ${fieldLabels[field].toLowerCase()}`}
      onClick={() => {
        open(field);
      }}
    >
      {children}
    </Button>
  );
}

function Fields({
  row,
  edits,
}: {
  readonly row: RowOutput;
  readonly edits: DetailEdits;
}): ReactElement {
  return (
    <DescriptionList
      items={[
        {
          description: (
            <Editable field="state" edits={edits}>
              <StateChip state={row.state} category={row.category} />
            </Editable>
          ),
          term: "State",
        },
        {
          description: (
            <Editable field="assignee" edits={edits}>
              {row.assignee ?? "Unassigned"}
            </Editable>
          ),
          term: "Assignee",
        },
        {
          description: (
            <Editable field="priority" edits={edits}>
              {row.priority === null ? "None" : <PriorityChip priority={row.priority} />}
            </Editable>
          ),
          term: "Priority",
        },
        {
          description: (
            <Editable field="iteration" edits={edits}>
              {leaf(row.iteration)}
            </Editable>
          ),
          term: "Sprint",
        },
        {
          description: (
            <Editable field="area" edits={edits}>
              {leaf(row.area)}
            </Editable>
          ),
          term: "Area",
        },
        {
          description: (
            <Editable field="tags" edits={edits}>
              {row.tags.length === 0 ? "None" : row.tags.join(", ")}
            </Editable>
          ),
          term: "Tags",
        },
        { description: row.code === "none" ? "None" : <CodeChip code={row.code} />, term: "Code" },
        { description: <DateTime value={row.changedAt} />, term: "Changed" },
      ]}
    />
  );
}

/** A long field: its text, and with an edit button, the composer on its Markdown in its place. */
function LongField({
  title,
  field,
  text,
  markdown,
  empty,
  edits,
}: {
  readonly title: string;
  readonly field: "description" | "acceptanceCriteria";
  readonly text: string;
  readonly markdown: string;
  readonly empty: string;
  readonly edits: DetailEdits;
}): ReactElement {
  const [editing, setEditing] = useState(false);
  const save = edits.onSaveText;
  return (
    <>
      <Heading>
        {title}{" "}
        {save === undefined || editing ? null : (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              setEditing(true);
            }}
          >
            Edit
          </Button>
        )}
      </Heading>
      {editing && save !== undefined ? (
        <Composer
          label={title}
          initial={markdown}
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
        <Text text={text} empty={empty} />
      )}
    </>
  );
}

function CommentBox({ edits }: { readonly edits: DetailEdits }): ReactElement | null {
  const [open, setOpen] = useState(false);
  const post = edits.onComment;
  if (post === undefined) {
    return null;
  }
  return open ? (
    <Composer
      label="Comment"
      initial=""
      action="Post"
      onCancel={() => {
        setOpen(false);
      }}
      onSave={(text) => {
        setOpen(false);
        post(text);
      }}
    />
  ) : (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        setOpen(true);
      }}
    >
      Add a comment…
    </Button>
  );
}

export { CommentBox, Fields, LongField, type DetailEdits };
