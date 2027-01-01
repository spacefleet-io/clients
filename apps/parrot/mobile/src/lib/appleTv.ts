import { Platform } from "react-native";

/** The Apple TV app links fewer native modules than the phone's (`appleTvExcluded` in react-native.config.js). */
export const isAppleTv = (): boolean => Platform.OS === "ios" && Platform.isTV;
