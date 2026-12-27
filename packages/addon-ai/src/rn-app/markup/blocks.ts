/**
 * blocks — an answer cut into blocks, line by line.
 *
 * While the answer is being written (`open`), every block but the last one is final: whatever comes next, it is read
 * again exactly as it is. For that a last line that may still become anything (`#`, `-`, `1.`, a half row of a table)
 * is left out until it says what it is.
 */

export type Side = 'left' | 'center' | 'right'

export interface CodeBlock {
  readonly kind: 'code'
  /** As written after the fence; empty when nothing was. */
  readonly language: string
  readonly code: string
  /** Still being written. */
  readonly open: boolean
}

export interface TableBlock {
  readonly kind: 'table'
  readonly head: readonly string[]
  /** Only where the answer says it. */
  readonly align: readonly (Side | null)[]
  /** Each as long as `head`. */
  readonly rows: readonly (readonly string[])[]
  readonly open: boolean
}

export type Block =
  | { readonly kind: 'paragraph'; readonly text: string; readonly open: boolean }
  | {
      readonly kind: 'heading'
      readonly level: number
      readonly text: string
      readonly open: boolean
    }
  | CodeBlock
  | TableBlock
  | { readonly kind: 'quote'; readonly blocks: readonly Block[] }
  | {
      readonly kind: 'list'
      /** The first number; `null` for a list without numbers. */
      readonly start: number | null
      readonly items: readonly (readonly Block[])[]
    }
  | { readonly kind: 'rule' }

/** Lists and quotes inside one another, at most; what is deeper is a paragraph. */
const MAX_DEPTH = 6
/** A line of more cells than this is no table for people. */
const MAX_COLUMNS = 24

