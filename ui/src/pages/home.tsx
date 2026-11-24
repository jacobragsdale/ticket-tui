/* The landing page: where `[serve] landing` says, Today unless set. */

import { Navigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { useBoard } from "#board/store.ts";

function HomePage(): ReactElement | null {
  const board = useBoard();
  const landing = board.snapshot?.settings.landing;
  if (landing === undefined) {
    return null;
  }
  if (landing === "team") {
    return <Navigate replace to="/team" />;
  }
  return landing === "items" ? (
    <Navigate replace to="/items" search={{ query: "assignee:@me" }} />
  ) : (
    <Navigate replace to="/today" />
  );
}

export { HomePage };
