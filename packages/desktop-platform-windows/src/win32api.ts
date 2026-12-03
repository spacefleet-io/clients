import { createRequire } from "node:module";

/**
 * The few kernel32 / ntdll calls this layer needs, behind a typed wrapper over
 * `bun:ffi`. The module is passed in (`createWin32Api(ffi)`), so tests drive the
 * wrapper with a fake and check every argument and struct byte on any OS.
 */

/** A kernel HANDLE as `bun:ffi` hands it out (`ptr` -> number). */
export type Handle = number;

export type BunFfiModule = {
  dlopen: (path: string, symbols: Record<string, { args: readonly string[]; returns: string }>) => { symbols: unknown; close?: () => void };
  /** A live view of native memory (the pending OVERLAPPED of the stop pipe). */
  toArrayBuffer: (ptr: number, byteOffset: number, byteLength: number) => ArrayBuffer;
};

// Access rights (winnt.h).
export const PROCESS_TERMINATE = 0x0001;
export const PROCESS_SET_QUOTA = 0x0100;
export const PROCESS_SET_INFORMATION = 0x0200;
export const PROCESS_QUERY_INFORMATION = 0x0400;
export const PROCESS_SUSPEND_RESUME = 0x0800;
export const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
/** What `AssignProcessToJobObject` needs on the process. */
export const ACCESS_ASSIGN_TO_JOB = PROCESS_SET_QUOTA | PROCESS_TERMINATE;
/** What the PowerShell holder opens a child with: assign it, and read its exit code when the assignment fails. */
export const ACCESS_HOLDER_ASSIGN = ACCESS_ASSIGN_TO_JOB | PROCESS_QUERY_LIMITED_INFORMATION;
/** What suspend / resume / affinity / priority need on the process. */
export const ACCESS_CONTROL = PROCESS_SUSPEND_RESUME | PROCESS_QUERY_INFORMATION | PROCESS_SET_INFORMATION;

// Win32 error codes (winerror.h) and process exit status (winbase.h).
export const ERROR_ACCESS_DENIED = 5;
export const ERROR_INVALID_PARAMETER = 87;
export const STILL_ACTIVE = 259;

export const BELOW_NORMAL_PRIORITY_CLASS = 0x4000;

// Process creation flags (winbase.h).
export const CREATE_NEW_PROCESS_GROUP = 0x0000_0200;
export const CREATE_BREAKAWAY_FROM_JOB = 0x0100_0000;
export const CREATE_NO_WINDOW = 0x0800_0000;

// Job objects (winnt.h).
export const JOB_OBJECT_LIMIT_BREAKAWAY_OK = 0x0800;
export const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
/**
 * The limits of the child-lifetime job: kill-on-close, and BREAKAWAY_OK so that a process created WITH
 * CREATE_BREAKAWAY_FROM_JOB (only `spawnSurvivor` asks for it) starts outside the job. Every other child (Node, Bun and
 * Electron never pass that flag) is still a member and still dies with the job. Not SILENT_BREAKAWAY_OK, which would
 * let every child out.
 */
export const CHILD_LIFETIME_JOB_LIMITS = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
export const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS = 9;
/** sizeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION) on 64-bit Windows (x64 and arm64). */
export const JOBOBJECT_EXTENDED_LIMIT_INFORMATION_SIZE = 144;
/** Offset of `BasicLimitInformation.LimitFlags` in it. */
export const JOBOBJECT_LIMIT_FLAGS_OFFSET = 16;

/** A zeroed JOBOBJECT_EXTENDED_LIMIT_INFORMATION whose only limits are `CHILD_LIFETIME_JOB_LIMITS`. */
export const buildKillOnCloseJobInfo = (): Buffer => {
  const info = Buffer.alloc(JOBOBJECT_EXTENDED_LIMIT_INFORMATION_SIZE);
  info.writeUInt32LE(CHILD_LIFETIME_JOB_LIMITS, JOBOBJECT_LIMIT_FLAGS_OFFSET);
  return info;
};

