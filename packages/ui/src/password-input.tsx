import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { passwordRevealText } from "@space/shared/passwordReveal";

import { Input, type InputProps } from "./input";
import { cn } from "./utils";

/**
 * UX-PASS-01: the language of the eye's screen-reader label. An app wraps its tree once in
 * `PasswordRevealProvider` with its UI language; without one the eye speaks English.
 */
const PasswordRevealLanguageContext = React.createContext("en");

export const PasswordRevealProvider = ({ language, children }: { language: string; children: React.ReactNode }) => (
  <PasswordRevealLanguageContext.Provider value={language}>{children}</PasswordRevealLanguageContext.Provider>
);

export interface PasswordInputProps extends Omit<InputProps, "type"> {
  /** A plain `<input>` styled only by `className` (the website's own fields), instead of the computers' `Input`. */
  bare?: boolean;
  /** Classes of the wrapper the eye is placed in (outer margins belong here, so the eye stays centred on the field). */
  wrapperClassName?: string;
  "data-testid"?: string;
}

/**
 * UX-PASS-01: a password field ending with an eye button. Pressing it shows the typed password; pressing it
 * again hides it. A field always opens hidden. The eye's test id is the field's (`data-testid`, else `id`) + `-toggle`.
 */
export const PasswordInput = React.forwardRef<HTMLInputElement, PasswordInputProps>(
  ({ bare = false, wrapperClassName, className, disabled, ...props }, ref) => {
    const [revealed, setRevealed] = React.useState(false);
    const text = passwordRevealText(React.useContext(PasswordRevealLanguageContext));
    const fieldTestId = props["data-testid"] ?? props.id;
    const fieldProps = { ...props, ref, disabled, type: revealed ? "text" : "password", className: cn(className, "pr-11") };
    const Icon = revealed ? EyeOff : Eye;
    return (
      <div className={cn("relative", wrapperClassName)}>
        {bare ? <input {...fieldProps} /> : <Input {...fieldProps} />}
        <button
          type="button"
          aria-label={revealed ? text.hide : text.show}
          aria-pressed={revealed}
          title={revealed ? text.hide : text.show}
          data-testid={fieldTestId ? `${fieldTestId}-toggle` : undefined}
          disabled={disabled}
          // Keeps the caret in the field while the eye is pressed.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setRevealed((shown) => !shown)}
          className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    );
  },
);
PasswordInput.displayName = "PasswordInput";
