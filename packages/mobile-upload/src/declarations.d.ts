// Private React Native module: wraps a native blob id (created by a native module) as a JS Blob that `WebSocket.send`
// transfers natively, without the base64 encode in JS.
declare module "react-native/Libraries/Blob/BlobManager" {
  const BlobManager: {
    createFromOptions(options: { blobId: string; offset: number; size: number }): Blob & { close(): void };
  };
  export default BlobManager;
}
