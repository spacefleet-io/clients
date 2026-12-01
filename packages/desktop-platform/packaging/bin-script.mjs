// A package.json script run without node_modules\.bin. Smart App Control (On on the Windows test laptop; REL-WIN-03 keeps it on) refuses
// bun's unsigned `.bin\*.exe` shims (CodeIntegrity 3033/3077 "electron-vite.exe did not meet the signing level"), so
// `bun run build` dies there with "bun: unknown error"; `bun x <bin>` runs the package's bin script itself. The
// package.json script stays the one source: its `K=V` prefixes become the command's environment, its first word the
// bin `bun x` runs. A script of any other shape is refused, never guessed.

const BIN_SCRIPT = /^((?:[A-Za-z_][A-Za-z0-9_]*=[^\s"&|<>^%]*\s+)*)([A-Za-z0-9@/._-]+)((?:\s+[^\s"&|<>^%]+)*)\s*$/;

/** `"K=1 electron-vite build"` → `{ env: { K: "1" }, bin: "electron-vite", args: ["build"] }`; throws on any other shape. */
export const parseBinScript = (script) => {
  const m = BIN_SCRIPT.exec(script.trim());
  if (!m) throw new Error(`script ${JSON.stringify(script)} is not "[K=V ...] <bin> [args]": no shim-free form (node_modules\\.bin shims are refused by Smart App Control)`);
  const env = Object.fromEntries(
    (m[1] ?? "")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]),
  );
  return { env, bin: m[2], args: (m[3] ?? "").trim().split(/\s+/).filter(Boolean) };
};
