/**
 * Render an xterm screen buffer to a self-contained SVG. Text is drawn as glyph outlines read
 * from bundled fonts (JetBrains Mono, with DejaVu Sans Mono for the symbols it lacks) rather
 * than as `<text>`, so the image looks the same in every browser and on every machine: no
 * system font fallback, no web font fetch. Each distinct glyph is defined once and placed with
 * `<use>`; box-drawing characters are stroked as lines so borders join seamlessly across rows.
 */

import { createRequire } from 'node:module'
import type { IBuffer, IBufferCell } from '@xterm/headless'
import * as fontkit from 'fontkit'

const require = createRequire(import.meta.url)

const FONT_SIZE = 14

/** Cell size in px. 0.6 em matches both fonts' advance width. */
const CELL_W = FONT_SIZE * 0.6

const CELL_H = 18

const PADDING = 20

const RADIUS = 10

const BACKGROUND = '#1b1d23'

const FOREGROUND = '#d4d7de'

/** ANSI 0–15, for the dev servers' own SGR colours. */
const ANSI = [
	'#1b1d23',
	'#f87171',
	'#4ade80',
	'#facc15',
	'#60a5fa',
	'#c084fc',
	'#22d3ee',
	'#d4d7de',
	'#6b7280',
	'#fca5a5',
	'#86efac',
	'#fde047',
	'#93c5fd',
	'#d8b4fe',
	'#67e8f9',
	'#faf9f6',
]

type Font = fontkit.Font

function load(path: string): Font {
	return fontkit.openSync(require.resolve(path)) as Font
}

const FONTS = {
	regular: load('jetbrains-mono/fonts/webfonts/JetBrainsMono-Regular.woff2'),
	bold: load('jetbrains-mono/fonts/webfonts/JetBrainsMono-Bold.woff2'),
	fallbackRegular: load('dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf'),
	fallbackBold: load('dejavu-fonts-ttf/ttf/DejaVuSansMono-Bold.ttf'),
}

/** Round to two decimals and drop trailing zeros: path data dominates the file size. */
const n = (value: number): string => String(Math.round(value * 100) / 100)

function hex(value: number): string {
	return `#${value.toString(16).padStart(6, '0')}`
}

/** xterm's 256-colour palette beyond the first 16: a 6×6×6 cube, then a grey ramp. */
function xterm256(index: number): string {
	if (index < 16) return ANSI[index] as string

	if (index >= 232) {
		const v = 8 + (index - 232) * 10

		return hex((v << 16) | (v << 8) | v)
	}

	const i = index - 16

	const level = (c: number) => (c === 0 ? 0 : 55 + c * 40)

	return hex((level(Math.floor(i / 36)) << 16) | (level(Math.floor(i / 6) % 6) << 8) | level(i % 6))
}

function mix(a: string, b: string, weight: number): string {
	const channel = (c: string, shift: number) => (Number.parseInt(c.slice(1), 16) >> shift) & 0xff

	let out = 0

	for (const shift of [16, 8, 0]) {
		out |= Math.round(channel(a, shift) * weight + channel(b, shift) * (1 - weight)) << shift
	}

	return hex(out)
}

function colors(cell: IBufferCell): { fg: string; bg: string | undefined } {
	let fg = cell.isFgRGB()
		? hex(cell.getFgColor())
		: cell.isFgPalette()
			? xterm256(cell.getFgColor())
			: FOREGROUND

	let bg = cell.isBgRGB()
		? hex(cell.getBgColor())
		: cell.isBgPalette()
			? xterm256(cell.getBgColor())
			: undefined

	if (cell.isInverse()) [fg, bg] = [bg ?? BACKGROUND, fg]

	if (cell.isDim()) fg = mix(fg, bg ?? BACKGROUND, 0.6)

	return { fg, bg }
}

