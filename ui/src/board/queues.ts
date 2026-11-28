/* The two queues the server works out from the rows and this machine's marks: Attention, what needs a conversation,
 * and Today's, what is new to me and the pull requests waiting on me. Each is asked again whenever the rows change,
 * and a mark set from the page asks again at once. */

import { useQueryClient } from "@tanstack/react-query";

import { getAttention, getToday, setMark } from "#api/client.ts";
import type { AttentionOutput, MarkBody, TodayOutput } from "#api/client.ts";
import { useSeqQuery } from "#board/seq-query.ts";

function useAttention(seq: number | undefined): AttentionOutput | undefined {
  return useSeqQuery(["attention"], seq, async () =>
    getAttention().then((response) => response.data),
  ).data;
}

function useToday(seq: number | undefined): TodayOutput | undefined {
  return useSeqQuery(["today"], seq, async () => getToday().then((response) => response.data)).data;
}

/** Sets one mark, then has both queues asked again. */
function useMark(): (body: MarkBody) => void {
  const client = useQueryClient();
  return (body) => {
    setMark(body)
      .then(async () => {
        await client.invalidateQueries({ queryKey: ["attention"] });
        return client.invalidateQueries({ queryKey: ["today"] });
      })
      .catch(reportError);
  };
}

const sunday = 0;
const saturday = 6;
/** The hour a snooze ends on its day, local time. */
const wakeHour = 8;

/** Whether a day is Monday to Friday. */
function workday(day: Date): boolean {
  return day.getDay() !== sunday && day.getDay() !== saturday;
}

/** A date some working days from now, for a snooze. */
function workingDaysFromNow(days: number): string {
  const at = new Date();
  let left = days;
  while (left > 0) {
    at.setDate(at.getDate() + 1);
    if (workday(at)) {
      left -= 1;
    }
  }
  at.setHours(wakeHour, 0, 0, 0);
  return at.toISOString();
}

export { useAttention, useMark, useToday, workday, workingDaysFromNow };
