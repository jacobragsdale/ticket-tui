/* For a button that opens an editor in its own place and is gone while the editor is open: when the editor closes,
 * the button, drawn again, takes the focus back, rather than leaving it on the page's body. */

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

function useReturnFocus(open: boolean): RefObject<HTMLButtonElement | null> {
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) {
      trigger.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);
  return trigger;
}

export { useReturnFocus };
