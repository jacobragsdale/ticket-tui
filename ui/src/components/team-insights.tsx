/* The Team page's insights panel, asked for only while it is shown. */

import type { ReactElement } from "react";

import { useInsights } from "#board/insights.ts";
import { useBoard } from "#board/store.ts";
import { InsightsPanel } from "#components/insights-panel.tsx";

function TeamInsights({ shown }: { readonly shown: boolean }): ReactElement | null {
  const insights = useInsights(useBoard().snapshot?.seq, shown);
  return shown && insights !== undefined ? <InsightsPanel insights={insights} /> : null;
}

export { TeamInsights };
