import { SignIn as SharedSignIn } from "@space/desktop-shell/start";
import type { ComponentProps } from "react";
import { parrotStartApp } from "./startApp";

/** The shared sign-in screen (ACCT-SIGNIN-04, ACCT-AUTH-10) as Parrot. */
export default function SignIn(props: Omit<ComponentProps<typeof SharedSignIn>, "app">) {
  return <SharedSignIn app={parrotStartApp} {...props} />;
}
