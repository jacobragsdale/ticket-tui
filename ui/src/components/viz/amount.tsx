/* A chart's number on the page, written as its words are: a whole number with no decimals unless the chart is told
 * otherwise, through Num. */

import { Num } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";
import type { ReactElement } from "react";

import { formatFor } from "#components/viz/text.ts";

function Amount({
  value,
  format,
}: {
  readonly value: number;
  readonly format?: NumberFormat | undefined;
}): ReactElement {
  return <Num value={value} {...formatFor(value, format)} />;
}

export { Amount };
