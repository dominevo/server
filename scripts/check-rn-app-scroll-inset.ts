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
 * In any `packages/<addon>/src/rn-app/**` `.ts` / `.tsx` source (specs and ambient typings excluded):
 *   - a `<ScrollView` is refused: a screen scroller is `<KitScreenScroll`;
 *   - a `<FlatList` / `<SectionList` whose props do not CALL `kitScrollBottomPadding` is refused (a mention in
 *     a comment does not count): a list pads with `kitScrollBottomPadding(base, useKitBottomInset())`;
 *   - an import of ScrollView / FlatList / SectionList from react-native or react-native-gesture-handler that
 *     renames it (`as X`), `Animated.ScrollView|FlatList|SectionList`, `createAnimatedComponent(...)` of one,
 *     and `BottomSheetScrollView|FlatList|SectionList` are refused the same way.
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
const ANIMATED_OPEN = /<Animated\.(ScrollView|FlatList|SectionList)\b/
const ANIMATED_FACTORY = /createAnimatedComponent\s*\(\s*(ScrollView|FlatList|SectionList)\b/
const BOTTOM_SHEET_SCROLLER = /\bBottomSheet(ScrollView|FlatList|SectionList)\b/
const SCROLLER_IMPORT =
  /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"](?:react-native|react-native-gesture-handler)['"]/g
const RENAMED = /\b(?:ScrollView|FlatList|SectionList)\s+as\s+\w+/

/** The source with comments and string contents blanked, line for line, so a match is real code. */
export function stripCommentsAndStrings(source: string, keepStrings = false): string {
  let out = ''
  let state: 'code' | 'line' | 'block' | "'" | '"' | '`' = 'code'
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] ?? ''
    const next = source[i + 1] ?? ''
    if (ch === '\n') {
      out += '\n'
      if (state === 'line') state = 'code'
      continue
    }
    if (state === 'code') {
      if (ch === '/' && next === '/') {
        state = 'line'
        out += '  '
        i += 1
      } else if (ch === '/' && next === '*') {
        state = 'block'
        out += '  '
        i += 1
      } else if (ch === "'" || ch === '"' || ch === '`') {
        state = ch
        out += ch
      } else out += ch
    } else if (state === 'block') {
      if (ch === '*' && next === '/') {
        state = 'code'
        out += '  '
        i += 1
      } else out += ' '
    } else if (state === 'line') out += ' '
    else {
      // inside a string: keep the quotes, blank the content
      if (ch === '\\') {
        out += '  '
        i += 1
      } else if (ch === state) {
        state = 'code'
        out += ch
      } else out += keepStrings ? ch : ' '
    }
  }
  return out
}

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

function allowed(original: readonly string[], index: number): boolean {
  return (original[index] ?? '').includes(MARK) || (original[index - 1] ?? '').includes(MARK)
}

/** Findings for one source text; exported for the spec. */
export function scanSource(file: string, source: string): ScrollInsetFinding[] {
  const original = source.split('\n')
  const code = stripCommentsAndStrings(source)
  const importCode = stripCommentsAndStrings(source, true)
  const lines = code.split('\n')
  const findings: ScrollInsetFinding[] = []
  const add = (index: number, detail: string): void => {
    if (!allowed(original, index)) findings.push({ file, line: index + 1, detail })
  }
  lines.forEach((line, index) => {
    if (SCROLL_OPEN.test(line)) {
      add(index, 'a raw <ScrollView>: a screen scroller is <KitScreenScroll> (host API 13)')
    }
    if (ANIMATED_OPEN.test(line) || ANIMATED_FACTORY.test(line)) {
      add(index, 'an animated ScrollView / FlatList / SectionList: use <KitScreenScroll>, or pad the list')
    }
    if (BOTTOM_SHEET_SCROLLER.test(line)) {
      add(index, 'a bottom-sheet scroller: it is not a screen scroller, name why with the escape')
    }
    const list = LIST_OPEN.exec(line)
    if (list !== null && !/\bkitScrollBottomPadding\s*\(/.test(openingTag(lines, index))) {
      add(index, `a <${list[1]}> without a kitScrollBottomPadding(base, useKitBottomInset()) call in its props`)
    }
  })
  for (const match of importCode.matchAll(SCROLLER_IMPORT)) {
    if (!RENAMED.test(match[1] ?? '')) continue
    const index = importCode.slice(0, match.index).split('\n').length - 1
    const last = index + (match[0].split('\n').length - 1)
    let escaped = false
    for (let i = index; i <= last; i += 1) if (allowed(original, i)) escaped = true
    if (!escaped) {
      findings.push({
        file,
        line: index + 1,
        detail: 'an import that renames ScrollView / FlatList / SectionList hides it from this guard',
      })
    }
  }
  return findings
}

function rnAppSources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '__tests__') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) rnAppSources(full, out)
    else if (/\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) out.push(full)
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
