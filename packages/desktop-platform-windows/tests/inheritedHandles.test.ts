// @bugfix @regression-proof: on Windows the runtime kept Electron's `--remote-debugging-port` bound after an app-kill.
// Electron 45's libuv (1.52.1) spawns with bInheritHandles=TRUE and no handle list, Chromium's sockets are inheritable,
// so runtime.exe held the DevTools listener and connections and, adopted on relaunch, outlived Electron with them
// (#5712, runs 66052 / 65444). Reproduced 2026-12-03: a node-spawned bun child of a parent holding an
// inheritable listener kept the port in LISTEN after the parent closed it; with closeInheritedHandles it closed 36
// inherited handles and the port could be bound again.
// @req PLAT-DESK-15
import { describe, expect, it } from "vitest";
import { closeInheritedHandles } from "../src/inheritedHandles";
import { createWindowsProcesses } from "../src/processes";
import {
  createWin32Api,
  CURRENT_PROCESS,
  OBJ_INHERIT,
  parseCrtHandleTable,
  parseProcessHandleSnapshot,
  PROCESS_HANDLE_INFORMATION_CLASS,
  PROCESS_HANDLE_SNAPSHOT_HEADER_SIZE,
  PROCESS_HANDLE_TABLE_ENTRY_INFO_SIZE,
  STARTUPINFOW_CB_RESERVED2_OFFSET,
  STARTUPINFOW_LP_RESERVED2_OFFSET,
  STATUS_INFO_LENGTH_MISMATCH,
  type BunFfiModule,
  type HandleEntry,
  type Win32Api,
} from "../src/win32api";

const OBJ_PROTECT_CLOSE = 0x1;

/** A PROCESS_HANDLE_SNAPSHOT_INFORMATION as the kernel writes it (64-bit), with filler in the fields the parser skips. */
const snapshotBytes = (entries: HandleEntry[], size = PROCESS_HANDLE_SNAPSHOT_HEADER_SIZE + entries.length * PROCESS_HANDLE_TABLE_ENTRY_INFO_SIZE): Buffer => {
  const buf = Buffer.alloc(size);
  buf.writeBigUInt64LE(BigInt(entries.length), 0);
  buf.writeBigUInt64LE(0xdead_beefn, 8);
  entries.forEach((e, i) => {
    const at = PROCESS_HANDLE_SNAPSHOT_HEADER_SIZE + i * PROCESS_HANDLE_TABLE_ENTRY_INFO_SIZE;
    buf.writeBigUInt64LE(BigInt(e.value), at);
    buf.writeBigUInt64LE(7n, at + 8); // HandleCount
    buf.writeBigUInt64LE(9n, at + 16); // PointerCount
    buf.writeUInt32LE(0x1f_01ff, at + 24); // GrantedAccess
    buf.writeUInt32LE(e.typeIndex, at + 28);
    buf.writeUInt32LE(e.attributes, at + 32);
    buf.writeUInt32LE(0xffff_ffff, at + 36); // Reserved
  });
  return buf;
};

/** The lpReserved2 CRT fd table: int count; BYTE flags[count]; HANDLE handles[count] (unaligned). */
const crtTableBytes = (handles: bigint[]): Buffer => {
  const buf = Buffer.alloc(4 + handles.length * 9);
  buf.writeInt32LE(handles.length, 0);
  handles.forEach((h, i) => {
    buf.writeUInt8(0x01, 4 + i);
    buf.writeBigInt64LE(h, 4 + handles.length + i * 8);
  });
  return buf;
};

