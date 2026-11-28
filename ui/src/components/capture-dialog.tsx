/* A new work item. Quick capture (`+`) asks for a title and nothing else, and files it as the TUI does: an Issue, on
 * me, in the current sprint, tagged `inbox`. The full form (`n`) asks for the type, assignee, sprint, area and
 * priority too, and with a parent named (`N`) files the item under it in the parent's area and sprint. */

import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  NativeSelect,
  NativeSelectOption,
} from "@basis/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import type { CreateBody, RowOutput, SnapshotOutput } from "#api/client.ts";
import { leaf } from "#board/rows.ts";

interface CaptureProps {
  readonly snapshot: SnapshotOutput;
  /** Ask for every field, not the title alone. */
  readonly full: boolean;
  /** The work item the new one goes under. */
  readonly parent: RowOutput | undefined;
  readonly onCreate: (body: CreateBody) => void;
  readonly onClose: () => void;
}

function currentSprint(snapshot: SnapshotOutput): string | null {
  return snapshot.iterations.find((iteration) => iteration.bucket === "current")?.path ?? null;
}

function types(snapshot: SnapshotOutput): readonly string[] {
  const all = snapshot.states.map((entry) => entry.type).filter((type) => type !== "Epic");
  return all.length === 0 ? ["Issue"] : all;
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly { readonly label: string; readonly value: string }[];
  readonly onChange: (value: string) => void;
}): ReactElement {
  const id = `capture-${label.toLowerCase()}`;
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}

/** What a new item under `parent` is: a Task under an Issue, an Issue under an Epic or at the top. */
function childType(parent: RowOutput | undefined): string {
  return parent === undefined || parent.type === "Epic" ? "Issue" : "Task";
}

function headingOf(full: boolean, parent: RowOutput | undefined): string {
  if (parent !== undefined) {
    return `New child of #${String(parent.id)}`;
  }
  return full ? "New work item" : "Quick capture";
}

function initialBody(snapshot: SnapshotOutput, parent: RowOutput | undefined): CreateBody {
  return {
    area: parent?.area ?? null,
    assignee: snapshot.me,
    iteration: parent?.iteration ?? currentSprint(snapshot),
    parent: parent?.id ?? null,
    priority: 2,
    tags: null,
    title: "",
    type: childType(parent),
  };
}

function FullFields({
  snapshot,
  body,
  change,
}: {
  readonly snapshot: SnapshotOutput;
  readonly body: CreateBody;
  readonly change: (next: Partial<CreateBody>) => void;
}): ReactElement {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Select
        label="Type"
        value={body.type}
        options={types(snapshot).map((type) => ({ label: type, value: type }))}
        onChange={(type) => {
          change({ type });
        }}
      />
      <Select
        label="Assignee"
        value={body.assignee ?? ""}
        options={[
          { label: "Unassigned", value: "" },
          ...snapshot.people.map((person) => ({ label: person, value: person })),
        ]}
        onChange={(assignee) => {
          change({ assignee: assignee === "" ? null : assignee });
        }}
      />
      <Select
        label="Sprint"
        value={body.iteration ?? ""}
        options={[
          // With no current sprint the item is filed with none, which the select says rather than showing a sprint.
          { label: "No sprint", value: "" },
          ...snapshot.iterations.map((iteration) => ({
            label: `${iteration.name}${iteration.bucket === null ? "" : ` · ${iteration.bucket}`}`,
            value: iteration.path,
          })),
        ]}
        onChange={(iteration) => {
          change({ iteration: iteration === "" ? null : iteration });
        }}
      />
      <Select
        label="Area"
        value={body.area ?? ""}
        options={[
          { label: "The project's", value: "" },
          ...snapshot.areas.map((area) => ({ label: leaf(area), value: area })),
        ]}
        onChange={(area) => {
          change({ area: area === "" ? null : area });
        }}
      />
      <Select
        label="Priority"
        value={String(body.priority ?? 2)}
        options={["1", "2", "3", "4"].map((priority) => ({
          label: `P${priority}`,
          value: priority,
        }))}
        onChange={(priority) => {
          change({ priority: Number(priority) });
        }}
      />
    </div>
  );
}

function CaptureDialog({ snapshot, full, parent, onCreate, onClose }: CaptureProps): ReactElement {
  const [body, setBody] = useState<CreateBody>(() => initialBody(snapshot, parent));
  const change = (next: Partial<CreateBody>): void => {
    setBody((before) => ({ ...before, ...next }));
  };
  const heading = headingOf(full, parent);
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
            <DialogTitle>{heading}</DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              onCreate(full ? body : { ...body, tags: "inbox" });
            }}
          >
            <Input
              aria-label="Title"
              placeholder={
                full
                  ? "Title"
                  : "An Issue on you, in the current sprint, tagged inbox — type a title"
              }
              value={body.title}
              onChange={(event) => {
                change({ title: event.target.value });
              }}
            />
            {full ? <FullFields snapshot={snapshot} body={body} change={change} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={body.title.trim() === ""}>
                Create
              </Button>
            </DialogFooter>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export { CaptureDialog };
