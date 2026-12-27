/**
 * The preview sheet: every icon at 112 and 40 px, once on the light background
 * and once on the dark one. One layout, printed as HTML or as the base and
 * layers of a PNG.
 */
import { ICON_BACKGROUNDS, ICON_PALETTE, ICON_SIZES } from './kit.js'
import { SVG_NAMESPACE } from './allow-list.js'
import { printIconAt } from './print.js'
import type { IconLayer } from './render.js'
import { ICON_THEMES, type IconTheme, type ParsedIcon } from './types.js'

export interface SheetIcon {
  /** Passed `isIconLabel`: it goes into the sheet as it is. */
  readonly label: string
  readonly proposal: boolean
  readonly icon: ParsedIcon
}

const COLUMNS = 6
const CELL = { width: 148, height: 224 }
const [LARGE, SMALL] = ICON_SIZES
const LARGE_TOP = 16
const SMALL_TOP = LARGE_TOP + LARGE + 12
const LABEL_BASELINE = SMALL_TOP + SMALL + 24
const LABEL_COLOUR: Readonly<Record<IconTheme, string>> = { light: '#44403c', dark: '#c7c2be' }
const FONT = 'font-family="system-ui, sans-serif" font-size="12" text-anchor="middle"'

export interface PngSheet {
  readonly base: string
  readonly layers: readonly IconLayer[]
}

export function pngSheet(icons: readonly SheetIcon[]): PngSheet {
  const rows = Math.ceil(icons.length / COLUMNS)
  const width = Math.min(icons.length, COLUMNS) * CELL.width
  const panelHeight = rows * CELL.height
  const height = panelHeight * ICON_THEMES.length

  const cells = ICON_THEMES.flatMap((theme, panel) =>
    icons.map((entry, index) => ({
      ...entry,
      theme,
      left: (index % COLUMNS) * CELL.width,
      top: panel * panelHeight + Math.floor(index / COLUMNS) * CELL.height,
    })),
  )
  const panels = ICON_THEMES.map(
    (theme, panel) =>
      `<rect y="${panel * panelHeight}" width="${width}" height="${panelHeight}" fill="${ICON_BACKGROUNDS[theme]}"/>`,
  )
  const marks = cells.map(({ label, proposal, theme, left, top }) => {
    const frame = proposal
      ? `<rect x="${left + 4}" y="${top + 4}" width="${CELL.width - 8}" height="${CELL.height - 8}" rx="10" fill="none" stroke="${ICON_PALETTE.orange}" stroke-width="2"/>`
      : ''
    return `${frame}<text x="${left + CELL.width / 2}" y="${top + LABEL_BASELINE}" fill="${LABEL_COLOUR[theme]}" ${FONT}>${label}</text>`
  })
  return {
    base: `<svg xmlns="${SVG_NAMESPACE}" width="${width}" height="${height}">${panels.join('')}${marks.join('')}</svg>`,
    layers: cells.flatMap(({ icon, theme, left, top }) => [
      {
        svg: printIconAt(icon, theme, LARGE),
        left: left + (CELL.width - LARGE) / 2,
        top: top + LARGE_TOP,
      },
      {
        svg: printIconAt(icon, theme, SMALL),
        left: left + (CELL.width - SMALL) / 2,
        top: top + SMALL_TOP,
      },
    ]),
  }
}

/** A single file with no reference outside itself; each icon is its own image, so ids never meet. */
export function htmlSheet(icons: readonly SheetIcon[]): string {
  const image = (icon: ParsedIcon, theme: IconTheme, size: number): string => {
    const data = Buffer.from(printIconAt(icon, theme, size)).toString('base64')
    return `<img width="${size}" height="${size}" alt="" src="data:image/svg+xml;base64,${data}">`
  }
  const panels = ICON_THEMES.map((theme) => {
    const cells = icons.map(
      ({ label, proposal, icon }) =>
        `<figure${proposal ? ' class="proposal"' : ''}>${ICON_SIZES.map((size) => image(icon, theme, size)).join('')}<figcaption>${label}</figcaption></figure>`,
    )
    return `<section style="background:${ICON_BACKGROUNDS[theme]};color:${LABEL_COLOUR[theme]}">${cells.join('')}</section>`
  })
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Icon preview</title>
<style>
body{margin:0;font:12px system-ui,sans-serif}
section{display:flex;flex-wrap:wrap;gap:8px;padding:16px}
figure{margin:0;padding:12px 16px;display:flex;flex-direction:column;align-items:center;gap:12px;border:2px solid transparent;border-radius:10px}
.proposal{border-color:${ICON_PALETTE.orange}}
</style>
</head>
<body>
${panels.join('\n')}
</body>
</html>
`
}
