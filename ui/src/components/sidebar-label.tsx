/* A sidebar section's heading in the house style for a section label: small, upper case, spaced, quiet. */

import type { ReactElement, ReactNode } from "react";

function SectionLabel({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
      {children}
    </span>
  );
}

export { SectionLabel };
