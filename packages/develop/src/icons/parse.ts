import type { ValidationFinding } from '../types.js'
import {
  ALLOWED_ELEMENTS,
  isAllowedAttribute,
  isAllowedValue,
  localReference,
  SVG_NAMESPACE,
} from './allow-list.js'
import { MAX_ATTRIBUTE_CHARS, MAX_ICON_BYTES, MAX_ICON_DEPTH, MAX_ICON_ELEMENTS } from './limits.js'
import { parseIconStyle } from './parse-style.js'
import type { IconElement, IconParseResult, IconStyle } from './types.js'

/** Names are bounded: a refused one is named in the finding. */
const TAG_NAME = /<([A-Za-z][\w:.-]{0,63})/y
const ATTRIBUTE = /\s+([A-Za-z_][\w:.-]{0,63})\s*=\s*(?:"([^"]*)"|'([^']*)')/y
const TAG_END = /\s*(\/?)>/y
const CLOSE_TAG = /<\/([A-Za-z][\w:.-]{0,63})\s*>/y
const STYLE_CLOSE = '</style>'
/** Control characters other than tab, line feed and carriage return. */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

function error(code: string, message: string): ValidationFinding {
  return { level: 'error', code, message }
}

/** The reasons that end the read before a parser ever sees the text. */
function refuseBeforeParsing(svg: string): ValidationFinding | null {
  const bytes = Buffer.byteLength(svg, 'utf8')
  if (bytes > MAX_ICON_BYTES) {
    return error('too-large', `the SVG is ${bytes} bytes; the limit is ${MAX_ICON_BYTES}`)
  }
  if (CONTROL_CHARACTERS.test(svg)) {
    return error('control-character', 'the SVG contains control characters')
  }
  if (/<[!?]/.test(svg)) {
    return error(
      'markup-declaration',
      'no XML prolog, doctype, entity declaration, CDATA or comment: start at <svg',
    )
  }
  if (svg.includes('&')) {
    return error('entity', 'no entities (&...;): write the character, or leave it out')
  }
  return null
}

interface OpenElement {
  readonly name: string
  readonly attributes: Readonly<Record<string, string>>
  readonly children: IconElement[]
}

/** Thrown inside the reader only; `parseIcon` turns it into findings. */
class IconSyntaxError extends Error {
  constructor(readonly finding: ValidationFinding) {
    super(finding.message)
  }
}

class IconReader {
  private position = 0
  private elements = 0
  private style: IconStyle | null = null
  private readonly refused = new Map<string, ValidationFinding>()

  constructor(private readonly text: string) {}

  read(): IconParseResult {
    const root = this.readTree()
    const findings = [...this.refused.values()]
    if (findings.length > 0) return { ok: false, findings }
    return { ok: true, icon: { root, style: this.style ?? { base: [], dark: [] } } }
  }

  private take(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.position
    const match = pattern.exec(this.text)
    if (match) this.position = pattern.lastIndex
    return match
  }

  private fail(code: string, message: string): never {
    throw new IconSyntaxError(error(code, message))
  }

  /** Keeps reading, so one answer lists every refused name; one finding per name. */
  private refuse(code: string, subject: string, message: string): void {
    this.refused.set(`${code}:${subject}`, error(code, message))
  }

  private readTree(): IconElement {
    const open: OpenElement[] = []
    for (;;) {
      this.skipBlank(open.length > 0)
      const closing = this.take(CLOSE_TAG)
      if (closing) {
        const element = open.pop()
        if (!element || element.name !== closing[1]) {
          this.fail('malformed', `unexpected </${closing[1]}>`)
        }
        const parent = open.at(-1)
        if (!parent) return this.finish(element)
        parent.children.push(element)
        continue
      }
      const { element, selfClosed } = this.readOpenTag(open.length)
      if (element === null) continue
      if (!selfClosed) {
        open.push(element)
        continue
      }
      const parent = open.at(-1)
      if (!parent) return this.finish(element)
      parent.children.push(element)
    }
  }

  private skipBlank(inside: boolean): void {
    const next = this.text.indexOf('<', this.position)
    if (next === -1) this.fail('malformed', 'the SVG ends before its elements are closed')
    if (this.text.slice(this.position, next).trim() !== '') {
      this.fail('text', inside ? 'no text inside an icon: draw it' : 'start at <svg')
    }
    this.position = next
  }

