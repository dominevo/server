#!/usr/bin/env tsx
/**
 * An rn-app keeps its scrolling content clear of the viewer's bottom nav (planning#1268).
 *
 * ## The failure this catches
 *
 * Under `AppSections` the viewer draws a floating bottom bar over the app body. A raw `ScrollView` ends
 * behind it and the last rows cannot be reached; every app used to remember a spacer by hand, and the
 * screens that forgot it were found by an operator on a phone. Host API 13 gives the kit's
 * `KitScreenScroll`, which adds the bar's inset to the content's bottom padding on its own.
 *
 * ## The rule
 *
 * In any `packages/<addon>/src/rn-app/**` source (specs and ambient typings excluded):
 *   - a `<ScrollView` is refused: a screen scroller is `<KitScreenScroll`;
 *   - a `<FlatList` / `<SectionList` whose element does not mention `kitScrollBottomPadding` is refused:
 *     a list pads with `kitScrollBottomPadding(base, useKitBottomInset())`.
 *
 * A scroller that is genuinely not a screen scroller (a horizontal strip, a bounded list inside a sheet)
 * carries `// scroll-inset-ok: <reason>` on its line or the line above (a JSX comment
 * `{/* scroll-inset-ok: <reason> *\/}` works too).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const MARK = 'scroll-inset-ok:'

export interface ScrollInsetFinding {
  readonly file: string
  readonly line: number
  readonly detail: string
}

const LIST_OPEN = /<(FlatList|SectionList)\b/
const SCROLL_OPEN = /<ScrollView\b/

/** The text of the JSX element opened at `lines[start]`, up to the line that ends its opening tag. */
function openingTag(lines: readonly string[], start: number): string {
  let depth = 0
  let text = ''
  for (let i = start; i < lines.length && i < start + 60; i += 1) {
    const line = lines[i] ?? ''
    text += `${line}\n`
    for (const ch of line) {
      if (ch === '{') depth += 1
      else if (ch === '}') depth -= 1
    }
    const trimmed = line.trimEnd()
    if (depth <= 0 && (trimmed.endsWith('>') || trimmed.endsWith('/>')) && !trimmed.endsWith('=>')) break
  }
  return text
}

function allowed(lines: readonly string[], index: number): boolean {
  return (lines[index] ?? '').includes(MARK) || (lines[index - 1] ?? '').includes(MARK)
}

/** Findings for one source text; exported for the spec. */
export function scanSource(file: string, source: string): ScrollInsetFinding[] {
  const lines = source.split('\n')
  const findings: ScrollInsetFinding[] = []
  lines.forEach((line, index) => {
    if (SCROLL_OPEN.test(line) && !allowed(lines, index)) {
      findings.push({
        file,
        line: index + 1,
        detail: 'a raw <ScrollView>: a screen scroller is <KitScreenScroll> (host API 13)',
      })
    }
    const list = LIST_OPEN.exec(line)
    if (list !== null && !allowed(lines, index) && !openingTag(lines, index).includes('kitScrollBottomPadding')) {
      findings.push({
        file,
        line: index + 1,
        detail: `a <${list[1]}> without kitScrollBottomPadding(base, useKitBottomInset()) in its content padding`,
      })
    }
  })
  return findings
}

function rnAppSources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '__tests__') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) rnAppSources(full, out)
    else if (/\.tsx$/.test(name)) out.push(full)
  }
  return out
}

function main(): void {
  const packagesDir = path.join(ROOT, 'packages')
  const findings: ScrollInsetFinding[] = []
  let scanned = 0
  for (const pkg of readdirSync(packagesDir)) {
    const rnApp = path.join(packagesDir, pkg, 'src', 'rn-app')
    try {
      if (!statSync(rnApp).isDirectory()) continue
    } catch {
      continue
    }
    for (const file of rnAppSources(rnApp)) {
      scanned += 1
      findings.push(...scanSource(path.relative(ROOT, file), readFileSync(file, 'utf8')))
    }
  }
  if (findings.length > 0) {
    console.error('')
    console.error('✘ an rn-app scroller can end behind the viewer bottom nav:')
    for (const f of findings) console.error(`    ${f.file}:${f.line}  ${f.detail}`)
    console.error('')
    console.error('  Use KitScreenScroll for a screen (declare hostApi 13), or pad a list with')
    console.error('  kitScrollBottomPadding(base, useKitBottomInset()). A scroller that is not a screen')
    console.error(`  scroller (a horizontal strip, a list bounded by a sheet) carries "// ${MARK} <reason>".`)
    console.error('')
    process.exit(1)
  }
  console.log(`✔ rn-app scroll inset: ${scanned} rn-app source(s), every scroller clears the bottom nav`)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
