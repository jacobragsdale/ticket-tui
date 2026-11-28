/* The words a chart says about its numbers: an amount with its unit, a name with its amount, and a list of them for
 * an accessible name. Every number goes through numberText, so it reads as the page shows it. */

import { numberText } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";

const whole: NumberFormat = { decimals: 0 };

/** How a value is written unless the chart is told: a whole number with no decimals, any other by the formatter's
 * default for a double, two. A chart of hours that wants one decimal says `format={{ decimals: 1 }}`. */
function formatFor(value: number, format: NumberFormat | undefined): NumberFormat | undefined {
  return format ?? (Number.isInteger(value) ? whole : undefined);
}

/** Whether a chart's axis counts in whole steps: its numbers are written with no decimals, as they are unless told. */
function wholeSteps(format: NumberFormat | undefined): boolean {
  return format?.decimals === undefined || format.decimals === 0;
}

/** An amount with its unit, when it has one: `43 h`, `31`. */
function amount(value: number, format?: NumberFormat, unit?: string): string {
  const text = numberText(value, formatFor(value, format));
  return unit === undefined || unit === "" ? text : `${text} ${unit}`;
}

/** A name with its amount: `To do: 31`. */
function labelled(label: string, value: number, format?: NumberFormat, unit?: string): string {
  return `${label}: ${amount(value, format, unit)}`;
}

/** Name–amount pairs joined for an accessible name: `To do 31, Doing 10, Done 16`. */
function listed(
  entries: readonly { readonly label: string; readonly value: number }[],
  format?: NumberFormat,
  unit?: string,
): string {
  return entries.map((entry) => `${entry.label} ${amount(entry.value, format, unit)}`).join(", ");
}

export { amount, formatFor, labelled, listed, wholeSteps };
