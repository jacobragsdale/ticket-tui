/* Who signs in: nobody. The board is one person's, served by `ticket-tui serve` on their own machine, so the user is
 * the one at the keyboard and needs no sign-in. What every request does carry is the server's per-run token, which
 * proves it comes from the page the server served and not from another site open in the same browser: the server
 * writes it into the page as `<meta name="ticket-tui-token">`, and `vp dev` against a running server takes it from
 * `VITE_TICKET_TUI_TOKEN`, the value the server was started with in `TICKET_TUI_SERVE_TOKEN`. In fixture mode and in
 * tests no server checks it, and the token is empty. */

import type { SignIn, User } from "@basis/ui";

const user: User = { id: "me", name: "Me", roles: [] };

/** The token the server wrote into the page, or the one `vp dev` was given. */
function serverToken(): string | null {
  const written = document.querySelector<HTMLMetaElement>('meta[name="ticket-tui-token"]')?.content;
  if (written !== undefined && written !== "") {
    return written;
  }
  const given: unknown = import.meta.env["VITE_TICKET_TUI_TOKEN"];
  return typeof given === "string" && given !== "" ? given : null;
}

const signIn: SignIn = {
  currentUser: async () => Promise.resolve(user),
  offersSignIn: false,
  offersSignOut: false,
  signIn: async () => Promise.resolve(),
  signOut: async () => Promise.resolve(),
  token: async () => Promise.resolve(serverToken()),
};

export { signIn };