const HEADING = /^ {0,3}(#{1,6})\s+(\S.*)$/
const FENCE = /^ *(`{3,}|~{3,})/
const QUOTE = /^ {0,3}> ?/
const MARKER = /^( *)([-*+]|\d{1,9}[.)])( +|$)/
const DASHES = /^:?-+:?$/

/** The lines of one block, and what is known about their end. */
interface Lines {
  readonly lines: readonly string[]
  /** More may come after the last line. */
  readonly open: boolean
  /** The last line itself is not complete. */
  readonly partial: boolean
}

interface Found {
  readonly block: Block
  /** The first line after it. */
  readonly next: number
}

const isBlank = (line: string): boolean => line.trim() === ''
const indentOf = (line: string): number => line.length - line.trimStart().length
const isRule = (line: string): boolean => /^([-*_])\1{2,}$/.test(line.replace(/ /g, ''))

interface Fence {
  readonly signs: string
  /** The first word after them. */
  readonly language: string
}

function fenceOf(line: string): Fence | null {
  const found = FENCE.exec(line)
  if (found === null) return null
  const rest = line.slice(found[0].length)
  // Words between signs, inside one line.
  if (rest.includes('`')) return null
  return { signs: found[1] ?? '', language: rest.trim().split(/\s/, 1)[0] ?? '' }
}

/** The line under the names of a table. */
function isDashes(line: string): boolean {
  const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
  return cells.every((cell) => DASHES.test(cell.trim()))
}

/** So far it may be the beginning of several things. */
function isUndecided(line: string): boolean {
  const text = line.trim()
  return (
    text === '' ||
    /^(?:#{1,6}|\+|\d{1,9}[.)]?|`{1,2}|~{1,2}|[|: -]+)$/.test(text) ||
    /^([-*_])\1*$/.test(text.replace(/ /g, '')) ||
    fenceOf(line) !== null
  )
}

/** Still being written, and not yet anything. Never asked about a line of code or a row. */
function isHeld({ lines, open, partial }: Lines, at: number): boolean {
  const last = lines.length - 1
  const line = lines[at] ?? ''
  if (partial && at === last && isUndecided(line)) return true
  // The names of a table, perhaps: the line after them says.
  const named = open && line.trimStart().startsWith('|')
  return named && (at === last || (partial && at + 1 === last && isUndecided(lines[last] ?? '')))
}

/** Tabs count as four columns where a line begins. */
function untabbed(line: string): string {
  const begin = /^[ \t]*/.exec(line)?.[0] ?? ''
  return begin.includes('\t') ? begin.replace(/\t/g, '    ') + line.slice(begin.length) : line
}

/** A sentence goes on over the next line unless that line clearly begins something else. */
function interrupts(line: string): boolean {
  const marker = MARKER.exec(line)
  const listed =
    marker !== null &&
    line.length > marker[0].length &&
    (!/\d/.test(marker[2] ?? '') || Number.parseInt(marker[2] ?? '', 10) === 1)
  return listed || HEADING.test(line) || fenceOf(line) !== null || QUOTE.test(line) || isRule(line)
}

/** A block of one line. */
function readLine(line: string, at: number): Found | null {
  const next = at + 1
  if (isRule(line)) return { block: { kind: 'rule' }, next }
  const found = HEADING.exec(line)
  if (found === null) return null
  const text = (found[2] ?? '').trimEnd()
  let end = text.length
  while (text[end - 1] === '#') end -= 1
  const closed = end < text.length && (end === 0 || text[end - 1] === ' ')
  const words = closed ? text.slice(0, end).trimEnd() : text
  const level = found[1]?.length ?? 1
  return { block: { kind: 'heading', level, text: words, open: false }, next }
}

function readCode({ lines, open, partial }: Lines, at: number): Found | null {
  const found = fenceOf(lines[at] ?? '')
  if (found === null) return null
  const fence = found.signs
  const indent = indentOf(lines[at] ?? '')
  const signs = fence.charAt(0)
  const code: string[] = []
  let next = at + 1
  let ended = false
  for (; next < lines.length && !ended; next += 1) {
    const line = lines[next] ?? ''
    const text = line.trim()
    const onlySigns = text !== '' && text === signs.repeat(text.length)
    if (onlySigns && text.length >= fence.length) ended = true
    // Half of the end, perhaps.
    else if (!(onlySigns && partial && next === lines.length - 1))
      code.push(line.slice(Math.min(indent, indentOf(line))))
  }
  return {
    block: { kind: 'code', language: found.language, code: code.join('\n'), open: open && !ended },
    next,
  }
}

function cellsOf(line: string): readonly string[] {
  const text = line.trim()
  const cells: string[] = []
  let cell = ''
  for (let at = text.startsWith('|') ? 1 : 0; at < text.length; at += 1) {
    const char = text.charAt(at)
    if (char === '\\' && text[at + 1] === '|') {
      cell += '|'
      at += 1
    } else if (char === '|') {
      cells.push(cell.trim())
      cell = ''
    } else cell += char
  }
  return cell.trim() === '' ? cells : [...cells, cell.trim()]
}

function sideOf(dashes: string): Side | null {
  if (dashes.endsWith(':')) return dashes.startsWith(':') ? 'center' : 'right'
  return dashes.startsWith(':') ? 'left' : null
}

function readTable({ lines, open, partial }: Lines, at: number): Found | null {
  const first = lines[at] ?? ''
  const dashes = lines[at + 1] ?? ''
  const last = lines.length - 1
  if (!first.includes('|') || !dashes.includes('-') || (partial && at + 1 === last)) return null
  if (!isDashes(dashes)) return null
  const head = cellsOf(first)
  const sides = cellsOf(dashes)
  if (head.length !== sides.length || head.length === 0 || head.length > MAX_COLUMNS) return null
  const latest = head.length - 1
  // What stands beyond the last name is not lost.
  const under = (cells: readonly string[]): readonly string[] =>
    head.map((_, column) =>
      column === latest ? cells.slice(column).join(' | ') : (cells[column] ?? ''),
    )
  const edged = first.trimStart().startsWith('|')
  const isRow = (line: string): boolean =>
    edged ? line.trimStart().startsWith('|') : line.includes('|')
  const rows: (readonly string[])[] = []
  let next = at + 2
  for (; next < lines.length; next += 1) {
    const line = lines[next] ?? ''
    const half = partial && next === last && !isBlank(line)
    // Without a sign at its edge, only the whole line tells a row from a sentence.
    if (half && (isRow(line) || !edged)) {
      next += 1
      break
    }
    if (!isRow(line)) break
    const cells = cellsOf(line)
    if (cells.some((cell) => cell !== '')) rows.push(under(cells))
  }
  return {
    block: {
      kind: 'table',
      head,
      align: sides.map(sideOf),
      rows,
      open: open && next >= lines.length,
    },
    next,
  }
}

function readQuote({ lines, open, partial }: Lines, at: number, depth: number): Found | null {
  let next = at
  while (next < lines.length && QUOTE.test(lines[next] ?? '')) next += 1
  if (next === at) return null
  const last = next === lines.length
  const inside = lines.slice(at, next).map((line) => line.replace(QUOTE, ''))
  return {
    block: {
      kind: 'quote',
      blocks: readBlocks(
        { lines: inside, open: open && last, partial: partial && last },
        depth + 1,
      ),
    },
    next,
  }
}

interface Item {
  readonly lines: string[]
  /** Where its words begin, or its first indented line when that is nearer. */
  indent: number
  nested: boolean
}

function readList(content: Lines, at: number, depth: number): Found | null {
  const { lines, open, partial } = content
  const first = MARKER.exec(lines[at] ?? '')
  if (first === null || isRule(lines[at] ?? '')) return null
  const base = first[1]?.length ?? 0
  const numbered = /\d/.test(first[2] ?? '')
  const items: Item[] = []
  let next = at
  let blank = false
  for (; next < lines.length; next += 1) {
    const line = lines[next] ?? ''
    const item = items.at(-1)
    const indent = indentOf(line)
    if (item !== undefined && isBlank(line)) {
      item.lines.push('')
      blank = true
      continue
    }
    // Two columns are enough to belong to the item: models do not count the width of the number.
    if (item !== undefined && indent >= base + 2) {
      if (!item.nested) item.indent = Math.min(indent, item.indent)
      item.nested = true
      item.lines.push(line.slice(Math.min(indent, item.indent)))
      blank = false
      continue
    }
    if (isHeld(content, next)) break
    const marker = isRule(line) ? null : MARKER.exec(line)
    if (marker !== null) {
      if (/\d/.test(marker[2] ?? '') !== numbered) break
      items.push({
        lines: [line.slice(marker[0].length)],
        indent: marker[0].length,
        nested: false,
      })
    } else if (item === undefined || blank || interrupts(line) || line.trimStart().startsWith('|'))
      break
    else item.lines.push(line.trimStart())
    blank = false
  }
  const last = next === lines.length
  const growing = open && (last || isHeld(content, next))
  return {
    block: {
      kind: 'list',
      start: numbered ? Number.parseInt(first[2] ?? '1', 10) : null,
      items: items.map((item, index) => {
        const latest = index === items.length - 1
        return readBlocks(
          { lines: item.lines, open: growing && latest, partial: partial && last && latest },
          depth + 1,
        )
      }),
    },
    next,
  }
}

function readParagraph(content: Lines, at: number): Found {
  const { lines } = content
  let next = at + 1
  while (
    next < lines.length &&
    !isHeld(content, next) &&
    !isBlank(lines[next] ?? '') &&
    !interrupts(lines[next] ?? '') &&
    readTable(content, next) === null
  )
    next += 1
  const text = lines
    .slice(at, next)
    .map((line) => line.trimStart())
    .join('\n')
  return { block: { kind: 'paragraph', text: text.trimEnd(), open: false }, next }
}

/** The last block of a text that is still being written. */
function opened(blocks: readonly Block[]): readonly Block[] {
  const last = blocks.at(-1)
  if (last === undefined) return [{ kind: 'paragraph', text: '', open: true }]
  return [...blocks.slice(0, -1), openedLast(last)]
}

function openedLast(block: Block): Block {
  switch (block.kind) {
    case 'paragraph':
    case 'heading':
      return { ...block, open: true }
    case 'quote':
      return { ...block, blocks: opened(block.blocks) }
    case 'list':
      return { ...block, items: [...block.items.slice(0, -1), opened(block.items.at(-1) ?? [])] }
    default:
      return block
  }
}

function readBlocks(content: Lines, depth: number): readonly Block[] {
  const { lines } = content
  const blocks: Block[] = []
  let at = 0
  while (at < lines.length && !isHeld(content, at)) {
    const line = lines[at] ?? ''
    if (isBlank(line)) {
      at += 1
      continue
    }
    const nested =
      depth < MAX_DEPTH ? (readQuote(content, at, depth) ?? readList(content, at, depth)) : null
    const { block, next } =
      readCode(content, at) ??
      nested ??
      readLine(line, at) ??
      readTable(content, at) ??
      readParagraph(content, at)
    blocks.push(block)
    at = next
  }
  return blocks
}

export function parseBlocks(source: string, open: boolean): readonly Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n').map(untabbed)
  // Nothing after the last line break: the line before it is complete.
  const partial = open && lines.at(-1) !== ''
  const content: Lines = { lines: open && !partial ? lines.slice(0, -1) : lines, open, partial }
  const blocks = readBlocks(content, 0)
  return open ? opened(blocks) : blocks
}
