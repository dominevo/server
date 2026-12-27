/**
 * inline — the words inside one block, read once from left to right: styles, code, links, line breaks.
 *
 * - HTML is text, and so is a picture (`![..](..)`): nothing here can make the app load an address.
 * - A formula is text too, and its signs are no styles.
 * - `open`: the text is still being written. What has begun is drawn as if it ended here, except a lone `*` or `_`,
 *   which may be just a sign; signs at the very end wait for what follows them.
 * - The time grows with the length of the text and nothing else, whatever a model writes.
 */
import { safeHref } from './href.js'

export type InlineStyle = 'strong' | 'emphasis' | 'strike'

export type Inline =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'break' }
  | { readonly kind: InlineStyle; readonly children: readonly Inline[] }
  | { readonly kind: 'link'; readonly href: string; readonly children: readonly Inline[] }

/** Styles inside styles, at most: every one is a view in a view on the phone. */
const MAX_DEPTH = 6

const PLAIN = /[^\\`\n<![$h*_~]+/y
const TICKS = /`+/y
const LINE_BREAK = /<br\s?\/?>/iy
const ANGLE_LINK = /<((?:https?:\/\/|mailto:)[^\s<>]+)>/iy
const ADDRESS = /https?:\/\/[^\s<>`*|"]+/y
/** `(address "title")`, right after the words of a link. */
const TARGET =
  /\([ \t]*(?:(?:<([^<>\n]*)>|((?:[^\s()<>]|\([^\s()<>]*\))+))(?:[ \t]+(?:"[^"]*"|'[^']*'))?[ \t]*)?\)/y
const HALF_TARGET = /\([^\s()]*$/y
const PUNCTUATION = /[!-/:-@[-`{-~]/
const WORD = /\w/
const SPACE = /\s/

/** `null` when the pattern does not match exactly at this place. */
function matchAt(pattern: RegExp, source: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at
  return pattern.exec(source)
}

/** A run of `*`, `_` or `~~` that may be closed later, and what came after it. */
interface Frame {
  readonly mark: string
  readonly run: number
  /** It could have closed something too. */
  readonly both: boolean
  left: number
  depth: number
  nodes: Inline[]
}

/** Text next to text is one piece. */
function appendText(nodes: Inline[], text: string): void {
  const last = nodes.at(-1)
  if (text === '') return
  if (last?.kind === 'text') nodes[nodes.length - 1] = { kind: 'text', text: last.text + text }
  else nodes.push({ kind: 'text', text })
}

function append(nodes: Inline[], more: readonly Inline[]): void {
  for (const node of more) {
    if (node.kind === 'text') appendText(nodes, node.text)
    else nodes.push(node)
  }
}

/** Each `[` with the `]` that closes it. */
function pairBrackets(source: string): ReadonlyMap<number, number> {
  const pairs = new Map<number, number>()
  const opened: number[] = []
  for (let at = 0; at < source.length; at += 1) {
    const char = source[at]
    if (char === '\\') at += 1
    else if (char === '[') opened.push(at)
    else if (char === ']') {
      const start = opened.pop()
      if (start !== undefined) pairs.set(start, at)
    }
  }
  return pairs
}

/** An address written in a sentence does not end with its punctuation. */
function trimAddress(address: string): string {
  let end = address.length
  let closing = 0
  for (const char of address) closing += char === ')' ? 1 : char === '(' ? -1 : 0
  for (; end > 0; end -= 1) {
    const char = address.charAt(end - 1)
    if (char === ')' && closing > 0) closing -= 1
    else if (!/[.,;:!?'_~\]]/.test(char)) break
  }
  return address.slice(0, end)
}

const STYLE_OF: Readonly<Record<number, InlineStyle>> = { 1: 'emphasis', 2: 'strong' }

class InlineReader {
  private at = 0
  private readonly frames: Frame[] = [
    { mark: '', run: 0, both: false, left: 0, depth: 0, nodes: [] },
  ]
  /** How many frames of each mark are open: a run that finds none is not looked for. */
  private readonly opened: Record<string, number> = {}
  /** Ends already looked for in vain, from here to the end of the text. */
  private readonly missing = new Set<string>()
  private readonly brackets: ReadonlyMap<number, number>

  constructor(
    private readonly source: string,
    private readonly open: boolean,
    private readonly links: boolean,
  ) {
    this.brackets = pairBrackets(source)
  }

  read(): readonly Inline[] {
    while (this.at < this.source.length) this.step()
    return this.finish()
  }

  private get top(): Frame {
    const frame = this.frames.at(-1)
    if (frame === undefined) throw new Error('unreachable: the first frame is never taken away')
    return frame
  }

  private text(text: string): void {
    appendText(this.top.nodes, text)
  }

  private literal(length: number): void {
    this.text(this.source.slice(this.at, this.at + length))
    this.at += length
  }

  private break(length: number): void {
    const { nodes } = this.top
    const last = nodes.at(-1)
    if (last?.kind === 'text') nodes[nodes.length - 1] = { kind: 'text', text: last.text.trimEnd() }
    nodes.push({ kind: 'break' })
    this.at += length
    while (this.source[this.at] === ' ') this.at += 1
  }

  /** Where `end` comes next; looked for once when it does not. */
  private find(end: string, from: number): number {
    if (this.missing.has(end)) return -1
    const found = this.source.indexOf(end, from)
    if (found < 0) this.missing.add(end)
    return found
  }

  private step(): void {
    const { source, at } = this
    const plain = matchAt(PLAIN, source, at)
    if (plain !== null) return this.literal(plain[0].length)
    switch (source[at]) {
      case '\\':
        return this.escape()
      case '`':
        return this.code()
      case '\n':
        return this.break(1)
      case '<':
        return this.angle()
      case '!':
        return this.picture()
      case '[':
        return this.link()
      case '$':
        return this.dollar()
      case 'h':
        return this.address()
      default:
        return this.style()
    }
  }

  private escape(): void {
    const next = this.source.charAt(this.at + 1)
    if (next === '\n') return this.break(2)
    if ((next === '(' || next === '[') && this.formula(`\\${next === '(' ? ')' : ']'}`, 2)) return
    if (next !== '' && PUNCTUATION.test(next)) {
      this.text(next)
      this.at += 2
    } else this.literal(1)
  }

  /** Taken as written up to its end; `false` when it has none. */
  private formula(end: string, begin: number): boolean {
    const found = this.find(end, this.at + begin)
    if (found < 0) return false
    this.literal(found + end.length - this.at)
    return true
  }

  private dollar(): void {
    const { source, at } = this
    if (source[at + 1] === '$') {
      if (!this.formula('$$', 2)) this.literal(2)
      return
    }
    // As money is written, `$5 and $6` is none: a formula touches its signs, and no digit follows it.
    const end = this.find('$', at + 1)
    const touches = !SPACE.test(source.charAt(at + 1)) && !SPACE.test(source.charAt(end - 1))
    if (end > at + 1 && touches && !/\d/.test(source.charAt(end + 1))) this.literal(end + 1 - at)
    else this.literal(1)
  }

  private code(): void {
    const { source, at } = this
    const ticks = matchAt(TICKS, source, at)?.[0] ?? '`'
    const from = at + ticks.length
    const end = this.closingTicks(ticks, from)
    if (end < 0 && !this.open) return this.literal(ticks.length)
    const inside = source.slice(from, end < 0 ? undefined : end).replace(/\n/g, ' ')
    const padded = inside.startsWith(' ') && inside.endsWith(' ') && inside.trim() !== ''
    if (inside !== '')
      this.top.nodes.push({ kind: 'code', text: padded ? inside.slice(1, -1) : inside })
    this.at = end < 0 ? source.length : end + ticks.length
  }

  private closingTicks(ticks: string, from: number): number {
    if (this.missing.has(ticks)) return -1
    let at = this.source.indexOf(ticks, from)
    while (at >= 0) {
      const run = matchAt(TICKS, this.source, at)?.[0].length ?? 1
      if (run === ticks.length) return at
      at = this.source.indexOf(ticks, at + run)
    }
    this.missing.add(ticks)
    return -1
  }

  private angle(): void {
    const { source, at } = this
    const lineBreak = matchAt(LINE_BREAK, source, at)
    if (lineBreak !== null) return this.break(lineBreak[0].length)
    const found = matchAt(ANGLE_LINK, source, at)
    const href = found === null ? null : safeHref(found[1] ?? '')
    if (found === null || href === null || !this.links) return this.literal(1)
    this.push({ kind: 'link', href, children: [{ kind: 'text', text: href }] }, found[0].length)
  }

  private push(node: Inline, length: number): void {
    this.top.nodes.push(node)
    this.at += length
  }

  private address(): void {
    const { source, at } = this
    const inWord = at > 0 && WORD.test(source.charAt(at - 1))
    const found = inWord ? null : matchAt(ADDRESS, source, at)
    const address = found === null ? '' : trimAddress(found[0])
    const href = safeHref(address)
    if (href === null || !this.links) return this.literal(Math.max(1, address.length))
    this.push({ kind: 'link', href, children: [{ kind: 'text', text: address }] }, address.length)
  }

  /** What stands after the `]` of the `[` at this place. */
  private target(
    bracket: number,
  ): { readonly close: number; readonly found: RegExpExecArray | null } | null {
    const close = this.brackets.get(bracket)
    if (close === undefined || this.source[close + 1] !== '(') return null
    return { close, found: matchAt(TARGET, this.source, close + 1) }
  }

  private picture(): void {
    const target = this.source[this.at + 1] === '[' ? this.target(this.at + 1) : null
    if (target === null) return this.literal(1)
    if (target.found !== null)
      return this.literal(target.close + 1 + target.found[0].length - this.at)
    if (this.open && matchAt(HALF_TARGET, this.source, target.close + 1) !== null)
      return this.literal(this.source.length - this.at)
    this.literal(1)
  }

  private link(): void {
    const { source, at } = this
    const target = this.links ? this.target(at) : null
    if (target === null) return this.literal(1)
    const words = (): readonly Inline[] =>
      new InlineReader(source.slice(at + 1, target.close), false, false).read()
    if (target.found === null) {
      if (!this.open || matchAt(HALF_TARGET, source, target.close + 1) === null)
        return this.literal(1)
      this.words(words())
      this.at = source.length
      return
    }
    const length = target.close + 1 + target.found[0].length - at
    const href = safeHref(target.found[1] ?? target.found[2] ?? '')
    // Whoever reads sees that something was meant to be opened, and what.
    if (href === null) return this.literal(length)
    this.push({ kind: 'link', href, children: words() }, length)
  }

  private words(nodes: readonly Inline[]): void {
    append(this.top.nodes, nodes)
  }

  private style(): void {
    const { source, at } = this
    const mark = source.charAt(at)
    let run = 1
    while (source[at + run] === mark) run += 1
    const before = at === 0 ? ' ' : source.charAt(at - 1)
    const last = at + run === source.length
    const after = last ? ' ' : source.charAt(at + run)
    const punctuated = PUNCTUATION.test(before)
    const punctuation = PUNCTUATION.test(after)
    const left = !SPACE.test(after) && (!punctuation || SPACE.test(before) || punctuated)
    const right = !SPACE.test(before) && (!punctuated || SPACE.test(after) || punctuation)
    const opens = mark === '_' ? left && (!right || punctuated) : left
    const closes = mark === '_' ? right && (!left || punctuation) : right
    if (mark === '~' && run !== 2) {
      if (!(this.open && last)) this.text(mark.repeat(run))
      this.at += run
      return
    }
    const rest = closes ? this.close(mark, run, opens, this.open && last) : run
    this.at += run
    if (rest === 0) return
    // Written so far: the word they belong to, or their other half, is still to come.
    if (this.open && last) return
    if (opens) this.begin(mark, rest, closes)
    else this.text(mark.repeat(rest))
  }

  private begin(mark: string, run: number, both: boolean): void {
    this.frames.push({ mark, run, both, left: run, depth: 0, nodes: [] })
    this.opened[mark] = (this.opened[mark] ?? 0) + 1
  }

  /** How much of the run closes nothing. `growing`: the run may still get longer. */
  private close(mark: string, run: number, opens: boolean, growing: boolean): number {
    let rest = run
    while (rest > 0 && (this.opened[mark] ?? 0) > 0) {
      let index = this.frames.length - 1
      while (index > 0 && this.frames[index]?.mark !== mark) index -= 1
      const frame = this.frames[index]
      if (frame === undefined || (growing && rest < frame.left)) break
      // `a**b*c` is not half a bold: the rule of three of the common syntax.
      const three = (frame.run + run) % 3 === 0 && (frame.run % 3 !== 0 || run % 3 !== 0)
      if ((frame.both || opens) && three) break
      this.flatten(index)
      const used = frame.left >= 2 && rest >= 2 ? 2 : 1
      this.wrap(frame, mark === '~' ? 'strike' : (STYLE_OF[used] ?? 'emphasis'))
      frame.left -= used
      rest -= used
      if (frame.left === 0) this.leave(frame)
    }
    return rest
  }

  private wrap(frame: Frame, kind: InlineStyle): void {
    if (frame.depth >= MAX_DEPTH) return
    frame.nodes = [{ kind, children: frame.nodes }]
    frame.depth += 1
  }

  /** The innermost frame is closed: what it holds belongs to the one around it. */
  private leave(frame: Frame): void {
    this.frames.pop()
    this.opened[frame.mark] = (this.opened[frame.mark] ?? 1) - 1
    this.top.depth = Math.max(this.top.depth, frame.depth)
    this.words(frame.nodes)
  }

  /** What began after this frame was never closed: its signs are text. */
  private flatten(index: number): void {
    for (const frame of this.frames.splice(index + 1)) {
      this.opened[frame.mark] = (this.opened[frame.mark] ?? 1) - 1
      this.top.depth = Math.max(this.top.depth, frame.depth)
      this.text(frame.mark.repeat(frame.left))
      this.words(frame.nodes)
    }
  }

  private finish(): readonly Inline[] {
    if (!this.open) {
      this.flatten(0)
      return this.top.nodes
    }
    // A style that has begun holds everything after it; the same one again inside it changes nothing.
    const [first, ...begun] = this.frames
    const root = first?.nodes ?? []
    const drawn = new Set<string>()
    let nodes = root
    for (const { mark, left, nodes: inside } of begun) {
      if (left < 2) appendText(nodes, mark.repeat(left))
      else if (!drawn.has(mark)) {
        const children: Inline[] = []
        nodes.push({ kind: mark === '~' ? 'strike' : 'strong', children })
        nodes = children
        drawn.add(mark)
      }
      append(nodes, inside)
    }
    return root
  }
}

export const hasLink = (nodes: readonly Inline[]): boolean =>
  nodes.some((node) => node.kind === 'link' || ('children' in node && hasLink(node.children)))

export function parseInline(source: string, open: boolean): readonly Inline[] {
  return new InlineReader(source.trim(), open, true).read()
}

/** The words without their styles; a line break is one space. */
export function plainText(nodes: readonly Inline[]): string {
  return nodes
    .map((node) => {
      if (node.kind === 'break') return ' '
      return 'children' in node ? plainText(node.children) : node.text
    })
    .join('')
}
