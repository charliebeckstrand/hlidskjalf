import { Box, Text } from 'ink'
import { useTerminalSize } from '../../hooks/index.js'
import {
	columnWidths,
	FIXED_COLUMN_WIDTHS,
	logPanelHeight,
	MIN_LOG_PANEL_HEIGHT,
	nameColumnWidth,
	overallActivity,
	urlContentWidth,
} from '../../layout.js'
import type { LogView } from '../../logs/index.js'
import type { ProcessRow } from '../../types.js'
import { colors, HINTS } from '../../ui/index.js'
import { clampIndex } from '../../utilities.js'
import { Header } from '../chrome/index.js'
import { Cell } from '../primitives/index.js'
import { LogPanel } from './log-panel.js'
import { Process } from './process.js'

interface Props {
	processes: readonly ProcessRow[]
	selectedIndex: number
	title: string
	showMetrics?: boolean
	/** Frame-paced change subscription; the log panel listens on it for its own updates. */
	subscribe: (listener: () => void) => () => void
	getLog: (name: string) => LogView | undefined
}

export function Dashboard({
	processes,
	selectedIndex,
	title,
	showMetrics = false,
	subscribe,
	getLog,
}: Props) {
	const { columns, rows } = useTerminalSize()

	const activity = overallActivity(processes)

	// Natural width fits the longest name; the URL's full width is reserved first, then the
	// name takes what's left (truncating before it can squeeze the URL). These are cheap O(n)
	// passes recomputed each render — not worth memoizing for the dashboard's process counts.
	const naturalNameWidth = nameColumnWidth(processes)

	const naturalUrlWidth = urlContentWidth(processes)

	const { name: nameWidth, url: urlWidth } = columnWidths(
		columns,
		naturalNameWidth,
		naturalUrlWidth,
		showMetrics,
	)

	const logHeight = logPanelHeight(rows, processes.length)

	const safeIndex = clampIndex(selectedIndex, processes.length)

	const selected = processes[safeIndex]

	return (
		// The frame sizes itself to its content. The log panel is given a hard maximum
		// height (see `logPanelHeight`) that already reserves room for the header and a row
		// of bottom slack, so the panel can't grow tall enough to scroll the header off the
		// top — no frame-level clipping needed (and we avoid it deliberately: Ink's clipper
		// slices lines through a tokenizer that miscounts OSC 8 hyperlinks).
		<Box flexDirection="column">
			<Header title={title} activity={activity} columns={columns} hints={HINTS} />

			<Box paddingX={1} marginLeft={2} marginTop={1}>
				<Cell width={nameWidth}>
					<Text color={colors.muted} bold>
						Name
					</Text>
				</Cell>
				<Cell width={FIXED_COLUMN_WIDTHS.kind}>
					<Text color={colors.muted} bold>
						Kind
					</Text>
				</Cell>
				<Cell width={FIXED_COLUMN_WIDTHS.status}>
					<Text color={colors.muted} bold>
						Status
					</Text>
				</Cell>
				{showMetrics && (
					<>
						<Cell width={FIXED_COLUMN_WIDTHS.cpu}>
							<Text color={colors.muted} bold>
								CPU
							</Text>
						</Cell>
						<Cell width={FIXED_COLUMN_WIDTHS.mem}>
							<Text color={colors.muted} bold>
								MEM
							</Text>
						</Cell>
					</>
				)}
				<Text color={colors.muted} bold>
					URL
				</Text>
			</Box>

			{processes.map((proc, i) => (
				<Process
					key={proc.workspace.name}
					name={proc.workspace.name}
					kind={proc.workspace.kind}
					status={proc.status}
					url={proc.url}
					cpu={proc.metrics?.cpu}
					mem={proc.metrics?.mem}
					selected={i === safeIndex}
					nameWidth={nameWidth}
					showMetrics={showMetrics}
					urlWidth={urlWidth}
				/>
			))}

			{/* Log panel — hidden on a terminal too short to give it a usable height. */}
			{selected && logHeight >= MIN_LOG_PANEL_HEIGHT && (
				<LogPanel
					name={selected.workspace.name}
					height={logHeight}
					subscribe={subscribe}
					getLog={getLog}
				/>
			)}
		</Box>
	)
}