// Handle snapshot of the own process (ntpsapi.h / winternl.h).
/** `PROCESSINFOCLASS::ProcessHandleInformation`: a PROCESS_HANDLE_SNAPSHOT_INFORMATION (Windows 8+). */
export const PROCESS_HANDLE_INFORMATION_CLASS = 51;
/** STATUS_INFO_LENGTH_MISMATCH as the i32 NtQueryInformationProcess returns. */
export const STATUS_INFO_LENGTH_MISMATCH = 0xc000_0004 | 0;
/** `HandleAttributes` bits: the handle is inherited by children created with bInheritHandles. */
export const OBJ_INHERIT = 0x2;
/** PROCESS_HANDLE_SNAPSHOT_INFORMATION header on 64-bit Windows: NumberOfHandles (ULONG_PTR), Reserved (ULONG_PTR). */
export const PROCESS_HANDLE_SNAPSHOT_HEADER_SIZE = 16;
/**
 * sizeof(PROCESS_HANDLE_TABLE_ENTRY_INFO) on 64-bit Windows: HandleValue (HANDLE) @0, HandleCount (SIZE_T) @8,
 * PointerCount (SIZE_T) @16, GrantedAccess (ULONG) @24, ObjectTypeIndex (ULONG) @28, HandleAttributes (ULONG) @32,
 * Reserved (ULONG) @36.
 */
export const PROCESS_HANDLE_TABLE_ENTRY_INFO_SIZE = 40;
/** The current-process pseudo handle (`GetCurrentProcess()`), passed as an i64. */
export const CURRENT_PROCESS = -1;
/** STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE. */
export const STD_HANDLE_IDS = [-10, -11, -12] as const;
/** sizeof(STARTUPINFOW) on 64-bit Windows; `cbReserved2` (WORD) @66, `lpReserved2` (LPBYTE) @72. */
export const STARTUPINFOW_SIZE = 104;
export const STARTUPINFOW_CB_RESERVED2_OFFSET = 66;
export const STARTUPINFOW_LP_RESERVED2_OFFSET = 72;

export type HandleEntry = { value: Handle; attributes: number; typeIndex: number };

/** The entries of a PROCESS_HANDLE_SNAPSHOT_INFORMATION buffer (64-bit layout); a short buffer yields the entries it holds. */
export const parseProcessHandleSnapshot = (buf: Uint8Array): HandleEntry[] => {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.byteLength < PROCESS_HANDLE_SNAPSHOT_HEADER_SIZE) return [];
  const declared = Number(view.getBigUint64(0, true));
  const fits = Math.floor((buf.byteLength - PROCESS_HANDLE_SNAPSHOT_HEADER_SIZE) / PROCESS_HANDLE_TABLE_ENTRY_INFO_SIZE);
  const entries: HandleEntry[] = [];
  for (let i = 0; i < Math.min(declared, fits); i++) {
    const at = PROCESS_HANDLE_SNAPSHOT_HEADER_SIZE + i * PROCESS_HANDLE_TABLE_ENTRY_INFO_SIZE;
    entries.push({ value: Number(view.getBigUint64(at, true)), typeIndex: view.getUint32(at + 28, true), attributes: view.getUint32(at + 32, true) });
  }
  return entries;
};

/**
 * The handles of the CRT fd table a parent passes in `STARTUPINFO.lpReserved2` (what libuv fills from the `stdio`
 * option): `int count; BYTE flags[count]; HANDLE handles[count]` (handles unaligned). Unused slots (0, -1, -2) are dropped.
 */
export const parseCrtHandleTable = (buf: Uint8Array): Handle[] => {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.byteLength < 4) return [];
  const count = view.getInt32(0, true);
  const handles: Handle[] = [];
  for (let i = 0; i < count; i++) {
    const at = 4 + count + i * 8;
    if (at + 8 > buf.byteLength) break;
    const value = view.getBigInt64(at, true);
    if (value > 0n) handles.push(Number(value));
  }
  return handles;
};

