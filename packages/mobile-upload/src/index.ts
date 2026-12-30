// @space/mobile-upload: everything a phone app needs to add the user's own files to their library, whatever they are:
// picking files or a folder, receiving them from another app, sealing them on the phone, and an upload that survives
// network cuts and restarts (PAR-UP-17, DODO-ADD-01).
export type { UploadNotice, UploadProgress } from "./background";
export { classifyUploadError, type UploadFailure } from "./errors";
export { hashFile, onFilesShared, pickFiles, pickFolder, type PickedFile, readFileRange, releaseFile, takeSharedFiles } from "./native";
export { openPhoneUploadQueue, type PhoneUploadQueueOptions } from "./phoneQueue";
export {
  MOBILE_DATA_LIMIT_BYTES,
  type UploadBatchSnapshot,
  type UploadFile,
  type UploadHandlers,
  type UploadHold,
  type UploadItem,
  type UploadQueue,
  UploadRestartError,
  type UploadSendContext,
  type UploadSnapshot,
} from "./queue";
export { type FileRange, withSealedRange } from "./sealed";
export { useResumeUploads, useSharedFiles, useUploads } from "./useUploads";
