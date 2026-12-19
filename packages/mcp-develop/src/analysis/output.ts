/** How an analysis tool answers: a redacted structured result that carries its issue-ready markdown in `report`. */
import { toToolOutput } from '@dominevo/develop'

/** Roomier than the default: the report and its log excerpts are the product. */
const ANALYSIS_LIMITS = { maxItems: 400, maxStringChars: 120_000, maxTotalChars: 200_000 }

export interface AnalysisReply {
  [key: string]: unknown
  content: { type: 'text'; text: string }[]
}

export function analysisReply(structured: Record<string, unknown>, report: string): AnalysisReply {
  const out = toToolOutput({ ...structured, report }, ANALYSIS_LIMITS)
  return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] }
}

/** Markdown table; cells are flattened to one line and pipes escaped. */
export function mdTable(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (c: string): string => c.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
  const line = (cells: readonly string[]): string => `| ${cells.map(cell).join(' | ')} |`
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n')
}
