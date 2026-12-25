/**
 * The little XML a renderer speaks: elements, text, CDATA. Written for input nobody vouches for: a
 * document type declaration is refused, so there are no entities to define or expand and nothing
 * outside the document is ever read; depth and element count are bounded.
 */
export interface XmlElement {
  /** The name without its prefix. */
  readonly name: string
  readonly text: string
  readonly children: readonly XmlElement[]
}

export class XmlError extends Error {
  constructor(message: string) {
    super(`xml: ${message}`)
    this.name = 'XmlError'
  }
}

const MAX_DEPTH = 32
const MAX_ELEMENTS = 5_000

const NAMED: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
])

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-z]+);/g, (whole, ref: string) => {
    if (!ref.startsWith('#')) return NAMED.get(ref) ?? whole
    const code = ref.startsWith('#x')
      ? Number.parseInt(ref.slice(2), 16)
      : Number.parseInt(ref.slice(1), 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
}

interface Open {
  readonly qualified: string
  readonly text: string[]
  readonly children: XmlElement[]
}

function close(open: Open): XmlElement {
  return {
    name: open.qualified.slice(open.qualified.indexOf(':') + 1),
    text: open.text.join('').trim(),
    children: open.children,
  }
}

/** The index of `needle` from `from`, or an error: an unterminated construct is a broken document. */
function endOf(xml: string, needle: string, from: number): number {
  const at = xml.indexOf(needle, from)
  if (at < 0) throw new XmlError('unterminated markup')
  return at
}

/** The `>` that ends a tag; one inside a quoted attribute value does not. */
function tagEnd(xml: string, from: number): number {
  let quote = ''
  for (let i = from; i < xml.length; i += 1) {
    const char = xml.charAt(i)
    if (quote !== '') {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') return i
  }
  throw new XmlError('unterminated tag')
}

export function parseXml(xml: string): XmlElement {
  const stack: Open[] = []
  let root: XmlElement | null = null
  let elements = 0
  let at = 0
  const place = (element: XmlElement): void => {
    const parent = stack.at(-1)
    if (parent !== undefined) parent.children.push(element)
    else if (root === null) root = element
    else throw new XmlError('more than one root')
  }
  while (at < xml.length) {
    const next = xml.indexOf('<', at)
    const upTo = next < 0 ? xml.length : next
    stack.at(-1)?.text.push(decode(xml.slice(at, upTo)))
    if (next < 0) break
    if (xml.startsWith('<!--', next)) {
      at = endOf(xml, '-->', next + 4) + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', next)) {
      const end = endOf(xml, ']]>', next + 9)
      stack.at(-1)?.text.push(xml.slice(next + 9, end))
      at = end + 3
      continue
    }
    if (xml.startsWith('<!', next)) throw new XmlError('declarations are not accepted')
    if (xml.startsWith('<?', next)) {
      at = endOf(xml, '?>', next + 2) + 2
      continue
    }
    const end = tagEnd(xml, next + 1)
    const tag = xml.slice(next + 1, end)
    at = end + 1
    if (tag.startsWith('/')) {
      const open = stack.pop()
      if (open === undefined || open.qualified !== tag.slice(1).trim())
        throw new XmlError('mismatched end tag')
      place(close(open))
      continue
    }
    const qualified = /^[A-Za-z_][\w.:-]*/.exec(tag)?.[0]
    if (qualified === undefined) throw new XmlError('bad tag name')
    elements += 1
    if (elements > MAX_ELEMENTS) throw new XmlError('too many elements')
    const open: Open = { qualified, text: [], children: [] }
    if (tag.endsWith('/')) place(close(open))
    else {
      if (stack.length >= MAX_DEPTH) throw new XmlError('nested too deep')
      stack.push(open)
    }
  }
  if (stack.length > 0) throw new XmlError('unclosed element')
  if (root === null) throw new XmlError('no element')
  return root
}

export function childOf(element: XmlElement | undefined, name: string): XmlElement | undefined {
  return element?.children.find((c) => c.name === name)
}

export function childText(element: XmlElement | undefined, name: string): string {
  return childOf(element, name)?.text ?? ''
}

/** A value written into XML, as text or in an attribute. Characters XML cannot hold are left out. */
export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}
