import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

/**
 * A pseudo-terminal session for the one flow that truly needs a TTY:
 * Antigravity's interactive sign-in. Bare `agy` refuses to run without a
 * terminal (bubbletea: "could not open TTY: open /dev/tty"), so the
 * pipe-based LoginManager cannot drive it; Claude/Codex logins keep
 * using pipes and never touch this module.
 *
 * Mechanism: a tiny Python bridge instead of a native PTY binding.
 * node-pty is what Orca ships, but its install is a prebuild fetch with
 * a node-gyp rebuild fallback, and Manta's build has no native-module
 * pipeline (no @electron/rebuild step, no packaging yet) — adopting it
 * for one login flow would add a native toolchain to every build. The
 * bridge below uses only the system python3's standard library
 * (`pty.fork()` gives the child a session of its own with the pty slave
 * as its controlling terminal, which is exactly what makes /dev/tty
 * openable), so there is nothing to compile and nothing ABI-bound to
 * the Electron version. The helper is exercisable headlessly on any
 * POSIX machine with python3, which is how the VM driver tests it.
 *
 * Protocol (helper argv: `pty-bridge.py <cols> <rows> -- <cmd> [args]`):
 * - helper stdin  (fd 0): raw bytes for the pty master (keystrokes).
 * - helper stdout (fd 1): raw bytes from the pty master (TUI output,
 *   ANSI escapes intact — the renderer's terminal interprets them).
 * - helper fd 3: a one-way control pipe, newline-delimited JSON from
 *   this process: {"type":"resize","cols":N,"rows":M}. The helper
 *   applies TIOCSWINSZ to the master, and the kernel delivers SIGWINCH
 *   to the child's foreground process group.
 * - The helper exits with the child's exit status (128+signal when the
 *   child died by signal), so this process's 'close' code is the
 *   child's. When the helper itself is killed, the child gets SIGHUP
 *   (its controlling terminal's master is gone) plus an explicit
 *   SIGHUP/SIGTERM to its process group from the helper's handler.
 *
 * The bridge source is embedded here and materialized under the Manta
 * home on first use, so it can never drift from the code that speaks
 * its protocol and needs no build/packaging step to ship.
 */

const BRIDGE_PY = `import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios


def set_winsize(master, cols, rows):
    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def main():
    cols = int(sys.argv[1])
    rows = int(sys.argv[2])
    cmd = sys.argv[4:]
    pid, master = pty.fork()
    if pid == 0:
        # Child: pty.fork() made this a new session with the pty slave as
        # the controlling terminal on stdin/stdout/stderr. Drop every
        # inherited fd above stderr (the control pipe belongs to the
        # bridge, not to the program) and exec.
        for fd in range(3, 64):
            try:
                os.close(fd)
            except OSError:
                pass
        try:
            os.execvpe(cmd[0], cmd, os.environ)
        except Exception:
            os._exit(127)

    def on_terminate(signum, frame):
        try:
            os.killpg(pid, signal.SIGHUP)
        except OSError:
            pass
        try:
            os.killpg(pid, signal.SIGTERM)
        except OSError:
            pass
        os._exit(128 + signum)

    signal.signal(signal.SIGTERM, on_terminate)
    signal.signal(signal.SIGINT, on_terminate)
    set_winsize(master, cols, rows)

    open_fds = {0, master, 3}
    ctl_buf = b""
    status = None
    while True:
        if master not in open_fds and status is not None:
            break
        try:
            ready, _, _ = select.select(sorted(open_fds), [], [], 0.2)
        except InterruptedError:
            ready = []
        for fd in ready:
            if fd == master:
                try:
                    data = os.read(master, 65536)
                except OSError:
                    data = b""
                if data:
                    view = memoryview(data)
                    while view:
                        written = os.write(1, view)
                        view = view[written:]
                else:
                    open_fds.discard(master)
            elif fd == 0:
                try:
                    data = os.read(0, 65536)
                except OSError:
                    data = b""
                if data:
                    try:
                        os.write(master, data)
                    except OSError:
                        pass
                else:
                    open_fds.discard(0)
            elif fd == 3:
                try:
                    data = os.read(3, 4096)
                except OSError:
                    data = b""
                if data:
                    ctl_buf += data
                    while b"\\n" in ctl_buf:
                        line, ctl_buf = ctl_buf.split(b"\\n", 1)
                        try:
                            msg = json.loads(line)
                            if msg.get("type") == "resize":
                                set_winsize(master, int(msg["cols"]), int(msg["rows"]))
                        except Exception:
                            pass
                else:
                    open_fds.discard(3)
        wpid, st = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            status = st
            # Drain whatever the child printed on its way out.
            if master in open_fds:
                try:
                    while True:
                        ready, _, _ = select.select([master], [], [], 0.05)
                        if not ready:
                            break
                        data = os.read(master, 65536)
                        if not data:
                            break
                        os.write(1, data)
                except OSError:
                    pass
                open_fds.discard(master)
            break
    if status is None:
        _, status = os.waitpid(pid, 0)
    if os.WIFEXITED(status):
        os._exit(os.WEXITSTATUS(status))
    if os.WIFSIGNALED(status):
        os._exit(128 + os.WTERMSIG(status))
    os._exit(1)


main()
`

