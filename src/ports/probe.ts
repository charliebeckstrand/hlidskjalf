import { connect } from 'node:net'

/** Per-host connect timeout. Loopback answers or refuses in well under a millisecond. */
const CONNECT_TIMEOUT_MS = 500

/**
 * Loopback hosts a dev server can be reached on. Both families are tried: a server bound only
 * to `::1` refuses on 127.0.0.1, and on macOS one bound only to 127.0.0.1 refuses on `::1`.
 */
const LOOPBACK_HOSTS = ['127.0.0.1', '::1']

function accepts(host: string, port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = connect({ host, port })

		const done = (open: boolean) => {
			socket.destroy()

			resolve(open)
		}

		socket.setTimeout(CONNECT_TIMEOUT_MS, () => done(false))

		socket.once('connect', () => done(true))

		// Refused, unreachable (no IPv6 loopback) or reset: nothing we can start against.
		socket.once('error', () => done(false))
	})
}

/**
 * Whether something already accepts connections on `port` on loopback. A connect rather than a
 * test bind: binding races the app for the port it is about to take, and its result depends on
 * per-OS address-reuse rules (a wildcard bind succeeds beside a loopback one on macOS and
 * Windows), whereas a successful connect means the same thing everywhere. Never throws.
 */
export async function isPortInUse(port: number): Promise<boolean> {
	const results = await Promise.all(LOOPBACK_HOSTS.map((host) => accepts(host, port)))

	return results.includes(true)
}
