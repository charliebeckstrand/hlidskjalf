import { defineConfig } from 'tsdown'

export default defineConfig({
	// `index` is the CLI bin; `config` is the public library surface that a
	// `hlidskjalf.config.ts` imports `defineConfig` from.
	entry: { index: 'src/index.tsx', config: 'src/config/index.ts' },
	format: 'esm',
	platform: 'node',
	target: 'node22',
	outDir: 'dist',
	// Keep `.js`/`.d.ts` names: package.json's bin and exports point at them.
	fixedExtension: false,
	clean: true,
	minify: true,
	// React and Ink pick their development builds when NODE_ENV is unset, which it is for
	// a CLI. Those builds add owner stacks, prop validation and debug tasks to every
	// render, so inline the production branch at build time.
	define: { 'process.env.NODE_ENV': JSON.stringify('production') },
	deps: {
		// React and Ink are devDependencies, so tsdown bundles them (and react-reconciler, which
		// ink pulls in) into the bin: the CLI is hermetic, never resolves them from the host
		// project, and installs nothing else. Ink lazily requires react-devtools-core only in
		// dev; it isn't installed, so keep it external rather than failing to resolve it.
		neverBundle: ['react-devtools-core'],
	},
	dts: true,
	// The bin needs a shebang, and a real `require` so bundled CJS deps (signal-exit, ws, …)
	// can require() Node built-ins from ESM. The React-free config entry and its chunk need
	// neither.
	banner: ({ fileName }) => {
		if (fileName.startsWith('config')) return undefined

		const shim = [
			"import { createRequire as __cjsRequire } from 'node:module';",
			'const require = __cjsRequire(import.meta.url);',
		]

		return { js: (fileName === 'index.js' ? ['#!/usr/bin/env node', ...shim] : shim).join('\n') }
	},
})
