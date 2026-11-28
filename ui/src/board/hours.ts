/* Hours, as the server reads them through the time interface: by person and day, required, logged and proposed. A
 * log, an accepted proposal or a copied day asks again at once. */

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { getHours, logHours } from "#api/client.ts";
import type { HoursAction, HoursOutput } from "#api/client.ts";

/** One person's hours (`me`, `team`, or a name) over this week or the last two working weeks. */
function useHours(
  person: string,
  span: "week" | "fortnight",
  seq: number | undefined,
): HoursOutput | undefined {
  const answer = useQuery({
    enabled: seq !== undefined,
    queryFn: async () => {
      const response = await getHours({ person, range: span });
      return response.data;
    },
    queryKey: ["hours", person, span, seq],
    staleTime: 30_000,
  });
  return answer.data;
}

function useLogHours(): (action: HoursAction) => void {
  const client = useQueryClient();
  return (action) => {
    logHours(action)
      .then(async () => client.invalidateQueries({ queryKey: ["hours"] }))
      .catch(reportError);
  };
}

const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** A day as a column heading: `Tue 24`. */
function dayLabel(date: string): string {
  const day = new Date(`${date}T12:00:00`);
  return `${weekdayNames[day.getDay()] ?? ""} ${String(day.getDate())}`;
}

export { dayLabel, useHours, useLogHours };
