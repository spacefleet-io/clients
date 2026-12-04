// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PasswordInput, PasswordRevealProvider } from "../src/password-input";

const ID = "UI-PASSWORD-INPUT-REVEAL-001";
const log = (...args: unknown[]) => console.log(`[${ID}]`, ...args);

afterEach(cleanup);

// @req UX-PASS-01[badger-desktop,parrot,web]
describe("a computer or website password field has a show/hide eye", () => {
  it("opens hidden, shows the password on the eye, hides it again", () => {
    const { getByTestId } = render(<PasswordInput data-testid="signin-password" defaultValue="hunter22" />);
    const field = getByTestId("signin-password") as HTMLInputElement;
    const eye = getByTestId("signin-password-toggle");
    log("opened", { type: field.type, label: eye.getAttribute("aria-label"), pressed: eye.getAttribute("aria-pressed") });
    expect(field.type).toBe("password");
    expect(eye.getAttribute("aria-label")).toBe("Show password");
    expect(eye.getAttribute("type")).toBe("button");

    act(() => eye.click());
    log("after first press", { type: field.type, label: eye.getAttribute("aria-label") });
    expect(field.type).toBe("text");
    expect(field.value).toBe("hunter22");
    expect(eye.getAttribute("aria-label")).toBe("Hide password");
    expect(eye.getAttribute("aria-pressed")).toBe("true");

    act(() => eye.click());
    log("after second press", { type: field.type });
    expect(field.type).toBe("password");
  });

  it("speaks the app's language, region suffix included", () => {
    const cases: Array<[string, string, string]> = [
      ["fr", "Afficher le mot de passe", "Masquer le mot de passe"],
      ["nl", "Wachtwoord tonen", "Wachtwoord verbergen"],
      ["de-DE", "Passwort anzeigen", "Passwort verbergen"],
      ["es", "Mostrar contraseña", "Ocultar contraseña"],
      ["ja", "Show password", "Hide password"],
    ];
    for (const [language, show, hide] of cases) {
      const { getByTestId, unmount } = render(
        <PasswordRevealProvider language={language}>
          <PasswordInput id="password" />
        </PasswordRevealProvider>,
      );
      const eye = getByTestId("password-toggle");
      const shown = eye.getAttribute("aria-label");
      act(() => eye.click());
      log("language", language, { shown, hidden: eye.getAttribute("aria-label") });
      expect(shown).toBe(show);
      expect(eye.getAttribute("aria-label")).toBe(hide);
      unmount();
    }
  });

  it("keeps the caret in the field and the form unsubmitted when the eye is pressed", () => {
    let submitted = 0;
    const { getByTestId } = render(
      <form onSubmit={(event) => { event.preventDefault(); submitted += 1; }}>
        <PasswordInput data-testid="pw" bare className="px-4" wrapperClassName="mt-1" />
      </form>,
    );
    const field = getByTestId("pw") as HTMLInputElement;
    const eye = getByTestId("pw-toggle");
    field.focus();
    const kept = fireEvent.mouseDown(eye);
    act(() => eye.click());
    log("press in form", { submitted, defaultKept: kept, active: document.activeElement?.getAttribute("data-testid"), cls: field.className, wrapper: field.parentElement?.className });
    expect(kept).toBe(false);
    expect(submitted).toBe(0);
    expect(document.activeElement).toBe(field);
    expect(field.className).toBe("px-4 pr-11");
    expect(field.parentElement?.className).toBe("relative mt-1");
  });

  it("disables the eye with its field", () => {
    const { getByTestId } = render(<PasswordInput data-testid="pw" disabled />);
    const eye = getByTestId("pw-toggle") as HTMLButtonElement;
    log("disabled", { field: (getByTestId("pw") as HTMLInputElement).disabled, eye: eye.disabled });
    expect(eye.disabled).toBe(true);
  });
});