  private readOpenTag(depth: number): {
    readonly element: OpenElement | null
    readonly selfClosed: boolean
  } {
    const name = this.take(TAG_NAME)?.[1]
    if (name === undefined) this.fail('malformed', `not a tag at character ${this.position}`)
    if (depth === 0 && name !== 'svg') this.fail('not-svg', 'the root element must be <svg>')
    if (depth >= MAX_ICON_DEPTH) {
      this.fail('too-deep', `elements are nested deeper than ${MAX_ICON_DEPTH}`)
    }
    this.elements += 1
    if (this.elements > MAX_ICON_ELEMENTS) {
      this.fail('too-many-elements', `more than ${MAX_ICON_ELEMENTS} elements`)
    }
    const attributes = this.readAttributes(name)
    const end = this.take(TAG_END)
    if (!end) this.fail('malformed', `<${name}> has an attribute that cannot be read`)
    const selfClosed = end[1] === '/'
    if (name === 'style') {
      this.readStyle(attributes, selfClosed)
      return { element: null, selfClosed }
    }
    if (!ALLOWED_ELEMENTS.has(name)) {
      this.refuse('element-not-allowed', name, `<${name}> is not allowed in an icon`)
    }
    return { element: { name, attributes, children: [] }, selfClosed }
  }

  private readAttributes(element: string): Readonly<Record<string, string>> {
    const attributes = new Map<string, string>()
    for (let match = this.take(ATTRIBUTE); match !== null; match = this.take(ATTRIBUTE)) {
      const name = match[1] ?? ''
      const value = match[2] ?? match[3] ?? ''
      if (attributes.has(name)) this.fail('malformed', `<${element}> repeats ${name}`)
      attributes.set(name, value)
      if (!isAllowedAttribute(name)) {
        this.refuse(
          'attribute-not-allowed',
          name,
          `the attribute ${name} is not allowed in an icon`,
        )
      } else if (value.length > MAX_ATTRIBUTE_CHARS || !isAllowedValue(name, value)) {
        this.refuse(
          'value-not-allowed',
          `${element}.${name}`,
          `<${element} ${name}> has a value that is not allowed`,
        )
      }
    }
    return Object.fromEntries(attributes)
  }

  private readStyle(attributes: Readonly<Record<string, string>>, selfClosed: boolean): void {
    if (this.style !== null) this.fail('style-not-allowed', 'an icon has one <style> block')
    if (selfClosed || Object.keys(attributes).length > 0) {
      this.fail('style-not-allowed', '<style> takes no attributes and is not empty')
    }
    const end = this.text.indexOf(STYLE_CLOSE, this.position)
    if (end === -1) this.fail('malformed', '<style> is not closed')
    const style = parseIconStyle(this.text.slice(this.position, end))
    if (style === null) {
      this.fail(
        'style-not-allowed',
        '<style> holds only .class{fill|stroke:#hex} rules and one @media (prefers-color-scheme:dark) group of them',
      )
    }
    this.style = style
    this.position = end + STYLE_CLOSE.length
  }

  private finish(root: IconElement): IconElement {
    if (this.text.slice(this.position).trim() !== '') {
      this.fail('malformed', 'there is content after </svg>')
    }
    if (root.attributes['xmlns'] !== SVG_NAMESPACE) {
      this.refuse('no-namespace', 'svg', `<svg> needs xmlns="${SVG_NAMESPACE}"`)
    }
    if (root.attributes['viewBox'] === undefined) {
      this.refuse('no-view-box', 'svg', '<svg> needs a viewBox')
    }
    this.checkReferences(root)
    return root
  }

  private checkReferences(root: IconElement): void {
    const ids = new Set<string>()
    for (const { element } of walkIcon(root)) {
      const id = element.attributes['id']
      if (id === undefined) continue
      if (ids.has(id)) this.refuse('duplicate-id', id, `the id "${id}" is used twice`)
      ids.add(id)
    }
    for (const { element, ancestors } of walkIcon(root)) {
      for (const value of Object.values(element.attributes)) {
        const target = localReference(value)
        if (target !== null && !ids.has(target)) {
          this.refuse('broken-reference', target, `url(#${target}) names an id that is not there`)
        }
      }
      // A clip that uses a clip can point back at itself.
      const inClip = element.name === 'clipPath' || ancestors.some((a) => a.name === 'clipPath')
      if (inClip && element.attributes['clip-path'] !== undefined) {
        this.refuse('nested-clip', 'clipPath', 'a <clipPath> cannot itself be clipped')
      }
    }
  }
}

export interface IconNode {
  readonly element: IconElement
  readonly ancestors: readonly IconElement[]
}

/** Every element, depth first, with its ancestors from the root down. */
export function* walkIcon(
  element: IconElement,
  ancestors: readonly IconElement[] = [],
): Generator<IconNode> {
  yield { element, ancestors }
  for (const child of element.children) yield* walkIcon(child, [...ancestors, element])
}

/**
 * Reads an untrusted SVG against the allow-list. What comes out holds only
 * listed elements, attributes and values, so a writer that prints the parsed
 * tree (`printIcon`) can never pass on something this reader did not look at.
 */
export function parseIcon(svg: string): IconParseResult {
  const text = svg.trim()
  const refusal = refuseBeforeParsing(text)
  if (refusal) return { ok: false, findings: [refusal] }
  try {
    return new IconReader(text).read()
  } catch (cause) {
    if (cause instanceof IconSyntaxError) return { ok: false, findings: [cause.finding] }
    throw cause
  }
}
