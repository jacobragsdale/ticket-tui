/* The detail panel's own editor, standing where a long field or the comments are read rather than over them: a
 * description or acceptance criteria opened on their Markdown, or an empty comment. Ctrl+Enter saves and Escape
 * closes without a change, as the TUI's composer does with Ctrl+S and Escape. The text area takes the focus when it
 * opens. */

import { Button, Textarea } from "@basis/ui";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";

interface ComposerProps {
  /** What the text area is called, such as "Comment". */
  readonly label: string;
  readonly initial: string;
  /** The save button's word: "Post" for a comment, "Save" for a field. */
  readonly action: string;
  readonly onSave: (text: string) => void;
  readonly onCancel: () => void;
}

function Composer({ label, initial, action, onSave, onCancel }: ComposerProps): ReactElement {
  const [text, setText] = useState(initial);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    area.current?.focus();
  }, []);
  const save = (): void => {
    if (text === initial) {
      onCancel();
    } else if (text.trim() !== "" || initial !== "") {
      onSave(text);
    }
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Textarea
        ref={area}
        aria-label={label}
        value={text}
        rows={6}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            save();
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={text.trim() === "" && initial === ""}>
          {action}
        </Button>
      </div>
    </form>
  );
}

export { Composer };
