/* The editor for one field of the chosen work items, as the TUI's pickers are: a searchable list for a field with a
 * set of values (state, assignee, priority, sprint, area), the value the item has marked, and a one-line form for a
 * field of free text (title, tags). Choosing a value writes it; Escape changes nothing. */

import {
  Button,
  CommandDialog,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@basis/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import type { Field, RowOutput, SnapshotOutput } from "#api/client.ts";
import { fieldLabels, subjectOf } from "#board/edits.ts";
import { leaf } from "#board/rows.ts";

/** One value a field can take: what is shown, and what is written (`null` clears it). */
interface Choice {
  readonly label: string;
  readonly value: string | null;
  readonly hint?: string;
}

const bucketOrder = { backlog: 2, current: 0, future: 1, past: 3 } as const;

function stateChoices(snapshot: SnapshotOutput, rows: readonly RowOutput[]): readonly Choice[] {
  const type = rows[0]?.type;
  const states =
    snapshot.states.find((entry) => entry.type === type)?.states ??
    snapshot.states.flatMap((entry) => entry.states);
  const seen = new Set<string>();
  return states.flatMap((state) => {
    if (seen.has(state.name)) {
      return [];
    }
    seen.add(state.name);
    return [{ hint: state.category, label: state.name, value: state.name }];
  });
}

function iterationChoices(snapshot: SnapshotOutput): readonly Choice[] {
  return snapshot.iterations
    .toSorted((left, right) => {
      const rank =
        (bucketOrder[left.bucket ?? "backlog"] ?? 2) -
        (bucketOrder[right.bucket ?? "backlog"] ?? 2);
      return rank === 0 ? (right.start ?? "").localeCompare(left.start ?? "") : rank;
    })
    .map((iteration) => ({
      hint: iteration.bucket ?? "",
      label: iteration.name,
      value: iteration.path,
    }));
}

function personChoices(snapshot: SnapshotOutput): readonly Choice[] {
  const { me } = snapshot;
  const others = snapshot.people.filter((person) => person !== me);
  return [
    { label: "Unassigned", value: null },
    ...(me === null ? [] : [{ hint: "me", label: me, value: me }]),
    ...others.map((person) => ({ label: person, value: person })),
  ];
}

const priorityChoices: readonly Choice[] = [
  { label: "P1", value: "1" },
  { label: "P2", value: "2" },
  { label: "P3", value: "3" },
  { label: "P4", value: "4" },
  { label: "Clear", value: null },
];

/** The values each field offers, or `undefined` for a field of free text. */
const choosers: Readonly<
  Record<
    Field,
    ((snapshot: SnapshotOutput, rows: readonly RowOutput[]) => readonly Choice[]) | undefined
  >
> = {
  acceptanceCriteria: undefined,
  area: (snapshot) =>
    snapshot.areas.map((area) => ({ hint: area, label: leaf(area), value: area })),
  assignee: (snapshot) => personChoices(snapshot),
  description: undefined,
  iteration: (snapshot) => iterationChoices(snapshot),
  priority: () => priorityChoices,
  state: (snapshot, rows) => stateChoices(snapshot, rows),
  tags: undefined,
  title: undefined,
};

function choicesFor(
  field: Field,
  snapshot: SnapshotOutput,
  rows: readonly RowOutput[],
): readonly Choice[] | undefined {
  return choosers[field]?.(snapshot, rows);
}

/** What a field reads on a row, as its editor writes it. */
function currentValue(field: Field, row: RowOutput | undefined): string | null {
  if (row === undefined) {
    return null;
  }
  const values: Readonly<Record<Field, string | null>> = {
    acceptanceCriteria: null,
    area: row.area,
    assignee: row.assignee,
    description: null,
    iteration: row.iteration,
    priority: row.priority === null ? null : String(row.priority),
    state: row.state,
    tags: row.tags.join("; "),
    title: row.title,
  };
  return values[field];
}

interface EditorProps {
  readonly field: Field;
  readonly rows: readonly RowOutput[];
  readonly snapshot: SnapshotOutput;
  readonly onPick: (value: string | null) => void;
  readonly onClose: () => void;
}

/** What a text field's editor starts from: the items' value when they share one, else nothing, so saving several
 * items' title or tags never copies the first one's onto the rest unseen. */
function sharedValue(field: Field, rows: readonly RowOutput[]): string {
  const first = currentValue(field, rows[0]) ?? "";
  return rows.every((row) => (currentValue(field, row) ?? "") === first) ? first : "";
}

function TextEditor({ field, rows, onPick, onClose }: Omit<EditorProps, "snapshot">): ReactElement {
  const initial = sharedValue(field, rows);
  const [text, setText] = useState(initial);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent>
        <div className="contents proportional-nums">
          <DialogHeader>
            <DialogTitle>
              {fieldLabels[field]} · {subjectOf(rows.map((row) => row.id))}
            </DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (text === initial) {
                onClose();
              } else {
                onPick(text);
              }
            }}
          >
            <Input
              aria-label={fieldLabels[field]}
              value={text}
              placeholder={field === "tags" ? "a; b; c" : ""}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit">Save</Button>
            </DialogFooter>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditorDialog(props: EditorProps): ReactElement {
  const choices = choicesFor(props.field, props.snapshot, props.rows);
  if (choices === undefined) {
    return (
      <TextEditor
        field={props.field}
        rows={props.rows}
        onPick={props.onPick}
        onClose={props.onClose}
      />
    );
  }
  const now = props.rows.length === 1 ? currentValue(props.field, props.rows[0]) : undefined;
  return (
    <CommandDialog
      open
      title={`${fieldLabels[props.field]} · ${subjectOf(props.rows.map((row) => row.id))}`}
      onOpenChange={(open) => {
        if (!open) {
          props.onClose();
        }
      }}
    >
      <div className="contents proportional-nums">
        <Command
          label={`${fieldLabels[props.field]} · ${subjectOf(props.rows.map((row) => row.id))}`}
        >
          <CommandInput
            placeholder={`${fieldLabels[props.field]} for ${subjectOf(props.rows.map((row) => row.id))}`}
          />
          <CommandList>
            <CommandEmpty>Nothing matches.</CommandEmpty>
            <CommandGroup heading={fieldLabels[props.field]}>
              {choices.map((choice) => (
                <CommandItem
                  key={choice.value ?? "\u0000none"}
                  value={`${choice.label} ${choice.hint ?? ""}`}
                  onSelect={() => {
                    props.onPick(choice.value);
                  }}
                >
                  <span className="flex-1">
                    {choice.label}
                    {choice.value === now ? " ✓" : ""}
                  </span>
                  {choice.hint === undefined ? null : (
                    <span className="text-xs text-muted-foreground">{choice.hint}</span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </div>
    </CommandDialog>
  );
}

export { EditorDialog };