export const KERNEL32_SYMBOLS = {
  OpenProcess: { args: ["u32", "i32", "u32"], returns: "ptr" },
  CloseHandle: { args: ["ptr"], returns: "i32" },
  GetProcessAffinityMask: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
  SetProcessAffinityMask: { args: ["ptr", "u64"], returns: "i32" },
  GetPriorityClass: { args: ["ptr"], returns: "u32" },
  SetPriorityClass: { args: ["ptr", "u32"], returns: "i32" },
  CreateJobObjectW: { args: ["ptr", "ptr"], returns: "ptr" },
  SetInformationJobObject: { args: ["ptr", "i32", "ptr", "u32"], returns: "i32" },
  AssignProcessToJobObject: { args: ["ptr", "ptr"], returns: "i32" },
  GetStdHandle: { args: ["i32"], returns: "ptr" },
  GetStartupInfoW: { args: ["ptr"], returns: "void" },
} as const;

export const NTDLL_SYMBOLS = {
  NtSuspendProcess: { args: ["ptr"], returns: "i32" },
  NtResumeProcess: { args: ["ptr"], returns: "i32" },
  NtQueryInformationProcess: { args: ["i64", "i32", "ptr", "u32", "ptr"], returns: "i32" },
} as const;

type Kernel32 = {
  OpenProcess: (access: number, inherit: number, pid: number) => Handle | null;
  CloseHandle: (handle: Handle) => number;
  GetProcessAffinityMask: (handle: Handle, processMask: BigUint64Array, systemMask: BigUint64Array) => number;
  SetProcessAffinityMask: (handle: Handle, mask: bigint) => number;
  GetPriorityClass: (handle: Handle) => number;
  SetPriorityClass: (handle: Handle, priorityClass: number) => number;
  CreateJobObjectW: (attributes: null, name: null) => Handle | null;
  SetInformationJobObject: (job: Handle, infoClass: number, info: Buffer, size: number) => number;
  AssignProcessToJobObject: (job: Handle, process: Handle) => number;
  GetStdHandle: (id: number) => Handle | null;
  GetStartupInfoW: (info: Buffer) => void;
};
type Ntdll = {
  NtSuspendProcess: (handle: Handle) => number;
  NtResumeProcess: (handle: Handle) => number;
  NtQueryInformationProcess: (process: number, infoClass: number, info: Buffer, size: number, returnLength: Uint32Array) => number;
};

export type Win32Api = {
  /** A process handle with `access`, or null (gone, or access denied). */
  openProcess: (pid: number, access: number) => Handle | null;
  /** False when the handle was not closed (invalid, or protected from close). */
  closeHandle: (handle: Handle) => boolean;
  /** NTSTATUS; negative is failure. */
  ntSuspendProcess: (handle: Handle) => number;
  ntResumeProcess: (handle: Handle) => number;
  /** Affinity masks of the process and of the system, or null on failure. */
  getAffinity: (handle: Handle) => { process: bigint; system: bigint } | null;
  setAffinity: (handle: Handle, mask: bigint) => boolean;
  /** 0 on failure. */
  getPriorityClass: (handle: Handle) => number;
  setPriorityClass: (handle: Handle, priorityClass: number) => boolean;
  createJobObject: () => Handle | null;
  setKillOnClose: (job: Handle) => boolean;
  assignProcessToJob: (job: Handle, process: Handle) => boolean;
  /** Every handle this process holds, or null when the snapshot fails. */
  listOwnHandles: () => HandleEntry[] | null;
  /** The handles this process's parent passed on purpose: the std handles and the CRT fd table of its STARTUPINFO. */
  passedHandles: () => Handle[];
};

