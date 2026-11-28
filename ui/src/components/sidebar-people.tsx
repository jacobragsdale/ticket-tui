/* The sidebar's People: the team's roster, me first, each with their initials and their work in progress, which turns
 * amber past the board's WIP limit, each opening their page. The page shown's person is marked. */

import {
  Avatar,
  AvatarFallback,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@basis/ui";
import { Link, useParams } from "@tanstack/react-router";
import { useMemo } from "react";
import type { ReactElement } from "react";

import { inProgressByPerson } from "#board/badges.ts";
import { initials } from "#board/rows.ts";
import { useBoard } from "#board/store.ts";
import { SectionLabel } from "#components/sidebar-label.tsx";

function SidebarPeople(): ReactElement | null {
  const { snapshot } = useBoard();
  const shown = useParams({ strict: false }).name;
  const rows = snapshot?.rows;
  const doing = useMemo(() => inProgressByPerson(rows ?? []), [rows]);
  if (snapshot === undefined || snapshot.roster.length === 0) {
    return null;
  }
  const { me, roster, settings } = snapshot;
  const people =
    me !== null && roster.includes(me) ? [me, ...roster.filter((name) => name !== me)] : roster;
  return (
    <SidebarGroup>
      <SidebarGroupLabel>
        <SectionLabel>People</SectionLabel>
      </SidebarGroupLabel>
      <SidebarMenu>
        {people.map((name) => {
          const count = doing.get(name) ?? 0;
          const over = count > settings.wipLimit;
          return (
            <SidebarMenuItem key={name}>
              <SidebarMenuButton
                isActive={shown === name}
                tooltip={name}
                render={<Link to="/people/$name" params={{ name }} />}
              >
                <Avatar size="sm" aria-hidden>
                  <AvatarFallback>{initials(name)}</AvatarFallback>
                </Avatar>
                <span>{name === me ? `${name} (me)` : name}</span>
              </SidebarMenuButton>
              {count > 0 ? (
                <SidebarMenuBadge
                  title={`${String(count)} in progress${over ? `, past the limit of ${String(settings.wipLimit)}` : ""}`}
                >
                  <span className={over ? "text-warning tabular-nums" : "tabular-nums"}>
                    {count}
                  </span>
                </SidebarMenuBadge>
              ) : null}
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}

export { SidebarPeople };
