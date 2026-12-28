/** Writes the site: the page, its style and script, and a copy of every picture it shows. */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import type { ApprovedDrawing } from './approved.js'
import type { CatalogueEntry, Look } from './model.js'
import { type PageInfo, pageHtml } from './site-html.js'
import { type SitePicture, siteWidgets } from './site-model.js'

const THEME_FILE = 'packages/ui-library/src/tailwind/dominevo-theme.css'
const ASSETS = path.join(import.meta.dirname, 'page')
/** Says that a directory is a catalogue, and may be emptied by the next run. */
const MARKER = 'catalogue.json'
/** Every picture is taken at two pixels for one. */
const SCALE = 2
const PNG_SIGNATURE = '89504e470d0a1a0a'
const PNG_HEADER_BYTES = 24

export interface SiteOptions extends PageInfo {
  readonly root: string
  readonly out: string
  readonly entries: readonly CatalogueEntry[]
  readonly approved: readonly ApprovedDrawing[]
  /** `dashboard`: those of the dashboard entries; `native`: those of all the others. */
  readonly pictures: { readonly dashboard: string; readonly native: string }
}

export interface SiteResult {
  readonly page: string
  readonly entries: number
  readonly pictures: number
  /** Of the entries, and not in the directories given. The page says so in their place. */
  readonly missing: readonly string[]
}

/** The theme without Tailwind: its tokens as plain custom properties, dark and light. */
export function tokensCss(theme: string): string {
  return ['@theme', '.dark', '.light']
    .map((selector) => {
      const block = new RegExp(`^${selector.replace('.', '\\.')} \\{[\\s\\S]*?^\\}`, 'm').exec(
        theme,
      )
      if (!block) throw new Error(`${THEME_FILE} has no "${selector}" block`)
      return block[0].replace('@theme', ':root')
    })
    .join('\n')
}

function sizeOfPng(file: string): { readonly width: number; readonly height: number } {
  const bytes = readFileSync(file).subarray(0, PNG_HEADER_BYTES)
  if (bytes.length < PNG_HEADER_BYTES || bytes.subarray(0, 8).toString('hex') !== PNG_SIGNATURE) {
    throw new Error(`${file} is not a PNG`)
  }
  return {
    width: Math.round(bytes.readUInt32BE(16) / SCALE),
    height: Math.round(bytes.readUInt32BE(20) / SCALE),
  }
}

/** An empty directory, or an earlier catalogue without its pictures. Anything else is not ours to empty. */
export function prepareOut(out: string): void {
  mkdirSync(out, { recursive: true })
  if (readdirSync(out).length > 0 && !existsSync(path.join(out, MARKER))) {
    throw new Error(`${out} is not empty and is not a design catalogue: give another directory`)
  }
  rmSync(path.join(out, 'pictures'), { recursive: true, force: true })
}

export function writeSite(options: SiteOptions): SiteResult {
  const { root, out, entries, approved, pictures, made, commit } = options
  prepareOut(out)
  const missing: string[] = []
  let copied = 0

  const place = (from: string, href: string, look: Look): SitePicture => {
    if (!existsSync(from)) {
      missing.push(href)
      return { look, href: null, width: 0, height: 0 }
    }
    const to = path.join(out, href)
    mkdirSync(path.dirname(to), { recursive: true })
    copyFileSync(from, to)
    copied += 1
    return { look, href, ...sizeOfPng(from) }
  }

  const widgets = siteWidgets({
    entries,
    approved,
    pictureOf: ({ system }, name, look) => {
      const source = system === 'dashboard' ? 'dashboard' : 'native'
      return place(
        path.join(pictures[source], `${name}.png`),
        `pictures/${source}/${name}.png`,
        look,
      )
    },
    approvedPictureOf: ({ dir, issue }, file, look) =>
      place(path.join(dir, file), `pictures/approved/${issue}/${file}`, look),
  })

  const page = path.join(out, 'index.html')
  writeFileSync(page, pageHtml(widgets, { made, commit }))
  const theme = readFileSync(path.join(root, THEME_FILE), 'utf8')
  const style = readFileSync(path.join(ASSETS, 'catalogue.css'), 'utf8')
  writeFileSync(path.join(out, 'catalogue.css'), `${tokensCss(theme)}\n${style}`)
  copyFileSync(path.join(ASSETS, 'catalogue.js'), path.join(out, 'catalogue.js'))
  const count = entries.length + approved.length
  writeFileSync(
    path.join(out, MARKER),
    `${JSON.stringify({ made, commit, entries: count, pictures: copied, missing }, null, 2)}\n`,
  )
  return { page, entries: count, pictures: copied, missing }
}
