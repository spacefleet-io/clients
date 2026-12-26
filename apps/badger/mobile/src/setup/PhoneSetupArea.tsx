import React, { type ReactNode } from "react";
import { SafeAreaView } from "react-native-safe-area-context";
import { IS_TV } from "../tv/lib/tvRuntime";

/**
 * Keeps a phone's setup screen below the status bar and above the home indicator (UX-SETUP-02). The shared setup step
 * leaves both to the app, and Badger's window pads neither. A TV places its own card, so it gets the screen as it is.
 */
export const PhoneSetupArea = ({ children }: { children: ReactNode }) =>
  IS_TV ? (
    children
  ) : (
    <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom"]}>
      {children}
    </SafeAreaView>
  );
