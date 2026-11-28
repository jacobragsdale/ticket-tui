/* One work item's details, as the panel beside a list and the item's own page show them. The header (its ancestors,
 * type, id, title, and state, assignee and sprint), its properties, how it has flowed, its family, its code, its
 * description and acceptance criteria, its activity, and where to go next. The panel is one column of sections that
 * fold; the page puts the reading in a main column and the facts in a rail beside it. Comments and history are read
 * from Azure DevOps when they are behind the item, as the TUI reads them, and the details ask again until they land. */

import {
  ButtonLink,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  ErrorAlert,
  Skeleton,
  isApiError,
} from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import { getGetItemQueryKey, useGetItem } from "#api/client.ts";
import type { ItemDetailOutput, RowOutput, SnapshotOutput } from "#api/client.ts";
import { useEdits } from "#board/edits.ts";
import { useBoard } from "#board/store.ts";
import { DetailActivity } from "#components/detail-activity.tsx";
import { DetailDevelopment } from "#components/detail-development.tsx";
import { hasDevelopment } from "#components/detail-model.ts";
import { DetailFamily } from "#components/detail-family.tsx";
import { DetailFlow } from "#components/detail-flow.tsx";
import { DetailHeader } from "#components/detail-header.tsx";
import { DetailNext } from "#components/detail-next.tsx";
import { DetailProperties } from "#components/detail-properties.tsx";
import { LongField } from "#components/detail-prose.tsx";
import { Section } from "#components/detail-section.tsx";
import type { DetailEdits } from "#components/detail-actions.ts";

/** How often the details ask again while comments and history are being read, in milliseconds. */
const detailsPollEvery = 1000;

const notFound = 404;

interface Parts {
  readonly detail: ItemDetailOutput;
  readonly snapshot: SnapshotOutput | undefined;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly edits: DetailEdits;
  readonly handleChoose: ((id: number) => void) | undefined;
  readonly handleStart: (() => void) | undefined;
}

/** The blocks both layouts show, each in its section; `folds` for the panel's folding sections. */
function blocks(
  { detail, snapshot, byId, edits, handleChoose, handleStart }: Parts,
  folds: boolean,
): Readonly<Record<string, ReactNode>> {
  const hasFamily = detail.ancestors.length > 0 || detail.children.length > 0;
  return {
    activity: <DetailActivity detail={detail} snapshot={snapshot} edits={edits} folds={folds} />,
    criteria: (
      <LongField
        title="Acceptance criteria"
        field="acceptanceCriteria"
        text={detail.acceptanceCriteria}
        markdown={detail.acceptanceCriteriaMarkdown}
        empty="No acceptance criteria"
        edits={edits}
        folds={folds}
      />
    ),
    description: (
      <LongField
        title="Description"
        field="description"
        text={detail.description}
        markdown={detail.descriptionMarkdown}
        empty="No description"
        edits={edits}
        folds={folds}
      />
    ),
    development: hasDevelopment(detail) ? (
      <Section name="development" title="Development" folds={folds}>
        <DetailDevelopment detail={detail} />
      </Section>
    ) : null,
    family:
      hasFamily || edits.onNewChild !== undefined ? (
        <Section name="family" title="Family" folds={folds}>
          <DetailFamily detail={detail} byId={byId} edits={edits} onChoose={handleChoose} />
        </Section>
      ) : null,
    flow: (
      <Section name="flow" title="Flow" folds={folds}>
        <DetailFlow detail={detail} />
      </Section>
    ),
    next: (
      <Section name="next" title="Next steps" folds={folds}>
        <DetailNext row={detail.row} onStart={handleStart} />
      </Section>
    ),
  };
}

function PanelLayout({ parts }: { readonly parts: Parts }): ReactElement {
  const shown = blocks(parts, true);
  return (
    <article
      className="flex min-w-0 flex-col gap-3 pb-6"
      aria-label={`${String(parts.detail.row.id)} ${parts.detail.row.title}`}
    >
      <DetailHeader detail={parts.detail} edits={parts.edits} onChoose={parts.handleChoose} />
      <DetailProperties row={parts.detail.row} edits={parts.edits} />
      {shown["flow"]}
      {shown["family"]}
      {shown["development"]}
      {shown["description"]}
      {shown["criteria"]}
      {shown["activity"]}
      {shown["next"]}
    </article>
  );
}

