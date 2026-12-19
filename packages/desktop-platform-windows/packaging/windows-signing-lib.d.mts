// Types for windows-signing-lib.mjs, for the TypeScript that imports it (the Windows ultimate build, signedWindowsEnv.ts).
// Keep in step with the .mjs: every export there is declared here.

export declare const WINDOWS_SIGNING_SECRETS: string[];
export declare const WINDOWS_SIGNING_VARIABLES: string[];
export declare const WINDOWS_SIGNING_ENV: string[];
export declare const WINDOWS_SIGNING_DEFAULTS: {
  AZURE_SIGNING_ENDPOINT: string;
  AZURE_SIGNING_ACCOUNT: string;
  AZURE_SIGNING_CERT_PROFILE: string;
};
export declare const WINDOWS_SIGNING_NOT_CONFIGURED: string;
export declare const WINDOWS_TIMESTAMP_RFC3161: string;
export declare const WINDOWS_SIGNING_DIGEST: string;
export declare const WINDOWS_SIGN_EXTS: string[];
export declare const WINDOWS_CERT_PUBLISHER_NAME: string;
export declare const WINDOWS_UPDATE_PUBLISHER_NAME: string | null;

export declare const windowsUpdatePublisherFor: (options?: { testBuild?: boolean }) => string | null;

export type WindowsSigning = { configured: false } | { configured: true; endpoint: string; account: string; profile: string };

export declare function resolveWindowsSigning(env: Record<string, string | undefined>, publisherName?: string | null): WindowsSigning;
export declare function windowsSigningBuilderOptions(
  signing: WindowsSigning,
  publisherName?: string | null,
):
  | { verifyUpdateCodeSignature: boolean }
  | {
      verifyUpdateCodeSignature: boolean;
      signExts: string[];
      azureSignOptions: {
        endpoint: string;
        codeSigningAccountName: string;
        certificateProfileName: string;
        timestampRfc3161: string;
        timestampDigest: string;
        fileDigest: string;
        publisherName: string;
      };
    };
export declare function windowsSigningLogLine(signing: WindowsSigning): string;
export declare function assertWindowsSigningHost(signing: WindowsSigning, platform: string, hasDotnet: boolean): void;
export declare function isPortableExecutable(file: string): boolean;
export declare function listPortableExecutables(dir: string): string[];
export declare function authenticodeCheckScript(files: readonly string[]): string;
export declare function subjectCommonName(subject: string): string;
export declare function authenticodeProblems(json: string, expectedFiles: readonly string[], publisherName?: string | null): string[];
