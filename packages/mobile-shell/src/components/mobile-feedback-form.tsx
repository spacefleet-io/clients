import React, { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import type { FeedbackInput } from "@space/shared/api";
import { FEEDBACK_MESSAGE_MAX } from "@space/shared/feedback";
import { useTranslation } from "../i18n";
import { useMobileShellTheme } from "../theme";
import { buildFeedback, feedbackFailure, type FeedbackDevice, type FeedbackFailure } from "../feedback";
import { MobileButtonFace } from "./mobile-button-face";

type Props = {
  device: FeedbackDevice;
  /** The app's error log, read when the message is sent and always sent along (UX-SUP-02). */
  readLog: () => string;
  send: (input: FeedbackInput) => Promise<unknown>;
  /** Reports each outcome to the app's log (never the message itself). */
  onOutcome?: (outcome: "sent" | FeedbackFailure | "empty", details: { length: number }) => void;
};

type Status = { kind: "idle" } | { kind: "sending" } | { kind: "sent" } | { kind: "error"; reason: FeedbackFailure | "empty" };

/** "Send feedback" (UX-SUP-05): a message and Send; the error log always goes along, with no box to tick (UX-SUP-02). */
export const MobileFeedbackForm = ({ device, readLog, send, onOutcome }: Props) => {
  const { t } = useTranslation();
  const theme = useMobileShellTheme();
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const submit = async () => {
    const body = buildFeedback({ message }, device, readLog);
    const details = { length: message.trim().length };
    if (!body) {
      setStatus({ kind: "error", reason: "empty" });
      onOutcome?.("empty", details);
      return;
    }
    setStatus({ kind: "sending" });
    try {
      await send(body);
      setStatus({ kind: "sent" });
      setMessage("");
      onOutcome?.("sent", details);
    } catch (error) {
      const reason = feedbackFailure(error);
      setStatus({ kind: "error", reason });
      onOutcome?.(reason, details);
    }
  };

  return (
    <View style={styles.wrap}>
      <Text style={[styles.intro, { color: theme.colors.textMuted }]}>{t("feedback.intro")}</Text>
      <TextInput
        testID="feedback-message"
        style={[styles.input, { borderColor: theme.colors.controlBorder, color: theme.colors.text, backgroundColor: theme.colors.surfaceRaised }]}
        value={message}
        onChangeText={(value) => {
          setMessage(value);
          if (status.kind !== "sending") setStatus({ kind: "idle" });
        }}
        placeholder={t("feedback.placeholder")}
        placeholderTextColor={theme.colors.textMuted}
        multiline
        maxLength={FEEDBACK_MESSAGE_MAX}
        textAlignVertical="top"
        accessibilityLabel={t("feedback.placeholder")}
      />
      <Text testID="feedback-log-note" style={[styles.logNote, { color: theme.colors.textMuted }]}>{t("feedback.logNote")}</Text>
      {status.kind === "sent" ? (
        <Text testID="feedback-sent" style={[styles.status, { color: theme.colors.success }]}>{t("feedback.sent")}</Text>
      ) : status.kind === "error" ? (
        <Text testID="feedback-error" style={[styles.status, { color: theme.colors.danger }]}>{t(`feedback.errors.${status.reason}`)}</Text>
      ) : null}
      <MobileButtonFace
        testID="feedback-send"
        label={status.kind === "sending" ? t("feedback.sending") : t("feedback.send")}
        loading={status.kind === "sending"}
        disabled={status.kind === "sending"}
        onPress={() => void submit()}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  intro: { fontSize: 14, lineHeight: 20 },
  input: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, fontSize: 16, minHeight: 160 },
  logNote: { fontSize: 13 },
  status: { fontSize: 14 },
});
