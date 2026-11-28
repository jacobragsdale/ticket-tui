/* One panel of the Insights dashboard: a quiet card with its heading in the house style, an optional control beside it,
 * an optional sentence under it where the reading is not obvious, and its chart. */

import { Card, CardContent } from "@basis/ui";
import type { ReactElement, ReactNode } from "react";

function InsightsPanel({
  title,
  note,
  control,
  className,
  children,
}: {
  readonly title: string;
  /** A sentence on how to read the chart, only where that is not obvious. */
  readonly note?: ReactNode;
  readonly control?: ReactNode;
  /** Its place in the grid, such as `lg:col-span-2`. */
  readonly className?: string | undefined;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section aria-label={title} className={className}>
      <Card size="sm" className="h-full">
        <CardContent>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {title}
              </h2>
              {control}
            </div>
            {note === undefined ? null : (
              <p className="-mt-2 text-xs text-muted-foreground">{note}</p>
            )}
            {children}
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

export { InsightsPanel };
