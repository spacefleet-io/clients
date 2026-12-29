/**
 * One running app per data folder (PLAT-DESK-12), and the browser coming back to it through the app's own links: from
 * a Google, Apple or Microsoft sign-in (ACCT-SIGNIN-05) and from Stancer's payment page (ACCT-PAY-05).
 *
 * Call it once at launch, after userData is set (Electron keys the lock on that folder) and before `ready` (macOS sends
 * `open-url` early). A launch that carries a sign-in return drops it in userData before it asks for the lock, so a
 * running app too busy to take the single-instance message still gets it (`providerReturnDrop.ts`).
 */
import { resolve } from "node:path";
import type { ShellLayer } from "@space/desktop-platform";
import { createProviderReturnMailbox, type ProviderReturn } from "@space/shared/providerSignIn";
import { describeAppLink, type AppLink, type AppLinks, type ProtocolClientApp } from "../main-shell/appLinks";
import {
  dropProviderReturn,
  providerReturnDropPath,
  takeDroppedProviderReturn,
  watchDroppedProviderReturn,
} from "../main-shell/providerReturnDrop";

type LinkSource = "second-instance" | "open-url" | "drop";

/** The part of Electron's `app` this needs. */
export type ReturnLinksApp = ProtocolClientApp & {
  requestSingleInstanceLock(): boolean;
  quit(): void;
  on(event: "open-url", listener: (event: { preventDefault(): void }, url: string) => void): unknown;
};

export type ReturnLinksDeps = {
  app: ReturnLinksApp;
  links: AppLinks;
  /** The app's name in the log lines ("Parrot"). */
  name: string;
  userDataDir: string;
  /** This launch: `process.argv`, `process.env`, `process.execPath` and `process.defaultApp`. */
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  execPath: string;
  defaultApp: boolean;
  /** `getDesktopPlatform().shell`: whether a link opened by the browser comes by a second launch (PLAT-DESK-03). */
  shell: Pick<ShellLayer, "appLinksBySecondLaunch">;
  channels: { paymentReturnEvent: string; providerReturnEvent: string };
  /** Whether the app is ready to open its window: a link that comes earlier waits. */
  ready: () => boolean;
  hasWindow: () => boolean;
  /** Creates the window, or brings the existing one to the front. */
  showWindow: () => void;
  send: (channel: string, value?: string) => void;
  completePayment: (paymentId: string) => Promise<unknown>;
  log: (line: string) => void;
};

export type ReturnLinks = {
  /** False: another copy runs on this data folder and this launch is quitting. */
  primary: boolean;
  /** Handles a second launch's command line; false when it carries no return link (the app shows its window). */
  fromSecondInstance(argv: readonly string[]): boolean;
  /** The sign-in outcome waiting for the window, handed over once. */
  takeProviderReturn(): ProviderReturn | null;
  /** A provider sign-in opened in the browser: look for a dropped link. Undefined on macOS, which gets `open-url`. */
  armProviderReturn: (() => void) | undefined;
  /** Once the app is ready: completes the payment whose link started it. */
  completeLaunchPayment(): void;
};

export const createReturnLinks = (deps: ReturnLinksDeps): ReturnLinks => {
  const { app, links, log } = deps;
  const launchLink = links.fromArgv(deps.argv);
  const drop = providerReturnDropPath(deps.userDataDir);
  if (launchLink?.kind === "provider-return") {
    try {
      dropProviderReturn(drop, launchLink.link);
    } catch (error) {
      log(`[provider-sign-in] could not drop the return link: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const primary = app.requestSingleInstanceLock();
  if (!primary) {
    log(`[${links.scheme}] another ${deps.name} is already running: handing over to it`);
    app.quit();
  }
  // Tests (SF_E2E=1) never rewrite the machine's handler, and a launch handing over registers nothing.
  const registration = links.register({
    app,
    primary,
    env: deps.env,
    defaultApp: deps.defaultApp,
    execPath: deps.execPath,
    argv: deps.argv,
    resolvePath: (path) => resolve(path),
  });
  log(`[billing] ${links.scheme}:// link registration: ${JSON.stringify(registration)}`);

  /** A payment return that came before the window existed: completed once the app is ready. */
  let waitingPayment = launchLink?.kind === "payment-return" ? launchLink.paymentId : null;
  // The outcome waits here until the sign-in screen pulls it, so a window still loading, or created by the link, gets
  // it once.
  const mailbox = createProviderReturnMailbox();
  if (launchLink?.kind === "provider-return") {
    log(`[provider-sign-in] started through a return link: ${describeAppLink(launchLink)}`);
    mailbox.put(launchLink.outcome);
    // This launch's own drop is already in the mailbox. A launch handing over leaves it for the running app.
    if (primary) takeDroppedProviderReturn(drop);
  }

  const receivePayment = (paymentId: string, source: LinkSource) => {
    log(`[billing] payment return link received (${source}): ${paymentId}`);
    if (!deps.ready()) {
      waitingPayment = paymentId;
      return;
    }
    const hadWindow = deps.hasWindow();
    deps.showWindow();
    // The plan screen of a window already there checks the payment; with none waiting, main completes it itself.
    if (hadWindow) deps.send(deps.channels.paymentReturnEvent, paymentId);
    else void deps.completePayment(paymentId);
  };

  let lastCode: string | null = null;
  const receiveProvider = (outcome: ProviderReturn, source: LinkSource) => {
    dropWatch.stop();
    const hadWindow = deps.hasWindow();
    log(`[provider-sign-in] return link received (${source}): ${JSON.stringify({ outcome: "code" in outcome ? "code" : outcome.error, hasWindow: hadWindow })}`);
    if ("code" in outcome) {
      // A code that came both ways (its drop taken just before the single-instance message) is handed over once.
      if (outcome.code === lastCode) return log("[provider-sign-in] same code already received: ignored");
      lastCode = outcome.code;
    }
    mailbox.put(outcome);
    if (!deps.ready()) return;
    deps.showWindow();
    if (hadWindow) deps.send(deps.channels.providerReturnEvent);
  };

  const receive = (link: AppLink | null, source: LinkSource): boolean => {
    if (link?.kind === "provider-return") receiveProvider(link.outcome, source);
    else if (link?.kind === "payment-return") receivePayment(link.paymentId, source);
    else return false;
    return true;
  };

  const dropWatch = watchDroppedProviderReturn({ path: drop, onLink: (link) => void receive(links.classify(link), "drop") });
  app.on("open-url", (event, url) => {
    event.preventDefault();
    if (!receive(links.classify(url), "open-url")) log("[billing] open-url ignored: not a payment or sign-in return link");
  });

  return {
    primary,
    fromSecondInstance: (argv) => {
      const link = links.fromArgv(argv);
      // Delivered by this message: its drop is not handed over a second time.
      if (link?.kind === "provider-return") takeDroppedProviderReturn(drop);
      return receive(link, "second-instance");
    },
    takeProviderReturn: () => mailbox.take(),
    armProviderReturn: deps.shell.appLinksBySecondLaunch ? dropWatch.arm : undefined,
    completeLaunchPayment: () => {
      if (!waitingPayment) return;
      const paymentId = waitingPayment;
      waitingPayment = null;
      log(`[billing] started by a payment return link: completing ${paymentId}`);
      void deps.completePayment(paymentId);
    },
  };
};
