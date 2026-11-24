/* The landing page. Today, the landing page the plan settles on, is phase 4's; until it is built the board opens on
 * Items, on Mine, as the TUI's first run does. */

import { Navigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

function HomePage(): ReactElement {
  return <Navigate replace to="/items" search={{ query: "assignee:@me" }} />;
}

export { HomePage };
