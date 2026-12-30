import { getDeviceNetwork, subscribeDeviceNetwork } from "@space/mobile-media-proxy/downloads";
import { AppRegistry, Platform } from "react-native";
import { createBackgroundKeeper, type UploadNotice, type UploadProgress } from "./background";
import { native, releaseFile, uploadRecords } from "./native";
import { createUploadQueue, type UploadQueue, type UploadQueueOptions } from "./queue";

// Android stops JS timers in the background unless a headless task is running: this one lasts as long as the notification.
let endKeepAlive: (() => void) | null = null;
if (Platform.OS === "android") {
  AppRegistry.registerHeadlessTask("SpaceUploadKeepAlive", () => () => new Promise<void>((resolve) => {
    endKeepAlive?.();
    endKeepAlive = resolve;
  }));
}

const phone = {
  show: ({ channel, title, text }: UploadNotice, percent: number) => native().showUploading(channel, title, text, percent),
  hide: () => {
    native().hideUploading();
    endKeepAlive?.();
    endKeepAlive = null;
  },
};

export type PhoneUploadQueueOptions<Meta, Sent> = Pick<UploadQueueOptions<Meta, Sent>, "owner" | "handlers" | "filesOf" | "classify" | "log"> & {
  /** The words of the progress notification, in the app's language. */
  describe: (progress: UploadProgress) => UploadNotice;
};

/** The upload queue on this phone's disk, network and notification. Resumes what the account left unfinished. */
export const openPhoneUploadQueue = <Meta, Sent>({ describe, ...options }: PhoneUploadQueueOptions<Meta, Sent>): UploadQueue<Meta, Sent> => {
  const keeper = createBackgroundKeeper(phone, describe);
  const queue = createUploadQueue<Meta, Sent>({
    ...options,
    store: uploadRecords,
    releaseFile,
    network: {
      get: () => {
        const { attached, type } = getDeviceNetwork();
        return { online: attached, mobileData: type === "cellular" };
      },
      subscribe: (listener) => subscribeDeviceNetwork(() => listener()),
    },
  });
  queue.subscribe(keeper.update);
  void queue
    .load()
    .then((needed) => native().releaseUnusedFiles(needed.map((file) => file.uri)))
    .catch((error) => options.log?.("upload.load_failed", { error: String(error) }));
  return {
    ...queue,
    stop: () => {
      queue.stop();
      keeper.stop();
    },
  };
};
