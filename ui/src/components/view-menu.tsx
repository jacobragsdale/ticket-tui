/* The Items page's views menu: the TUI's built-in views and the saved ones, shared with the TUI, the one showing
 * marked, a dot when the page has moved away from it, and Save, Save as, Revert, Pin and Delete. */

import {
  Button,
  ChevronDownIcon,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@basis/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactElement } from "react";

import type { ViewOutput } from "#api/client.ts";
import { builtInViews } from "#board/rows.ts";
import type { ItemsView } from "#board/search.ts";
import { differs, searchOf, useViewWrites, webOf } from "#board/views.ts";

/** The name a view is saved under. */
function NameDialog({
  initial,
  onSave,
  onClose,
}: {
  readonly initial: string;
  readonly onSave: (name: string) => void;
  readonly onClose: () => void;
}): ReactElement {
  const [name, setName] = useState(initial);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent>
        <div className="contents proportional-nums">
          <DialogHeader>
            <DialogTitle>Save the view as</DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() !== "") {
                onSave(name.trim());
              }
            }}
          >
            <Input
              aria-label="View name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={name.trim() === ""}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function report(promise: Promise<void>): void {
  promise.catch(reportError);
}

function ViewMenu({
  views,
  view,
}: {
  readonly views: readonly ViewOutput[];
  readonly view: ItemsView;
}): ReactElement {
  const navigate = useNavigate({ from: "/items" });
  const writes = useViewWrites();
  const saved = views.find((entry) => entry.name === view.view);
  const builtIn = builtInViews.find(
    (entry) => entry.query === view.query && view.view === undefined,
  );
  const unsaved = differs(saved, view);
  const [naming, setNaming] = useState(false);
  const saveAs = (name: string): void => {
    setNaming(false);
    // A copy starts unpinned, whatever the view it was saved from.
    report(writes.save(name, view.query, webOf(view, false)));
    navigate({ search: (before) => ({ ...before, view: name }) }).catch(reportError);
  };
  return (
    <>
      {naming ? (
        <NameDialog
          initial={saved?.name ?? ""}
          onSave={saveAs}
          onClose={() => {
            setNaming(false);
          }}
        />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
          {saved?.name ?? builtIn?.name ?? "Custom"}
          {unsaved ? " ●" : ""}
          <ChevronDownIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <div className="contents proportional-nums">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Built-in</DropdownMenuLabel>
              {builtInViews.map((entry) => (
                <DropdownMenuItem
                  key={entry.name}
                  onClick={() => {
                    navigate({ search: { query: entry.query } }).catch(reportError);
                  }}
                >
                  {entry.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            {views.length > 0 ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Saved</DropdownMenuLabel>
                  {views.map((entry) => (
                    <DropdownMenuItem
                      key={entry.name}
                      onClick={() => {
                        navigate({ search: searchOf(entry) }).catch(reportError);
                      }}
                    >
                      {entry.name}
                      {entry.pinned ? " · pinned" : ""}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              {saved === undefined ? null : (
                <DropdownMenuItem
                  disabled={!unsaved}
                  onClick={() => {
                    report(writes.save(saved.name, view.query, webOf(view, saved.pinned)));
                  }}
                >
                  Save “{saved.name}”
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => {
                  setNaming(true);
                }}
              >
                Save as…
              </DropdownMenuItem>
              {saved === undefined ? null : (
                <>
                  <DropdownMenuItem
                    disabled={!unsaved}
                    onClick={() => {
                      navigate({ search: searchOf(saved) }).catch(reportError);
                    }}
                  >
                    Revert
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      report(
                        writes.save(saved.name, saved.query, {
                          ...saved.web,
                          pinned: !saved.pinned,
                        }),
                      );
                    }}
                  >
                    {saved.pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => {
                      report(writes.remove(saved.name));
                      navigate({ search: (before) => ({ ...before, view: undefined }) }).catch(
                        reportError,
                      );
                    }}
                  >
                    Delete “{saved.name}”
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuGroup>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

export { ViewMenu };
