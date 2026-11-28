// POST /api/claude/check (Settings › Claude, "Check"): whether the Claude panel can work on this machine. What
// it needs, in the order it needs it, each tried for real: the service only for this machine; a pseudo-terminal
// (node-pty, an optional dependency with a native part), opened on a small program; Claude Code, found where the
// panel looks for it, and run for its version; and signed in, which only a message to Claude can tell, so one
// short one is sent. Once one fails the rest are not tried.
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import type { ClaudeCheck } from "@fasterism/shared/api";
import { findClaude, ownEnv, repairSpawnHelper } from "./claudehost.ts";

type Finding = ClaudeCheck["checks"][number];

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Runs a program to its end, with what it wrote; rejects after `timeoutMs`. */
function run(program: string, args: readonly string[], timeoutMs: number): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    // (a .cmd is a batch file, which Windows runs only through its shell; the arguments here are fixed words)
    const child = spawn(program, [...args], {
      cwd: tmpdir(),
      env: ownEnv(process.env),
      stdio: ["ignore", "pipe", "pipe"],
      shell: /\.cmd$/i.test(program),
      windowsHide: true,
    });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (data: string) => (output += data));
    child.stderr.setEncoding("utf8").on("data", (data: string) => (output += data));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`no answer within ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output: output.trim() });
    });
  });
}

/** Opens a pseudo-terminal on Node itself, which writes a word and ends: what the panel does with Claude Code. */
export async function checkTerminal(): Promise<Finding> {
  const label = "Terminal support (node-pty)";
  let pty: typeof import("node-pty");
  try {
    repairSpawnHelper();
    pty = await import("node-pty");
  } catch (err) {
    return {
      label,
      ok: false,
      detail: `node-pty could not be loaded (${message(err)}). It is installed with the app where it can be: run npm install again, and see its log.`,
    };
  }
  try {
    const seen = await new Promise<string>((resolve, reject) => {
      let written = "";
      const term = pty.spawn(process.execPath, ["-e", "process.stdout.write('fasterism-pty')"], {
        name: "xterm-256color",
        cols: 80,
        rows: 24,
        cwd: tmpdir(),
        env: ownEnv(process.env),
      });
      const timer = setTimeout(() => {
        term.kill();
        reject(new Error("the program in it did not finish within 10 s"));
      }, 10_000);
      term.onData((data) => (written += data));
      term.onExit(() => {
        clearTimeout(timer);
        resolve(written);
      });
    });
    return seen.includes("fasterism-pty")
      ? { label, ok: true, detail: "A terminal opened and ran a program." }
      : { label, ok: false, detail: "A terminal opened, but the program in it wrote nothing." };
  } catch (err) {
    return { label, ok: false, detail: `A terminal could not be opened: ${message(err)}` };
  }
}

export interface ClaudeCheckOptions {
  /** Whether the service listens on this machine's loopback address only (else there is no panel). */
  readonly loopback: boolean;
}

export async function checkClaude({ loopback }: ClaudeCheckOptions): Promise<ClaudeCheck> {
  const checks: Finding[] = [];
  const done = (): ClaudeCheck => ({ ok: checks.length === 4 && checks.every((check) => check.ok), checks });

  checks.push(
    loopback
      ? { label: "For this computer only", ok: true, detail: "The app answers only to this computer, as the panel needs." }
      : {
          label: "For this computer only",
          ok: false,
          detail:
            "The app was started for other computers too (--host): what is typed in the panel runs as you, so it is off. Start it without --host.",
        },
  );
  if (!loopback) return done();

  const pty = await checkTerminal();
  checks.push(pty);
  if (!pty.ok) return done();

  const label = "Claude Code installed";
  const claude = findClaude(process.env);
  if (claude === undefined) {
    checks.push({ label, ok: false, detail: "Claude Code was not found. Install it (https://claude.com/claude-code), then check again." });
    return done();
  }
  try {
    const { code, output } = await run(claude, ["--version"], 30_000);
    if (code !== 0) {
      checks.push({ label, ok: false, detail: `${claude} --version failed: ${output || `exit status ${code}`}` });
      return done();
    }
    checks.push({ label, ok: true, detail: `${output.split("\n")[0] ?? ""} (${claude})` });
  } catch (err) {
    checks.push({ label, ok: false, detail: `${claude} could not be run: ${message(err)}` });
    return done();
  }

  const signedIn = "Signed in";
  try {
    const { code, output } = await run(claude, ["-p", "Reply with the single word OK."], 120_000);
    checks.push(
      code === 0
        ? { label: signedIn, ok: true, detail: `Claude answered: ${output.slice(0, 80)}` }
        : {
            label: signedIn,
            ok: false,
            detail: `Claude Code could not get an answer: ${output.slice(0, 300) || `exit status ${code}`}. Run claude in a terminal once to sign in.`,
          },
    );
  } catch (err) {
    checks.push({ label: signedIn, ok: false, detail: `Claude Code did not answer: ${message(err)}` });
  }
  return done();
}
