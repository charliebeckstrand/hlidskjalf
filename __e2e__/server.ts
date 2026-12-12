/**
 * A deterministic fake dev server for the end-to-end suite. Each fixture workspace's `dev`
 * script runs this with `node`, which strips the types. It records its PID, listens on an
 * ephemeral port, prints a Vite-style ready line carrying that port, then writes a fixed
 * number of numbered lines and stays up with no further output, so the screen settles.
 *
 * Unlike the soak server it has no orphan guard: a dev server that outlives hlidskjalf is
 * exactly what the shutdown tests look for, and the harness reaps survivors itself.
 *
 * argv: <name> <pidDir> <lines> [stubborn]
 *
 * `stubborn` ignores SIGTERM, like a server whose shutdown hook hangs, so only the SIGKILL
 * escalation can stop it. It records each SIGTERM it ignores
 * in a `.sigterm` file beside its PID file.
 */

import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const [name = 'app', pidDir = '.', count = '0', mode] = process.argv.slice(2)

writeFileSync(join(pidDir, `${name}-${process.pid}`), '')

// Leave a mark so a test can tell the SIGTERM landed. Not on stdout: the signal goes to the
// whole group, and pnpm, which owns the pipe to hlidskjalf, doesn't ignore it.
if (mode === 'stubborn') {
	process.on('SIGTERM', () => writeFileSync(join(pidDir, `${name}-${process.pid}.sigterm`), ''))
}

const server = createServer((_req, res) => res.end('ok'))

server.listen(0, '127.0.0.1', () => {
	const address = server.address()

	const port = typeof address === 'object' && address ? address.port : 0

	let out = `  ➜  Local:   http://localhost:${port}/\n`

	for (let i = 1; i <= Number(count); i++) out += `${name} line ${String(i).padStart(3, '0')}\n`

	process.stdout.write(out)
})
