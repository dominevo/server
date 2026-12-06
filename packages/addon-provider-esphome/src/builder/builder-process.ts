import { execFileSync, spawn } from "node:child_process";
import { connect } from "node:net";
import type { BuilderChild } from "./builder-supervisor.js";

export interface SpawnBuilderOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
}

/**
 * The real child. It is NOT detached: it stays in the addon runner's process group and is reaped
 * with it (D668). stdin is closed; the secrets travel by file, never by argv or environment.
 */
export function spawnBuilderChild(
  cmd: string,
  args: readonly string[],
  options: SpawnBuilderOptions,
): BuilderChild {
  const child = spawn(cmd, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    pid: child.pid,
    kill: (signal) => signalTree(child.pid, signal, () => child.kill(signal)),
    onExit: (handler) => {
      child.once("exit", (code) => handler(code));
      child.once("error", () => handler(null));
    },
    onLine: (handler) => {
      for (const stream of [child.stdout, child.stderr]) {
        let pending = "";
        stream.setEncoding("utf8");
        stream.on("data", (chunk: string) => {
          const lines = (pending + chunk).split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) if (line.length > 0) handler(line);
        });
      }
    },
  };
}

/** `pid → ppid` rows from `ps -A -o pid=,ppid=`. */
export function parsePsTable(text: string): ReadonlyMap<number, number> {
  const rows = new Map<number, number>();
  for (const line of text.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (
      pid !== undefined &&
      ppid !== undefined &&
      Number.isInteger(pid) &&
      Number.isInteger(ppid)
    ) {
      rows.set(pid, ppid);
    }
  }
  return rows;
}

/** Every descendant of `root`, deepest first, so a signal reaches children before their parent. */
export function descendantsOf(
  root: number,
  table: ReadonlyMap<number, number>,
): readonly number[] {
  const order: number[] = [];
  const walk = (pid: number): void => {
    for (const [child, parent] of table) {
      if (parent === pid && child !== pid) {
        walk(child);
        order.push(child);
      }
    }
  };
  walk(root);
  return order;
}

/**
 * Signal the child's whole subtree: a compile is a grandchild of the builder and would outlive an
 * idle stop. The child stays in the runner's process group (D668 reaps it with the runner), so it
 * cannot be signalled as a group of its own; its descendants are read before the signal, while
 * they are still parented to it.
 */
function signalTree(
  pid: number | undefined,
  signal: NodeJS.Signals,
  killRoot: () => void,
): void {
  if (pid !== undefined && process.platform !== "win32") {
    try {
      const table = parsePsTable(
        execFileSync("ps", ["-A", "-o", "pid=,ppid="], {
          encoding: "utf8",
          timeout: 2_000,
        }),
      );
      for (const d of descendantsOf(pid, table)) {
        try {
          process.kill(d, signal);
        } catch {
          // gone already
        }
      }
    } catch {
      // `ps` unavailable: the root is still signalled below
    }
  }
  killRoot();
}

const READY_POLL_MS = 250;
const READY_TIMEOUT_MS = 90_000;

/** Resolves once something accepts connections on the socket; rejects after the timeout. */
export async function waitForSocket(
  socketPath: string,
  signal: AbortSignal,
  timeoutMs: number = READY_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (signal.aborted)
      throw new Error("waiting for the builder socket was cancelled");
    const ok = await new Promise<boolean>((resolve) => {
      const s = connect(socketPath);
      s.once("connect", () => {
        s.destroy();
        resolve(true);
      });
      s.once("error", () => resolve(false));
    });
    if (ok) return;
    if (Date.now() >= deadline)
      throw new Error("the builder did not open its socket in time");
    await new Promise((r) => setTimeout(r, READY_POLL_MS));
  }
}
