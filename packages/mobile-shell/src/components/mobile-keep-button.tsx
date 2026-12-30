/**
 * "Save offline" on the phone, shared by the apps that keep things on it (Parrot's music, Dodo's books): the button that
 * keeps or removes an item, and the line saying how much space a kept one takes or how far its download is. The computer
 * draws the same two (`@space/ui/keep-offline`).
 */
import React, { useEffect, useRef } from "react";
import { Animated, Easing, Text } from "react-native";
import { ArrowDownToLine, CircleCheck, LoaderCircle } from "lucide-react-native";
import { formatLocalizedStorage } from "@space/shared/format";
import { useTranslation } from "../i18n";
import { useMobileShellTheme } from "../theme";
import { MobileIconButton } from "./mobile-icon-button";

/** Where an item is: not kept, still downloading, or all on this phone. */
export type KeepState = "off" | "downloading" | "kept";

const Spinning = ({ size, color }: { size?: number; color?: string }) => {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [turn]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <LoaderCircle size={size} color={color} />
    </Animated.View>
  );
};

/** A download arrow while not kept, a turning circle while it downloads, a tick once it is all here. */
export const MobileKeepButton = ({ state, onPress, testID = "keep-toggle" }: { state: KeepState; onPress: () => void; testID?: string }) => {
  const { t } = useTranslation();
  const { colors } = useMobileShellTheme();
  const Icon = state === "kept" ? CircleCheck : state === "downloading" ? Spinning : ArrowDownToLine;
  return (
    <MobileIconButton testID={testID} label={state === "off" ? t("keep.save") : t("keep.remove")} onPress={onPress}>
      <Icon size={22} color={state === "off" ? colors.text : colors.accent} />
    </MobileIconButton>
  );
};

/** The line under a kept item's title. `waitingWifi`: its download starts once the phone is on Wi-Fi. */
export const MobileKeptLine = ({ done, total, bytes, waitingWifi = false }: { done: number; total: number; bytes: number; waitingWifi?: boolean }) => {
  const { t, i18n } = useTranslation();
  const { colors } = useMobileShellTheme();
  return (
    <Text testID="kept-line" style={{ color: colors.accent, fontSize: 13, fontWeight: "600" }}>
      {done === total
        ? t("keep.line", { size: formatLocalizedStorage(bytes, i18n.language) })
        : waitingWifi
          ? t("downloads.status.waitingWifi")
          : t("keep.downloading", { done, total })}
    </Text>
  );
};
