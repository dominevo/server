/**
 * The energy-summary infographic as an SVG string (planning#502). Data in, text out:
 * no DOM, no fonts to load (a generic sans-serif the rasteriser resolves), no I/O.
 *
 * It is an IMAGE sent to a phone, not a screen of the app, so the UI token rules do
 * not apply: the palette is fixed, and every colour reads on the white card. Every
 * figure arrives PRE-FORMATTED (the same strings the notification text carries), so
 * the picture and the text cannot disagree and a null reads "n/d" because the
 * caller already wrote it. Only geometry is computed here.
 */

export const CHART_WIDTH = 900
export const CHART_HEIGHT = 600

export type ChartTone = 'solar' | 'house' | 'grid' | 'export' | 'battery' | 'heat'

/** One horizontal bar: its length is `value` against the largest value drawn. */
export interface ChartBarRow {
  readonly label: string
  readonly valueText: string
  /** null = unreadable: no bar, only the text. */
  readonly value: number | null
  readonly tone: ChartTone
}

/** A part of the stacked "house supplied by" bar. */
export interface ChartSegment {
  readonly label: string
  readonly valueText: string
  /** null = unreadable: no slice, only the legend text. */
  readonly pct: number | null
  readonly tone: ChartTone
}

export interface ChartBattery {
  /** null = unreadable. */
  readonly socPct: number | null
  /** "72 % (7,2 of 10 kWh)" or "n/d". */
  readonly text: string
}

export interface ChartPeakRow {
  readonly label: string
  /** "4,2 kW at 13:05", or "n/d". */
  readonly valueText: string
}

export interface ChartShareRow {
  readonly label: string
  readonly valueText: string
}

export interface EnergyChartInput {
  readonly title: string
  readonly windowLabel: string
  readonly headings: {
    readonly energy: string
    readonly sources: string
    readonly battery: string
    readonly peaks: string
    readonly shares: string
  }
  readonly energy: readonly ChartBarRow[]
  readonly sources: readonly ChartSegment[]
  readonly battery: ChartBattery | null
  readonly peaks: readonly ChartPeakRow[]
  readonly shares: readonly ChartShareRow[]
}

const INK = '#1f2933'
const MUTED = '#52606d'
const RULE = '#d9dee3'
const TRACK = '#eceff2'
export const CHART_TONES: Readonly<Record<ChartTone, string>> = {
  solar: '#d98200',
  house: '#2b6cb0',
  grid: '#6b46c1',
  export: '#2f855a',
  battery: '#c05621',
  heat: '#c53030',
}
const FONT = 'font-family="Helvetica, Arial, sans-serif"'

const LEFT_X = 40
const LEFT_W = 500
const RIGHT_X = 565
const RIGHT_W = 295
const LABEL_W = 170
const ROW_H = 34
const BAR_H = 16

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function svgText(
  x: number,
  y: number,
  value: string,
  opts: { size: number; fill?: string; weight?: string; anchor?: 'start' | 'end' },
): string {
  return `<text x="${x}" y="${y}" ${FONT} font-size="${opts.size}" fill="${opts.fill ?? INK}" font-weight="${opts.weight ?? '400'}" text-anchor="${opts.anchor ?? 'start'}">${escapeXml(value)}</text>`
}

function heading(x: number, y: number, width: number, value: string): string {
  return [
    svgText(x, y, value, { size: 16, weight: '700', fill: MUTED }),
    `<line x1="${x}" y1="${y + 8}" x2="${x + width}" y2="${y + 8}" stroke="${RULE}" stroke-width="1"/>`,
  ].join('')
}

function energyBars(rows: readonly ChartBarRow[], top: number): string {
  const values = rows.flatMap((r) => (r.value === null ? [] : [r.value]))
  const scale = Math.max(...values, 0)
  const trackX = LEFT_X + LABEL_W
  const trackW = LEFT_W - LABEL_W - 110
  return rows
    .map((row, i) => {
      const y = top + i * ROW_H
      const len =
        row.value === null || scale <= 0
          ? 0
          : Math.max(row.value > 0 ? 2 : 0, (row.value / scale) * trackW)
      return [
        svgText(LEFT_X, y + 13, row.label, { size: 15 }),
        `<rect x="${trackX}" y="${y}" width="${trackW}" height="${BAR_H}" rx="4" fill="${TRACK}"/>`,
        len > 0
          ? `<rect x="${trackX}" y="${y}" width="${len.toFixed(1)}" height="${BAR_H}" rx="4" fill="${CHART_TONES[row.tone]}"/>`
          : '',
        svgText(LEFT_X + LEFT_W, y + 13, row.valueText, { size: 15, weight: '700', anchor: 'end' }),
      ].join('')
    })
    .join('')
}

