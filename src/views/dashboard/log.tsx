import { Box, Text } from 'ink'
import { memo } from 'react'
import { LOG_PANEL_FRAME_ROWS } from '../../layout.js'
import { compileNeedle, highlightSegments, lineMatches, logRowKeys } from '../../logs/index.js'
import { colors } from '../../ui/index.js'
import { Panel } from '../primitives/index.js'

/**
 * Element-wise compare of two visible windows. The slices hold the same string instances
 * across renders, so an unchanged window compares as a cheap run of reference checks.
 */
function sameLines(a: string[], b: string[]): boolean {
	if (a.length !== b.length) return false

	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false

	return true
}

/**
 * The log scrollback. Presentational: it takes the already-sliced visible lines rather
 * than the process, and is memoized on that content. A row change (status, URL, metrics) or
 * a resize re-renders the dashboard and the {@link ./log-panel.tsx | LogPanel} above this,
 * which re-slices the same window; the memo then skips rebuilding its rows. Custom compare
 * because the slice is a fresh array each render; its element strings are stable, so the
 * comparison short-circuits to pointer checks.
 */
export const Log = memo(
	function Log({
		lines,
		height,
		startIndex,
		hiddenCount,
		atBottom,
		query = '',
		editing = false,
		current,
		position = 0,
		matchCount = 0,
	}: {
		lines: string[]
		height: number
		startIndex: number
		hiddenCount: number
		atBottom: boolean
		/** The search query; matching text in the visible rows is highlighted. */
		query?: string
		/** True while the `/` prompt is open. */
		editing?: boolean
		/** Sequence number of the current match, drawn in a stronger colour. */
		current?: number
		/** 1-based position of the current match, or 0 when there's none. */
		position?: number
		matchCount?: number
	}) {
		const { rows, fills } = logRowKeys(lines, startIndex, height)

		// Compiled per render, not per row; a render already means the window or query changed.
		const needle = compileNeedle(query)

		// No `overflow="hidden"`: each row is a single truncated line and the fills pad to the
		// panel height, so nothing spills, and clipping made Ink re-slice every row each frame.
		return (
			<Panel height={height + LOG_PANEL_FRAME_ROWS} marginX={1} marginTop={1}>
				<Box marginBottom={1}>
					<Text color={colors.accentBright} bold>
						Logs
					</Text>
					{(editing || query !== '') && (
						<Text color={colors.highlight}>
							{'   '}/{query}
							{editing ? (
								'▏'
							) : (
								<Text color={matchCount === 0 ? colors.warning : colors.muted}>
									{' '}
									{matchCount === 0
										? 'no matches'
										: position > 0
											? `${position}/${matchCount}`
											: `${matchCount} matches`}
								</Text>
							)}
						</Text>
					)}
					{!atBottom && (
						<Text color={colors.warning}>
							{'   '}⏸ scrolled · {hiddenCount} below · End to follow
						</Text>
					)}
				</Box>
				{rows.map((row) =>
					needle && lineMatches(row.line, needle) ? (
						// A matching row is redrawn from its unstyled text, so the highlight can't
						// collide with the line's own SGR colours.
						<Text key={row.id} wrap="truncate">
							{highlightSegments(row.line, needle).map((segment, i) =>
								segment.match ? (
									<Text
										// biome-ignore lint/suspicious/noArrayIndexKey: segments are positional and rebuilt together
										key={i}
										inverse
										color={row.id === current ? colors.warning : colors.accentBright}
									>
										{segment.text}
									</Text>
								) : (
									segment.text
								),
							)}
						</Text>
					) : (
						<Text key={row.id} wrap="truncate">
							{row.line}
						</Text>
					),
				)}
				{fills.map((id) => (
					<Text key={`fill-${id}`}> </Text>
				))}
			</Panel>
		)
	},
	(prev, next) =>
		prev.height === next.height &&
		prev.startIndex === next.startIndex &&
		prev.hiddenCount === next.hiddenCount &&
		prev.atBottom === next.atBottom &&
		prev.query === next.query &&
		prev.editing === next.editing &&
		prev.current === next.current &&
		prev.position === next.position &&
		prev.matchCount === next.matchCount &&
		sameLines(prev.lines, next.lines),
)
