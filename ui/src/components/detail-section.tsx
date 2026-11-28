/* The small parts every block of the details shares: a section under its quiet label, folding in the panel and
 * remembering whether it was open while the app stays open; the quiet "go" arrow beside a value that edits on click;
 * and a value that opens its editor. */

import { ArrowRightIcon, Button, ChevronDownIcon, ChevronRightIcon } from "@basis/ui";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import type { ReactElement, ReactNode } from "react";

import type { Field } from "#api/client.ts";
import { fieldLabels } from "#board/edits.ts";
import type { DetailEdits, GoTarget } from "#components/detail-actions.ts";

/** Which sections are open, by name, for as long as the app is open: a section folded on one item stays folded on
 * the next. */
const remembered = new Map<string, boolean>();

function Aside({ children }: { readonly children: ReactNode }): ReactElement | null {
  return children === undefined || children === null ? null : (
    <span className="ml-auto flex items-center gap-1">{children}</span>
  );
}

/** A block of the details under its label. `folds` makes the label a button that shows and hides the block, as the
 * panel does, under a third-level heading below the item's title; on the page every block stays open, under a
 * second-level heading below the page's. `aside` sits at the label's end, such as a button. */
function Section({
  name,
  title,
  folds,
  aside,
  children,
}: {
  /** The key it is remembered under. */
  readonly name: string;
  readonly title: string;
  readonly folds: boolean;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  const [open, setOpen] = useState(() => remembered.get(name) ?? true);
  const body = useId();
  if (!folds) {
    return (
      <section aria-label={title} className="flex min-w-0 flex-col gap-2">
        <div className="flex min-h-6 items-center gap-2">
          <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {title}
          </h2>
          <Aside>{aside}</Aside>
        </div>
        {children}
      </section>
    );
  }
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2 border-t border-border pt-2">
      <div className="flex min-h-6 items-center gap-2">
        <h3 className="flex">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? body : undefined}
            className="-ml-1 inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-sm pr-1 pl-0.5 text-xs font-medium tracking-wide text-muted-foreground uppercase outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              remembered.set(name, !open);
              setOpen(!open);
            }}
          >
            {open ? (
              <ChevronDownIcon aria-hidden className="size-3.5" />
            ) : (
              <ChevronRightIcon aria-hidden className="size-3.5" />
            )}
            {title}
          </button>
        </h3>
        {open ? <Aside>{aside}</Aside> : null}
      </div>
      {open ? (
        <div id={body} className="flex min-w-0 flex-col gap-2">
          {children}
        </div>
      ) : null}
    </section>
  );
}

/** The quiet arrow beside a value that leads to what the value is: a person's page, a sprint, Items filtered by it.
 * Hidden until its row is hovered or it has focus on a wide screen, always shown on a narrow one, always in the tab
 * order. Its row is the nearest `group`. */
function GoLink({
  target,
  label,
}: {
  readonly target: GoTarget;
  readonly label: string;
}): ReactElement {
  return (
    <Link
      {...target}
      aria-label={label}
      title={label}
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring md:opacity-0 md:group-hover:opacity-100"
    >
      <ArrowRightIcon aria-hidden className="size-3.5" />
    </Link>
  );
}

/** A field's value, as a quiet button that opens its editor when the details can edit; plain text when not. */
function Editable({
  field,
  edits,
  children,
  label,
}: {
  readonly field: Field;
  readonly edits: DetailEdits;
  readonly children: ReactNode;
  /** The button's title, when "Change area" is not the right words. */
  readonly label?: string;
}): ReactElement {
  const open = edits.onEditField;
  if (open === undefined) {
    return <span className="inline-flex min-h-6 min-w-0 items-center">{children}</span>;
  }
  return (
    <Button
      variant="ghost"
      size="xs"
      title={label ?? `Change ${fieldLabels[field].toLowerCase()}`}
      className="max-w-full min-w-0"
      onClick={() => {
        open(field);
      }}
    >
      {/* The button names what it changes, not only the value it shows. */}
      <span className="sr-only">{label ?? `Change ${fieldLabels[field].toLowerCase()}`}: </span>
      {children}
    </Button>
  );
}

export { Editable, GoLink, Section };