function stackedSources(segments: readonly ChartSegment[], top: number): string {
  const trackW = LEFT_W
  const drawn = segments.flatMap((s) => (s.pct === null ? [] : [{ ...s, pct: s.pct }]))
  const total = drawn.reduce((sum, s) => sum + s.pct, 0)
  let x = LEFT_X
  const slices = drawn
    .filter((s) => s.pct > 0 && total > 0)
    .map((s) => {
      const w = (s.pct / total) * trackW
      const rect = `<rect x="${x.toFixed(1)}" y="${top}" width="${w.toFixed(1)}" height="26" fill="${CHART_TONES[s.tone]}"/>`
      x += w
      return rect
    })
    .join('')
  const legendW = trackW / Math.max(segments.length, 1)
  const legend = segments
    .map((s, i) => {
      const lx = LEFT_X + i * legendW
      return [
        `<rect x="${lx}" y="${top + 40}" width="12" height="12" rx="2" fill="${CHART_TONES[s.tone]}"/>`,
        svgText(lx + 18, top + 51, `${s.label} ${s.valueText}`, { size: 14 }),
      ].join('')
    })
    .join('')
  return `<rect x="${LEFT_X}" y="${top}" width="${trackW}" height="26" rx="4" fill="${TRACK}"/>${slices}${legend}`
}

function batteryBlock(battery: ChartBattery, top: number): string {
  const fill = battery.socPct === null ? 0 : Math.min(100, Math.max(0, battery.socPct))
  return [
    `<rect x="${RIGHT_X}" y="${top}" width="${RIGHT_W}" height="22" rx="5" fill="${TRACK}"/>`,
    fill > 0
      ? `<rect x="${RIGHT_X}" y="${top}" width="${((fill / 100) * RIGHT_W).toFixed(1)}" height="22" rx="5" fill="${CHART_TONES.battery}"/>`
      : '',
    svgText(RIGHT_X, top + 44, battery.text, { size: 15, weight: '700' }),
  ].join('')
}

interface ListRow {
  readonly label: string
  readonly valueText: string
}

const LIST_STEP = 26
const LIST_SECOND_LINE = 20
/** A character of the list at 14 px, on average: the renderer measures no text. */
const LIST_CHAR_W = 7

/** Label and value do not fit beside each other: the value goes on a line of its own. */
const isTwoLines = ({ label, valueText }: ListRow): boolean =>
  (label.length + valueText.length + 2) * LIST_CHAR_W > RIGHT_W

const listHeight = (rows: readonly ListRow[]): number =>
  rows.reduce((sum, row) => sum + LIST_STEP + (isTwoLines(row) ? LIST_SECOND_LINE : 0), 0)

function listRows(rows: readonly ListRow[], top: number): string {
  return rows
    .map((row, i) => {
      const y = top + listHeight(rows.slice(0, i))
      return [
        svgText(RIGHT_X, y, row.label, { size: 14, fill: MUTED }),
        svgText(RIGHT_X + RIGHT_W, y + (isTwoLines(row) ? LIST_SECOND_LINE : 0), row.valueText, {
          size: 14,
          weight: '700',
          anchor: 'end',
        }),
      ].join('')
    })
    .join('')
}

/** The whole card. Stable for equal input: no clock, no randomness. */
export function renderEnergyChartSvg(input: EnergyChartInput): string {
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CHART_WIDTH}" height="${CHART_HEIGHT}" viewBox="0 0 ${CHART_WIDTH} ${CHART_HEIGHT}">`,
    `<rect width="${CHART_WIDTH}" height="${CHART_HEIGHT}" fill="#ffffff"/>`,
    svgText(LEFT_X, 50, input.title, { size: 30, weight: '700' }),
    svgText(LEFT_X, 80, input.windowLabel, { size: 17, fill: MUTED }),
    heading(LEFT_X, 125, LEFT_W, input.headings.energy),
    energyBars(input.energy, 150),
  ]
  const energyBottom = 150 + input.energy.length * ROW_H
  if (input.sources.length > 0) {
    const top = energyBottom + 30
    parts.push(heading(LEFT_X, top, LEFT_W, input.headings.sources))
    parts.push(stackedSources(input.sources, top + 22))
  }
  let y = 125
  if (input.battery !== null) {
    parts.push(heading(RIGHT_X, y, RIGHT_W, input.headings.battery))
    parts.push(batteryBlock(input.battery, y + 22))
    y += 100
  }
  if (input.peaks.length > 0) {
    parts.push(heading(RIGHT_X, y, RIGHT_W, input.headings.peaks))
    parts.push(listRows(input.peaks, y + 32))
    y += 52 + listHeight(input.peaks)
  }
  if (input.shares.length > 0) {
    parts.push(heading(RIGHT_X, y, RIGHT_W, input.headings.shares))
    parts.push(listRows(input.shares, y + 32))
  }
  parts.push('</svg>')
  return parts.join('')
}
