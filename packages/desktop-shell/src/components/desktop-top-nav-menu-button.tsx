import { forwardRef } from "react";
import { Menu } from "lucide-react";
import { Button } from "@space/ui";

// Its own module, apart from the sheet: an app shows the burger at once and lazy-loads the sheet on the first open,
// so the Sheet primitives stay out of its top bar chunk (Badger issue #25).
const log = (event: string, data: Record<string, unknown>) => console.info(`desktop-shell.top-nav.menu.${event}`, JSON.stringify(data));

/** The burger the bar shows once only the menu fits (UX-TOP-04); it opens `DesktopTopNavMenu`. */
export const DesktopTopNavMenuButton = forwardRef<HTMLButtonElement, { label: string; open: boolean; onOpen: () => void; testId?: string }>(
  function DesktopTopNavMenuButton({ label, open, onOpen, testId = "top-nav-menu-button" }, ref) {
    return (
      <Button
        ref={ref}
        variant="outline"
        size="icon"
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="relative border-[#30363d] text-[#8b949e] hover:text-white hover:bg-[#161b22]"
        data-testid={testId}
        onClick={() => {
          log("open", {});
          onOpen();
        }}
      >
        <Menu className="h-4 w-4" />
      </Button>
    );
  }
);
