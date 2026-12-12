import { Box, Text } from 'ink'
import { memo } from 'react'
import { FIXED_COLUMN_WIDTHS } from '../../layout.js'
import type { Status, WorkspaceKind } from '../../types.js'
import {
	colors,
	cpuColor,
	formatCpu,
	formatMem,
	hyperlink,
	memColor,
	statusDisplay,
	truncateEnd,
} from '../../ui/index.js'
import { Cell, StatusGlyph } from '../primitives/index.js'

const kindLabel = {
	package: 'pkg',
	app: 'app',
	service: 'svc',
} satisfies Record<WorkspaceKind, string>

function MetricsCells({ cpu, mem }: { cpu?: number; mem?: number }) {
	// A reading of 0 is real, so distinguish "no sample yet" by undefined, not falsiness.
	if (cpu === undefined || mem === undefined) {
		return (
			<>
				<Cell width={FIXED_COLUMN_WIDTHS.cpu}>
					<Text color={colors.dim}>{'—'}</Text>
				</Cell>
				<Cell width={FIXED_COLUMN_WIDTHS.mem}>
					<Text color={colors.dim}>{'—'}</Text>
				</Cell>
			</>
		)
	}

	return (
		<>
			<Cell width={FIXED_COLUMN_WIDTHS.cpu}>
				<Text color={cpuColor(cpu)}>{formatCpu(cpu)}</Text>
			</Cell>
			<Cell width={FIXED_COLUMN_WIDTHS.mem}>
				<Text color={memColor(mem)}>{formatMem(mem)}</Text>
			</Cell>
		</>
	)
}

/**
 * One table row. Memoized on primitive props: the dashboard re-renders when any row, the
 * selection or the terminal size changes, and this lets every row whose displayed fields
 * are the same skip its render.
 */
export const Process = memo(function Process({
	name,
	kind,
	status,
	url,
	conflict,
	cpu,
	mem,
	selected,
	nameWidth,
	showMetrics,
	urlWidth,
}: {
	name: string
	kind: WorkspaceKind
	status: Status
	url?: string
	/** Port conflict text, shown in the URL column in place of a URL. */
	conflict?: string
	cpu?: number
	mem?: number
	selected: boolean
	nameWidth: number
	showMetrics: boolean
	urlWidth: number
}) {
	const { color, label, glyph } = statusDisplay[status]

	return (
		<Box paddingX={1}>
			<Text color={selected ? colors.highlight : colors.dim}>{selected ? '▸' : ' '}</Text>
			<Text> </Text>
			<Cell width={nameWidth}>
				<Text color={selected ? colors.highlight : undefined} bold={selected} wrap="truncate">
					{name}
				</Text>
			</Cell>
			<Cell width={FIXED_COLUMN_WIDTHS.kind}>
				<Text>{kindLabel[kind]}</Text>
			</Cell>
			<Cell width={FIXED_COLUMN_WIDTHS.status}>
				<Text color={color}>
					<StatusGlyph status={status} glyph={glyph} /> {label}
				</Text>
			</Cell>
			{showMetrics && <MetricsCells cpu={cpu} mem={mem} />}
			{conflict && urlWidth > 0 && (
				<Cell width={urlWidth}>
					<Text color={colors.warning} wrap="truncate">
						{conflict}
					</Text>
				</Cell>
			)}
			{url && urlWidth > 0 && (
				<Cell width={urlWidth}>
					{/* Pre-truncate before wrapping in OSC 8: Ink's truncator isn't link-aware
					    and would drop the escapes. The link still targets the full URL. */}
					<Text color={colors.url} wrap="truncate">
						{hyperlink(url, truncateEnd(url, urlWidth))}
					</Text>
				</Cell>
			)}
		</Box>
	)
})