describe("handle snapshot parsing", () => {
  it("reads HandleValue @0, ObjectTypeIndex @28 and HandleAttributes @32 of each 40-byte entry after the 16-byte header", () => {
    const entries = [
      { value: 0x4, typeIndex: 37, attributes: 0 },
      { value: 0x1a4, typeIndex: 42, attributes: OBJ_INHERIT },
      { value: 0x10_0000, typeIndex: 21, attributes: OBJ_INHERIT | OBJ_PROTECT_CLOSE },
    ];
    expect(PROCESS_HANDLE_TABLE_ENTRY_INFO_SIZE).toBe(40);
    expect(PROCESS_HANDLE_SNAPSHOT_HEADER_SIZE).toBe(16);
    expect(parseProcessHandleSnapshot(snapshotBytes(entries))).toEqual(entries);
  });

  it("stops at the entries the buffer holds when NumberOfHandles claims more", () => {
    const buf = snapshotBytes([{ value: 8, typeIndex: 1, attributes: 2 }]);
    buf.writeBigUInt64LE(1000n, 0);
    expect(parseProcessHandleSnapshot(buf)).toEqual([{ value: 8, typeIndex: 1, attributes: 2 }]);
    expect(parseProcessHandleSnapshot(Buffer.alloc(8))).toEqual([]);
  });

  it("reads the CRT fd table's unaligned handles and drops unused slots", () => {
    expect(parseCrtHandleTable(crtTableBytes([0n, 0x2c4n, -1n, 0x2c8n, -2n]))).toEqual([0x2c4, 0x2c8]);
    expect(parseCrtHandleTable(Buffer.alloc(2))).toEqual([]);
  });
});

describe("createWin32Api handle snapshot over a fake ffi", () => {
  const fake = (opts: { snapshot: Buffer; crt: Buffer | null; std: Array<number | null> }) => {
    const calls: Array<{ fn: string; args: unknown[] }> = [];
    const native = new Map<number, Buffer>();
    if (opts.crt) native.set(0x7000, opts.crt);
    const answers: Record<string, (...args: unknown[]) => unknown> = {
      NtQueryInformationProcess: (_p, _c, info, size, needed) => {
        (needed as Uint32Array)[0] = opts.snapshot.length;
        if ((size as number) < opts.snapshot.length) return STATUS_INFO_LENGTH_MISMATCH;
        opts.snapshot.copy(info as Buffer);
        return 0;
      },
      GetStdHandle: (id) => opts.std[-(id as number) - 10] ?? null,
      GetStartupInfoW: (info) => {
        if (!opts.crt) return;
        (info as Buffer).writeUInt16LE(opts.crt.length, STARTUPINFOW_CB_RESERVED2_OFFSET);
        (info as Buffer).writeBigUInt64LE(0x7000n, STARTUPINFOW_LP_RESERVED2_OFFSET);
      },
    };
    const ffi: BunFfiModule = {
      dlopen: (_path, defs) => {
        const symbols: Record<string, (...args: unknown[]) => unknown> = {};
        for (const name of Object.keys(defs)) {
          symbols[name] = (...args: unknown[]) => {
            calls.push({ fn: name, args });
            return answers[name] ? answers[name](...args) : 1;
          };
        }
        return { symbols };
      },
      toArrayBuffer: (ptr, offset, length) => {
        const mem = native.get(ptr);
        if (!mem) throw new Error(`no native memory at ${ptr}`);
        return mem.buffer.slice(mem.byteOffset + offset, mem.byteOffset + offset + length) as ArrayBuffer;
      },
    };
    return { api: createWin32Api(ffi), calls };
  };

  it("queries ProcessHandleInformation of the current-process pseudo handle and grows the buffer on STATUS_INFO_LENGTH_MISMATCH", () => {
    const entries = Array.from({ length: 2000 }, (_, i) => ({ value: 4 * (i + 1), typeIndex: 42, attributes: i % 2 ? OBJ_INHERIT : 0 }));
    const { api, calls } = fake({ snapshot: snapshotBytes(entries), crt: null, std: [] });
    expect(api.listOwnHandles()).toEqual(entries);
    const queries = calls.filter((c) => c.fn === "NtQueryInformationProcess");
    console.info("[windows-inherited:snapshot] %d queries, sizes %s", queries.length, queries.map((q) => q.args[3]).join(","));
    expect(queries.length).toBe(2);
    expect(queries[0]?.args.slice(0, 2)).toEqual([CURRENT_PROCESS, PROCESS_HANDLE_INFORMATION_CLASS]);
    expect(queries[1]?.args[3] as number).toBeGreaterThanOrEqual(PROCESS_HANDLE_SNAPSHOT_HEADER_SIZE + 2000 * PROCESS_HANDLE_TABLE_ENTRY_INFO_SIZE);
  });

  it("returns null when the query fails", () => {
    const { api } = fake({ snapshot: Buffer.alloc(0), crt: null, std: [] });
    const failing = createWin32Api({
      dlopen: (_p, defs) => ({ symbols: Object.fromEntries(Object.keys(defs).map((n) => [n, () => (n === "NtQueryInformationProcess" ? 0xc000_0022 | 0 : 1)])) }),
      toArrayBuffer: () => new ArrayBuffer(0),
    });
    expect(failing.listOwnHandles()).toBeNull();
    expect(api.listOwnHandles()).toEqual([]);
  });

  it("passedHandles: the three std handles and the STARTUPINFO CRT fd table", () => {
    const { api, calls } = fake({ snapshot: Buffer.alloc(0), crt: crtTableBytes([-2n, 0x30cn, 0x310n]), std: [null, 0x30c, 0x310] });
    expect(api.passedHandles().sort()).toEqual([0x30c, 0x30c, 0x310, 0x310]);
    expect(calls.filter((c) => c.fn === "GetStdHandle").map((c) => c.args[0])).toEqual([-10, -11, -12]);
    const startup = calls.find((c) => c.fn === "GetStartupInfoW")?.args[0] as Buffer;
    expect(startup.length).toBe(104);
    expect(startup.readUInt32LE(0)).toBe(104); // cb
  });
});

