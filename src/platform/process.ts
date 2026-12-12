import { type SpawnOptions, spawn, spawnSync } from 'node:child_process'

/** Whether the host is Windows. Read per call, not cached, so tests can pin the platform. */
export function isWindows(): boolean {
	return process.platform === 'win32'
}

/**
 * Whether a process tree can be frozen and thawed in place (`SIGSTOP`/`SIGCONT`). Windows has
 * no job-control signals, and suspending every thread of a tree needs native code.
 */
export function supportsSuspend(): boolean {
	return !isWindows()
}

/** A resolved `spawn` call: the file to run, its arguments, and platform-required options. */
export interface Invocation {
	file: string
	args: string[]
	options: SpawnOptions
}

/**
 * Arguments `cmd.exe` passes through literally. Anything else (`&`, `|`, `^`, `%`, quotes,
 * spaces) could split or rewrite the command line, so it's refused rather than escaped.
 * Workspace names already satisfy this: discovery drops any name that fails
 * `isValidPackageName`.
 */
const CMD_SAFE_ARG = /^[\w@./~:=-]+$/

/** `%SystemRoot%\System32`, for resolving system binaries without trusting `PATH`. */
export function system32(): string {
	return `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32`
}

/**
 * Resolve how to run `command args`. On POSIX that's the command itself. On Windows, package
 * managers install as `.cmd` shims, which `spawn` refuses to run without a shell (EINVAL since
 * Node 18.20.2), so the command goes through `cmd.exe /d /s /c` — the same line Node's
 * `shell: true` would build, assembled here because passing `args` alongside `shell: true` is
 * deprecated (DEP0190) and would print a warning over the dashboard. `windowsHide` keeps a
 * console window from flashing up for the shell.
 */
export function resolveInvocation(command: string, args: readonly string[]): Invocation {
	if (!isWindows()) return { file: command, args: [...args], options: {} }

	for (const arg of [command, ...args]) {
		if (!CMD_SAFE_ARG.test(arg)) throw new Error(`unsafe argument for cmd.exe: ${arg}`)
	}

	return {
		file: process.env.ComSpec ?? `${system32()}\\cmd.exe`,
		args: ['/d', '/s', '/c', `"${[command, ...args].join(' ')}"`],
		options: { windowsHide: true, windowsVerbatimArguments: true },
	}
}

/**
 * Spawn options that give a child a process tree hlidskjalf can kill as a unit. On POSIX that's
 * its own process group (`detached`), signalled by negative pid. On Windows `detached` would
 * instead detach the child from the console, so every console program it starts opens a window
 * of its own; the tree is found by parent links at kill time (`taskkill /T`) instead.
 */
export function ownGroupOptions(): SpawnOptions {
	return isWindows() ? {} : { detached: true }
}

/** `taskkill` arguments that force-kill `pid` and every descendant still linked to it. */
function taskkillArgs(pid: number): string[] {
	return ['/pid', String(pid), '/T', '/F']
}

/**
 * Signal the tree rooted at `pid`. Returns false when nothing was signalled — the POSIX group is
 * already gone — so the caller can fall back to the bare child.
 *
 * Windows has no signals to deliver: console programs ignore the polite close `taskkill`
 * sends without `/F`, so `SIGTERM` and `SIGKILL` both force-kill the tree, and `SIGSTOP` and
 * `SIGCONT` do nothing (see {@link supportsSuspend}). `taskkill` runs detached from the event
 * loop; the caller observes the tree's end through the child's `close` event as on POSIX.
 */
export function killTreeByPid(pid: number, signal: NodeJS.Signals): boolean {
	if (!isWindows()) {
		try {
			process.kill(-pid, signal)

			return true
		} catch {
			return false
		}
	}

	if (signal === 'SIGSTOP' || signal === 'SIGCONT') return true

	const killer = spawn(`${system32()}\\taskkill.exe`, taskkillArgs(pid), {
		stdio: 'ignore',
		windowsHide: true,
	})

	// taskkill missing or blocked: end at least the root, as POSIX's fallback does.
	killer.on('error', () => {
		try {
			process.kill(pid)
		} catch {
			// Already gone.
		}
	})

	killer.unref()

	return true
}

/**
 * Force-kill the tree rooted at `pid` before returning, for exit paths where nothing
 * asynchronous can run (a `process.on('exit')` handler). Returns false when nothing was killed.
 */
export function killTreeByPidSync(pid: number): boolean {
	if (!isWindows()) return killTreeByPid(pid, 'SIGKILL')

	const result = spawnSync(`${system32()}\\taskkill.exe`, taskkillArgs(pid), {
		stdio: 'ignore',
		windowsHide: true,
		timeout: 2_000,
	})

	// 0: killed. 128: no such process. Anything else (or a spawn error) left it running.
	return result.error === undefined && result.status === 0
}