/** Outline of one character as path data, at the origin of its cell's baseline. */
function glyphPath(char: string, bold: boolean): string {
	const code = char.codePointAt(0) as number

	const primary = bold ? FONTS.bold : FONTS.regular

	const font = primary.hasGlyphForCodePoint(code)
		? primary
		: bold
			? FONTS.fallbackBold
			: FONTS.fallbackRegular

	const glyph = font.glyphForCodePoint(code)

	const scale = FONT_SIZE / font.unitsPerEm

	// Centre a fallback glyph whose advance differs slightly from the cell.
	const dx = (CELL_W - glyph.advanceWidth * scale) / 2

	const letters = { moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C' }

	return glyph.path.commands
		.map(({ command, args }) => {
			if (command === 'closePath') return 'Z'

			const points: string[] = []

			for (let i = 0; i < args.length; i += 2) {
				points.push(`${n((args[i] as number) * scale + dx)} ${n(-(args[i + 1] as number) * scale)}`)
			}

			return `${letters[command]}${points.join(' ')}`
		})
		.join('')
}

/** Box-drawing characters stroked as lines: which edges each one reaches, and if it's rounded. */
const BOX: Record<string, { l?: 1; r?: 1; u?: 1; d?: 1; round?: 1 }> = {
	'─': { l: 1, r: 1 },
	'│': { u: 1, d: 1 },
	'┌': { r: 1, d: 1 },
	'┐': { l: 1, d: 1 },
	'└': { u: 1, r: 1 },
	'┘': { u: 1, l: 1 },
	'├': { u: 1, d: 1, r: 1 },
	'┤': { u: 1, d: 1, l: 1 },
	'┬': { l: 1, r: 1, d: 1 },
	'┴': { l: 1, r: 1, u: 1 },
	'┼': { l: 1, r: 1, u: 1, d: 1 },
	'╭': { r: 1, d: 1, round: 1 },
	'╮': { l: 1, d: 1, round: 1 },
	'╰': { u: 1, r: 1, round: 1 },
	'╯': { u: 1, l: 1, round: 1 },
}

function boxPath(char: string, x: number, y: number): string {
	const edges = BOX[char]

	if (!edges) return ''

	const cx = x + CELL_W / 2

	const cy = y + CELL_H / 2

	const r = CELL_W / 2

	const left = n(x)

	const right = n(x + CELL_W)

	const top = n(y)

	const bottom = n(y + CELL_H)

	if (edges.round) {
		if (edges.r && edges.d)
			return `M${right} ${n(cy)}A${n(r)} ${n(r)} 0 0 0 ${n(cx)} ${n(cy + r)}V${bottom}`

		if (edges.l && edges.d)
			return `M${left} ${n(cy)}A${n(r)} ${n(r)} 0 0 1 ${n(cx)} ${n(cy + r)}V${bottom}`

		if (edges.u && edges.r)
			return `M${n(cx)} ${top}V${n(cy - r)}A${n(r)} ${n(r)} 0 0 0 ${right} ${n(cy)}`

		return `M${n(cx)} ${top}V${n(cy - r)}A${n(r)} ${n(r)} 0 0 1 ${left} ${n(cy)}`
	}

	let d = ''

	if (edges.l && edges.r) d += `M${left} ${n(cy)}H${right}`
	else if (edges.l) d += `M${left} ${n(cy)}H${n(cx)}`
	else if (edges.r) d += `M${n(cx)} ${n(cy)}H${right}`

	if (edges.u && edges.d) d += `M${n(cx)} ${top}V${bottom}`
	else if (edges.u) d += `M${n(cx)} ${top}V${n(cy)}`
	else if (edges.d) d += `M${n(cx)} ${n(cy)}V${bottom}`

	return d
}

/** Append to the list under `key`, creating it on first use. Map keeps insertion order. */
function push<T>(map: Map<string, T[]>, key: string, value: T): void {
	const list = map.get(key)

	if (list) list.push(value)
	else map.set(key, [value])
}

/**
 * Render rows `[0, rows)` of `buffer`. Output is a pure function of the cells, so two
 * captures of the same screen produce identical bytes.
 */
export function renderSvg(buffer: IBuffer, cols: number, rows: number): string {
	const width = cols * CELL_W + PADDING * 2

	const height = rows * CELL_H + PADDING * 2

	// Baseline offset within a cell, centring the primary font's ascent–descent box.
	const { ascent, descent, unitsPerEm } = FONTS.regular

	const scale = FONT_SIZE / unitsPerEm

	const baseline = (CELL_H - (ascent - descent) * scale) / 2 + ascent * scale

	const glyphIds = new Map<string, string>()

	const defs: string[] = []

	const uses = new Map<string, string[]>()

	const strokes = new Map<string, string[]>()

	const fills = new Map<string, string[]>()

	const cell = buffer.getNullCell()

	for (let row = 0; row < rows; row++) {
		const line = buffer.getLine(row)

		if (!line) continue

		const y = PADDING + row * CELL_H

		for (let col = 0; col < cols; col++) {
			line.getCell(col, cell)

			const span = cell.getWidth()

			if (span === 0) continue

			const x = PADDING + col * CELL_W

			const { fg, bg } = colors(cell)

			if (bg)
				push(fills, bg, `M${n(x)} ${n(y)}h${n(CELL_W * span)}v${CELL_H}h${n(-CELL_W * span)}Z`)

			const char = cell.getChars()

			if (!char || char === ' ' || cell.isInvisible()) continue

			if (char in BOX) {
				push(strokes, fg, boxPath(char, x, y))

				continue
			}

			const bold = cell.isBold() !== 0

			const key = `${bold ? 'b' : 'r'}${char}`

			let id = glyphIds.get(key)

			if (!id) {
				id = `g${glyphIds.size}`

				glyphIds.set(key, id)

				defs.push(`<path id="${id}" d="${glyphPath(char, bold)}"/>`)
			}

			push(uses, fg, `<use href="#${id}" x="${n(x)}" y="${n(y + baseline)}"/>`)
		}
	}

	const body = [
		`<rect width="${n(width)}" height="${n(height)}" rx="${RADIUS}" fill="${BACKGROUND}"/>`,
		...[...fills].map(([fill, d]) => `<path fill="${fill}" d="${d.join('')}"/>`),
		...[...strokes].map(
			([stroke, d]) =>
				`<path fill="none" stroke="${stroke}" stroke-linecap="square" d="${d.join('')}"/>`,
		),
		...[...uses].map(([fill, list]) => `<g fill="${fill}">${list.join('')}</g>`),
	]

	return [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}">`,
		`<defs>${defs.join('')}</defs>`,
		...body,
		'</svg>',
		'',
	].join('\n')
}