export const createWin32Api = (ffi: BunFfiModule): Win32Api => {
  const k = ffi.dlopen("kernel32.dll", KERNEL32_SYMBOLS).symbols as Kernel32;
  const nt = ffi.dlopen("ntdll.dll", NTDLL_SYMBOLS).symbols as Ntdll;
  const handleOrNull = (value: Handle | null): Handle | null => (value ? value : null);
  return {
    openProcess: (pid, access) => handleOrNull(k.OpenProcess(access, 0, pid)),
    closeHandle: (handle) => k.CloseHandle(handle) !== 0,
    ntSuspendProcess: (handle) => nt.NtSuspendProcess(handle),
    ntResumeProcess: (handle) => nt.NtResumeProcess(handle),
    getAffinity: (handle) => {
      const processMask = new BigUint64Array(1);
      const systemMask = new BigUint64Array(1);
      if (!k.GetProcessAffinityMask(handle, processMask, systemMask)) return null;
      return { process: processMask[0] ?? 0n, system: systemMask[0] ?? 0n };
    },
    setAffinity: (handle, mask) => k.SetProcessAffinityMask(handle, mask) !== 0,
    getPriorityClass: (handle) => k.GetPriorityClass(handle),
    setPriorityClass: (handle, priorityClass) => k.SetPriorityClass(handle, priorityClass) !== 0,
    createJobObject: () => handleOrNull(k.CreateJobObjectW(null, null)),
    setKillOnClose: (job) =>
      k.SetInformationJobObject(job, JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS, buildKillOnCloseJobInfo(), JOBOBJECT_EXTENDED_LIMIT_INFORMATION_SIZE) !== 0,
    assignProcessToJob: (job, process) => k.AssignProcessToJobObject(job, process) !== 0,
    listOwnHandles: () => {
      // The table can grow between the size query and the read: retry with the size the kernel reported.
      let size = 64 * 1024;
      for (let attempt = 0; attempt < 8; attempt++) {
        const buf = Buffer.alloc(size);
        const needed = new Uint32Array(1);
        const status = nt.NtQueryInformationProcess(CURRENT_PROCESS, PROCESS_HANDLE_INFORMATION_CLASS, buf, size, needed);
        if (status === STATUS_INFO_LENGTH_MISMATCH) {
          size = Math.max(size * 2, (needed[0] ?? 0) + 4096);
          continue;
        }
        return status < 0 ? null : parseProcessHandleSnapshot(buf);
      }
      return null;
    },
    passedHandles: () => {
      const handles = STD_HANDLE_IDS.map((id) => k.GetStdHandle(id)).filter((h): h is Handle => typeof h === "number" && h > 0);
      const info = Buffer.alloc(STARTUPINFOW_SIZE);
      info.writeUInt32LE(STARTUPINFOW_SIZE, 0);
      k.GetStartupInfoW(info);
      const cb = info.readUInt16LE(STARTUPINFOW_CB_RESERVED2_OFFSET);
      const table = Number(info.readBigUInt64LE(STARTUPINFOW_LP_RESERVED2_OFFSET));
      if (cb > 0 && table !== 0) handles.push(...parseCrtHandleTable(new Uint8Array(ffi.toArrayBuffer(table, 0, cb))));
      return handles;
    },
  };
};

/**
 * `bun:ffi`, or null when this runtime has none. It is a Bun built-in module,
 * so a static `import "bun:ffi"` would make the whole package unloadable under
 * Electron / Node (the desktop main process) and bundlers would try to resolve
 * it. The runtime selects the implementation instead: the require happens here,
 * inside a function only the process-control / job-object paths call, through
 * `createRequire` so no bundler or type checker sees the specifier.
 */
export const loadBunFfi = (): BunFfiModule | null => {
  try {
    return createRequire(import.meta.url)("bun:ffi") as BunFfiModule;
  } catch {
    return null;
  }
};

let cached: Win32Api | null | undefined;

/** The ffi-backed API, loaded once; null under Node / Electron (no `bun:ffi`). */
export const loadWin32Api = (): Win32Api | null => {
  if (cached === undefined) {
    const ffi = loadBunFfi();
    cached = ffi ? createWin32Api(ffi) : null;
  }
  return cached;
};
