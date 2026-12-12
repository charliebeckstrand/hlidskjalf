/**
 * The Windows process table, read through one long-lived PowerShell. Windows has no `ps` and
 * no `/proc`; `Win32_Process` is the stock source of parent links, CPU time and working set,
 * and PowerShell the stock way to reach it without a native addon. Starting PowerShell costs
 * around half a second of CPU, far too much to pay every poll, so one session is kept open and
 * fed a query per sample over stdin.
 */

import { type ChildProcess, spawn } from 'node:child_process'
import { system32 } from '../platform/index.js'
import { createUnrefTimer } from '../timers.js'

/** Printed after each answer so the reader knows where one sample's rows end. */
const END_MARKER = '__hlidskjalf_end__'

/**
 * One row per process: `pid ppid cpu100ns workingSetBytes`, then the end marker. Selecting
 * only these properties keeps WMI from materialising the rest of each instance.
 */
export const PROCESS_QUERY = [
	'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,KernelModeTime,UserModeTime,WorkingSetSize',
	'| ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.KernelModeTime + $_.UserModeTime) $($_.WorkingSetSize)" }',
	`; '${END_MARKER}'`,
].join(' ')

export interface ProcessTable {
	/** Resolve the raw rows of one sample, or reject if the session fails or exceeds `timeoutMs`. */
	read(timeoutMs: number): Promise<string>
	/** End the session. A later `read` starts a fresh one. */
	close(): void
}

/**
 * Open the PowerShell session lazily on first read and reopen it after a failure. A query that
 * times out kills the session rather than leaving a wedged one to answer late into the next
 * sample.
 */
export function createProcessTable(): ProcessTable {
	let shell: ChildProcess | null = null

	let buffer = ''

	let pending: { resolve(rows: string): void; reject(error: Error): void } | null = null

	const fail = (error: Error) => {
		const waiter = pending

		pending = null

		waiter?.reject(error)
	}

	const close = () => {
		const current = shell

		shell = null

		buffer = ''

		if (current) {
			current.stdin?.end()

			current.kill()
		}

		fail(new Error('process table closed'))
	}

	const open = (): ChildProcess => {
		const child = spawn(
			`${system32()}\\WindowsPowerShell\\v1.0\\powershell.exe`,
			['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
			{ stdio: 'pipe', windowsHide: true },
		)

		child.stdout?.setEncoding('utf8')

		child.stdout?.on('data', (chunk: string) => {
			if (shell !== child) return

			buffer += chunk

			const end = buffer.indexOf(END_MARKER)

			if (end === -1) return

			const rows = buffer.slice(0, end)

			// Anything after the marker is its line ending; the next answer starts clean.
			buffer = ''

			const waiter = pending

			pending = null

			waiter?.resolve(rows)
		})

		// A stdio or spawn error, or the session exiting, fails the sample in flight; the next
		// read reopens.
		const onGone = () => {
			if (shell !== child) return

			shell = null

			buffer = ''

			fail(new Error('process table session ended'))
		}

		child.on('error', onGone)
		child.on('close', onGone)
		child.stdin?.on('error', () => {})
		child.stdout?.on('error', () => {})
		child.stderr?.on('error', () => {})

		// Drain stderr so a chatty failure can't fill the pipe and stall the session.
		child.stderr?.resume()

		// The session must never keep hlidskjalf alive; stdin's EOF on our exit ends it too.
		child.unref()

		return child
	}

	return {
		read(timeoutMs) {
			if (pending) return Promise.reject(new Error('a read is already in flight'))

			shell ??= open()

			const current = shell

			return new Promise<string>((resolve, reject) => {
				// Every path that replaces the session settles this read first, clearing the timer,
				// so when it fires the session it times out is still `current`.
				const timer = createUnrefTimer(timeoutMs, close)

				pending = {
					resolve(rows) {
						clearTimeout(timer)

						resolve(rows)
					},
					reject(error) {
						clearTimeout(timer)

						reject(error)
					},
				}

				current.stdin?.write(`${PROCESS_QUERY}\n`)
			})
		},
		close,
	}
}