describe("closeInheritedHandles", () => {
  const api = (snapshot: HandleEntry[] | null, passed: number[], refuse: number[] = []) => {
    const closed: number[] = [];
    const fake: Win32Api = {
      openProcess: () => null,
      closeHandle: (h) => {
        if (refuse.includes(h)) return false;
        closed.push(h);
        return true;
      },
      ntSuspendProcess: () => 0,
      ntResumeProcess: () => 0,
      getAffinity: () => null,
      setAffinity: () => false,
      getPriorityClass: () => 0,
      setPriorityClass: () => false,
      createJobObject: () => null,
      setKillOnClose: () => false,
      assignProcessToJob: () => false,
      listOwnHandles: () => snapshot,
      passedHandles: () => passed,
    };
    return { fake, closed };
  };

  it("closes every inheritable handle the parent did not pass on purpose and keeps the std / stdio-table handles and its own", () => {
    const snapshot = [
      { value: 0x10, typeIndex: 37, attributes: 0 }, // the runtime's own, not inheritable
      { value: 0x1a4, typeIndex: 42, attributes: OBJ_INHERIT }, // Electron's DevTools listener
      { value: 0x1a8, typeIndex: 42, attributes: OBJ_INHERIT }, // a DevTools connection
      { value: 0x30c, typeIndex: 37, attributes: OBJ_INHERIT }, // stdout: the log file
      { value: 0x310, typeIndex: 37, attributes: OBJ_INHERIT }, // stderr: the log file
      { value: 0x400, typeIndex: 21, attributes: OBJ_INHERIT | OBJ_PROTECT_CLOSE }, // refuses CloseHandle
    ];
    const { fake, closed } = api(snapshot, [0x30c, 0x310], [0x400]);
    const count = closeInheritedHandles(fake);
    console.info("[windows-inherited:close] closed %s -> %d", closed.map((h) => `0x${h.toString(16)}`).join(","), count);
    expect(closed).toEqual([0x1a4, 0x1a8]);
    expect(count).toBe(2);
  });

  it("does nothing without bun:ffi or a snapshot", () => {
    expect(closeInheritedHandles(null)).toBe(0);
    const { fake, closed } = api(null, []);
    expect(closeInheritedHandles(fake)).toBe(0);
    expect(closed).toEqual([]);
  });

  it("is the Windows ProcessLayer's closeInheritedHandles (0 under Node / off Windows: no bun:ffi kernel32)", () => {
    const processes = createWindowsProcesses();
    expect(typeof processes.closeInheritedHandles).toBe("function");
    expect(processes.withoutInheritedHandles("runtime.exe", ["--x"])).toEqual({ command: "runtime.exe", args: ["--x"] });
  });
});
