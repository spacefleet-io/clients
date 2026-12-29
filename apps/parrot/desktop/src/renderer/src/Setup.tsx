import { Setup as SharedSetup } from "@space/desktop-shell/start";
import type { ComponentProps } from "react";
import { parrotStartApp } from "./startApp";

/** The shared first setup (UX-SETUP-06) as Parrot. */
export default function Setup(props: Omit<ComponentProps<typeof SharedSetup>, "app">) {
  return <SharedSetup app={parrotStartApp} {...props} />;
}