function mantaHome(): string {
  // Same resolution as accounts.ts (kept local so this module stays
  // dependency-free and testable without the account registry).
  return process.env['MANTA_HOME'] ?? join(homedir(), '.manta')
}

let helperPathCache: string | null = null

/** Materialize the embedded bridge script (rewritten only when it changes). */
export function ptyBridgePath(): string {
  if (helperPathCache) return helperPathCache
  const dir = mantaHome()
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'pty-bridge.py')
  let current: string | null = null
  try {
    current = readFileSync(path, 'utf8')
  } catch {
    current = null
  }
  if (current !== BRIDGE_PY) writeFileSync(path, BRIDGE_PY)
  helperPathCache = path
  return path
}

function pythonBinary(): string {
  // The system python3 is the contract (macOS ships /usr/bin/python3;
  // the bridge needs nothing beyond the standard library).
  return existsSync('/usr/bin/python3') ? '/usr/bin/python3' : 'python3'
}

export interface PtySpawnOptions {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  cols?: number
  rows?: number
}

export interface PtyExitInfo {
  /** The child's exit code (128+signal when signaled), or null when the bridge itself failed to start. */
  code: number | null
  signal: NodeJS.Signals | null
  /** The bridge's own stderr tail — diagnostics only, never shown as terminal output. */
  stderrTail: string
}

/**
 * One running PTY session. Output arrives as decoded UTF-8 text with
 * ANSI escapes intact; the caller owns interpreting it. Input is
 * written verbatim (terminal semantics: no newline is added).
 */
export class PtySession {
  private proc: ChildProcess
  private exited = false
  private killTimer: NodeJS.Timeout | null = null

  private constructor(
    proc: ChildProcess,
    onExit: (info: PtyExitInfo) => void,
    stderrTail: () => string
  ) {
    this.proc = proc
    proc.on('close', (code, signal) => {
      if (this.exited) return
      this.exited = true
      if (this.killTimer) clearTimeout(this.killTimer)
      onExit({ code, signal, stderrTail: stderrTail() })
    })
    proc.on('error', () => {
      // Spawn failure surfaces through 'close' as well; nothing extra
      // to do, but the listener must exist so it is not thrown.
    })
  }

  static spawn(
    options: PtySpawnOptions,
    onData: (text: string) => void,
    onExit: (info: PtyExitInfo) => void
  ): PtySession {
    const cols = options.cols ?? 80
    const rows = options.rows ?? 24
    const proc = spawn(
      pythonBinary(),
      [ptyBridgePath(), String(cols), String(rows), '--', options.command, ...options.args],
      {
        cwd: options.cwd,
        env: options.env,
        stdio: ['pipe', 'pipe', 'pipe', 'pipe']
      }
    )
    const decoder = new StringDecoder('utf8')
    proc.stdout?.on('data', (chunk: Buffer) => {
      const text = decoder.write(chunk)
      if (text) onData(text)
    })
    let stderr = ''
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-4096)
    })
    // A dying session must not crash the host with an unhandled stream
    // error (EPIPE on a closed pipe is expected during teardown).
    proc.stdin?.on('error', () => {})
    proc.stdout?.on('error', () => {})
    return new PtySession(proc, onExit, () => stderr)
  }

  /** Forward keystrokes / pasted text to the terminal, verbatim. */
  write(data: string): void {
    if (this.exited) return
    try {
      this.proc.stdin?.write(data)
    } catch {
      // The bridge is on its way out; the exit event settles the flow.
    }
  }

  /** Tell the terminal its new size; the child receives SIGWINCH. */
  resize(cols: number, rows: number): void {
    if (this.exited) return
    if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols <= 0 || rows <= 0) return
    const control = this.proc.stdio[3] as unknown as {
      write: (text: string) => void
    } | null
    if (control) {
      try {
        control.write(JSON.stringify({ type: 'resize', cols, rows }) + '\n')
      } catch {
        // Same teardown race as write(); the exit event settles it.
      }
    }
  }

  /** Terminate the session (SIGTERM to the bridge, SIGKILL after 3s — the LoginManager pattern). */
  kill(): void {
    if (this.exited) return
    this.proc.kill('SIGTERM')
    this.killTimer = setTimeout(() => {
      if (!this.exited) this.proc.kill('SIGKILL')
    }, 3000)
    this.killTimer.unref()
  }
}
