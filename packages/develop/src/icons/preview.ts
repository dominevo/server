import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { ValidationFinding } from '../types.js'
import { isIconLabel } from './allow-list.js'
import { checkParsedIcon } from './check.js'
import { FAMILY_ICONS, readFamilyIcon } from './family.js'
import { ICON_BACKGROUNDS, ICON_SIZES } from './kit.js'
import { parseIcon } from './parse.js'
import { printIconAt } from './print.js'
import { loadIconRenderer, type IconRenderer, type RendererLoad } from './render.js'
import { htmlSheet, pngSheet, type SheetIcon } from './sheet.js'
import { ICON_THEMES, type IconCheckResult, type IconLook, type ParsedIcon } from './types.js'

export const MAX_PROPOSALS = 6
/** The family measures 0.25 to 0.55 of the canvas at 40 px. */
export const MIN_VISIBLE_SHARE = 0.2

export interface IconProposal {
  readonly label: string
  readonly svg: string
}

export interface PreviewIconsOptions {
  readonly proposals: readonly IconProposal[]
  readonly look?: IconLook
  /** Show the existing app icons after the proposals. Default true. */
  readonly withFamily?: boolean
  /** Where the sheet is written. Default: a new directory under the system's temporary one. */
  readonly outDir?: string
  readonly loadRenderer?: () => Promise<RendererLoad>
}

export interface PreviewedProposal extends IconCheckResult {
  readonly label: string
  /** False when the SVG was refused, so it is not on the sheet. */
  readonly shown: boolean
}

export type PreviewRenderer =
  | { readonly status: 'available'; readonly package: string }
  | Exclude<RendererLoad, { readonly status: 'available' }>

export interface PreviewIconsResult {
  /** True when every proposal passed its check. */
  readonly ok: boolean
  readonly proposals: readonly PreviewedProposal[]
  readonly renderer: PreviewRenderer
  /** Null when no proposal could be shown. */
  readonly htmlFile: string | null
  /** Null without a renderer: open `htmlFile` instead. */
  readonly pngFile: string | null
}

interface Read {
  readonly label: string
  readonly result: IconCheckResult
  readonly icon: ParsedIcon | null
}

function readProposal(proposal: IconProposal, look: IconLook): Read {
  const parsed = parseIcon(proposal.svg)
  if (!parsed.ok) {
    return {
      label: proposal.label,
      icon: null,
      result: { ok: false, look, findings: parsed.findings },
    }
  }
  return { label: proposal.label, icon: parsed.icon, result: checkParsedIcon(parsed.icon, look) }
}

function familyOnSheet(): readonly SheetIcon[] {
  return FAMILY_ICONS.flatMap(({ id, label }) => {
    const parsed = parseIcon(readFamilyIcon(id))
    return parsed.ok ? [{ label, proposal: false, icon: parsed.icon }] : []
  })
}

/** What only pixels can tell: how much of the icon is left at 40 px on each background. */
async function measure(
  icon: ParsedIcon,
  renderer: IconRenderer,
): Promise<readonly ValidationFinding[]> {
  const small = ICON_SIZES[1]
  const shares = await Promise.all(
    ICON_THEMES.map(async (theme) => ({
      theme,
      share: await renderer.visibleShare(printIconAt(icon, theme, small), ICON_BACKGROUNDS[theme]),
    })),
  )
  return shares
    .filter(({ share }) => share < MIN_VISIBLE_SHARE)
    .map(({ theme, share }) => ({
      level: 'warn',
      code: `faint-on-${theme}`,
      message: `at ${small} px only ${Math.round(share * 100)}% of the canvas stands out on ${theme} (the family: 25% to 55%)`,
    }))
}

function assertProposals(proposals: readonly IconProposal[]): void {
  if (proposals.length === 0 || proposals.length > MAX_PROPOSALS) {
    throw new Error(`give 1 to ${MAX_PROPOSALS} proposals`)
  }
  for (const { label } of proposals) {
    if (!isIconLabel(label)) {
      throw new Error("a label must be a short plain name (letters, digits, spaces, .,'()-)")
    }
  }
}

/**
 * Checks the proposals and draws them next to the existing app icons, light and
 * dark, at both sizes. Always writes the HTML sheet; the PNG needs the renderer.
 */
export async function previewIcons(options: PreviewIconsOptions): Promise<PreviewIconsResult> {
  assertProposals(options.proposals)
  const look = options.look ?? 'family'
  const load = await (options.loadRenderer ?? loadIconRenderer)()
  const renderer = load.status === 'available' ? load.renderer : null
  const read = options.proposals.map((proposal) => readProposal(proposal, look))

  const proposals = await Promise.all(
    read.map(async ({ label, icon, result }): Promise<PreviewedProposal> => {
      const measured = icon && renderer ? await measure(icon, renderer) : []
      const findings = [...result.findings, ...measured]
      return { ...result, findings, label, shown: icon !== null }
    }),
  )
  const status: PreviewRenderer =
    load.status === 'available' ? { status: load.status, package: load.package } : load
  const ok = proposals.every((proposal) => proposal.ok)
  const shown = read.flatMap(({ label, icon }) => (icon ? [{ label, icon, proposal: true }] : []))
  if (shown.length === 0) {
    return { ok, proposals, renderer: status, htmlFile: null, pngFile: null }
  }

  const sheet = [...shown, ...(options.withFamily === false ? [] : familyOnSheet())]
  const outDir = options.outDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-icons-'))
  fs.mkdirSync(outDir, { recursive: true })
  const htmlFile = path.join(outDir, 'icon-preview.html')
  fs.writeFileSync(htmlFile, htmlSheet(sheet), 'utf8')
  if (!renderer) return { ok, proposals, renderer: status, htmlFile, pngFile: null }

  const { base, layers } = pngSheet(sheet)
  const pngFile = path.join(outDir, 'icon-preview.png')
  fs.writeFileSync(pngFile, await renderer.compose(base, layers))
  return { ok, proposals, renderer: status, htmlFile, pngFile }
}