function PageLayout({ parts }: { readonly parts: Parts }): ReactElement {
  const shown = blocks(parts, false);
  return (
    <article
      className="flex min-w-0 flex-col gap-6 lg:flex-row lg:items-start"
      aria-label={`${String(parts.detail.row.id)} ${parts.detail.row.title}`}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-6 lg:max-w-3xl">
        <DetailHeader
          detail={parts.detail}
          edits={parts.edits}
          onChoose={parts.handleChoose}
          title={false}
        />
        {shown["description"]}
        {shown["criteria"]}
        {shown["activity"]}
      </div>
      <aside
        aria-label="Facts"
        className="flex min-w-0 flex-col gap-5 lg:w-96 lg:shrink-0 lg:border-l lg:border-border lg:pl-6"
      >
        <section aria-label="Properties" className="flex min-w-0 flex-col gap-2">
          <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Properties
          </h2>
          <DetailProperties row={parts.detail.row} edits={parts.edits} />
        </section>
        {shown["flow"]}
        {shown["family"]}
        {shown["development"]}
        {shown["next"]}
      </aside>
    </article>
  );
}

/** An id the server does not hold: say so, and the way back. */
function NotFound({ id }: { readonly id: number | string }): ReactElement {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>No work item {id}</EmptyTitle>
        <EmptyDescription>
          The board holds no item with this id: it may be in another project, or deleted.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <ButtonLink variant="outline" size="sm" render={<Link to="/items" />}>
          Back to Items
        </ButtonLink>
      </EmptyContent>
    </Empty>
  );
}

/** The item's details, asked again when its row's revision moves; the answer before stays until the new one lands, as
 * blanking the details at each edit would drop a draft open in them. */
function useItem(
  id: number,
  row: RowOutput | undefined,
): { readonly detail: ItemDetailOutput | undefined; readonly error: unknown } {
  const itemKey = getGetItemQueryKey(id);
  const item = useGetItem(id, {
    query: {
      placeholderData: (previous, query) =>
        query?.queryKey[0] === itemKey[0] ? previous : undefined,
      queryKey: [...itemKey, row?.rev, row?.detailsRev],
      refetchInterval: (query) =>
        query.state.data?.data.detailsLoading === true ? detailsPollEvery : false,
    },
  });
  return { detail: item.data?.data, error: item.error };
}

/** One work item's details, kept current with its row. */
function Detail({
  id,
  row,
  onChoose,
  layout = "panel",
  ...edits
}: {
  readonly id: number;
  readonly row: RowOutput | undefined;
  /** Opens another item, an ancestor or a child, in the same place: the panel retargets; without it, a link goes to
   * the item's page. */
  readonly onChoose?: ((id: number) => void) | undefined;
  /** `panel`, one folding column beside a list; `page`, a main column and a rail. */
  readonly layout?: "panel" | "page";
} & DetailEdits): ReactElement {
  const board = useBoard();
  const writes = useEdits((other) => board.byId.get(other)?.rev);
  const { detail, error } = useItem(id, row);
  if (detail === undefined) {
    if (error === null) {
      return <Skeleton className="h-40 w-full" />;
    }
    return isApiError(error) && error.status === notFound ? (
      <NotFound id={id} />
    ) : (
      <ErrorAlert error={error} />
    );
  }
  const parts: Parts = {
    byId: board.byId,
    detail,
    edits,
    handleChoose: onChoose,
    handleStart:
      edits.onEditField === undefined
        ? undefined
        : () => {
            writes.start(id).catch(reportError);
          },
    snapshot: board.snapshot,
  };
  /* Keyed by the item, so a draft open in one item's details never carries over to the next item's. */
  return layout === "page" ? (
    <PageLayout key={id} parts={parts} />
  ) : (
    <PanelLayout key={id} parts={parts} />
  );
}

export { Detail, NotFound };
