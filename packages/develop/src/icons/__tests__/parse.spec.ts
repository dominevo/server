import { describe, expect, it } from 'vitest'
import { MAX_ICON_BYTES, MAX_ICON_DEPTH, MAX_ICON_ELEMENTS } from '../limits.js'
import { parseIcon } from '../parse.js'
import { printIcon, printIconAt } from '../print.js'

const wrap = (inner: string, attributes = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"${attributes}>${inner}</svg>`

function codes(svg: string): readonly string[] {
  const result = parseIcon(svg)
  return result.ok ? [] : result.findings.map((f) => f.code)
}

describe('parseIcon refuses what does not belong in an icon', () => {
  it.each([
    ['a script', wrap('<script>alert(1)</script>'), 'text'],
    ['an empty script', wrap('<script/>'), 'element-not-allowed'],
    ['an event handler', wrap('<path d="M0 0" onclick="x()"/>'), 'attribute-not-allowed'],
    ['an event handler on the root', wrap('', ' onload="x()"'), 'attribute-not-allowed'],
    ['an embedded picture', wrap('<image/>'), 'element-not-allowed'],
    ['foreign content', wrap('<foreignObject/>'), 'element-not-allowed'],
    ['an animation', wrap('<animate/>'), 'element-not-allowed'],
    ['a reused element', wrap('<use href="#a"/>'), 'element-not-allowed'],
    ['a link', wrap('<a href="https://example.com"/>'), 'element-not-allowed'],
    ['a text element', wrap('<text/>'), 'element-not-allowed'],
    ['text content', wrap('<g>Hello</g>'), 'text'],
    ['an href', wrap('<path d="M0 0" xlink:href="#a"/>'), 'attribute-not-allowed'],
    ['a style attribute', wrap('<path d="M0 0" style="fill:red"/>'), 'attribute-not-allowed'],
    ['an outside paint', wrap('<path fill="url(https://example.com/a)"/>'), 'value-not-allowed'],
    ['a data paint', wrap('<path fill="url(data:image/png;base64,AA)"/>'), 'value-not-allowed'],
    ['a path with other characters', wrap('<path d="M0 0 javascript"/>'), 'value-not-allowed'],
    ['a transform with other content', wrap('<g transform="scale(2) x"/>'), 'value-not-allowed'],
    ['an enormous number', wrap('<rect width="1000000"/>'), 'value-not-allowed'],
    ['an import', wrap('<style>@import "https://example.com/a.css";</style>'), 'style-not-allowed'],
    ['an outside url in css', wrap('<style>.a{fill:url(//e.com)}</style>'), 'style-not-allowed'],
    ['another css property', wrap('<style>.a{content:none}</style>'), 'style-not-allowed'],
    ['a css selector', wrap('<style>*{fill:#fff}</style>'), 'style-not-allowed'],
    ['two style blocks', wrap('<style></style><style></style>'), 'style-not-allowed'],
    ['a doctype', `<!DOCTYPE svg>${wrap('')}`, 'markup-declaration'],
    ['an entity declaration', `<!DOCTYPE s [<!ENTITY a "b">]>${wrap('')}`, 'markup-declaration'],
    ['an XML prolog', `<?xml version="1.0"?>${wrap('')}`, 'markup-declaration'],
    ['a comment', wrap('<!-- a -->'), 'markup-declaration'],
    ['an entity', wrap('', ' aria-label="&lt;"'), 'entity'],
    ['a control character', wrap('', ' aria-label="a\u0000"'), 'control-character'],
    ['a repeated id', wrap('<g id="a"/><g id="a"/>'), 'duplicate-id'],
    ['a reference to nothing', wrap('<path fill="url(#a)"/>'), 'broken-reference'],
    [
      'a clip that clips itself',
      wrap('<clipPath id="a"><g clip-path="url(#a)"/></clipPath>'),
      'nested-clip',
    ],
    ['a repeated attribute', wrap('<g id="a" id="b"/>'), 'malformed'],
    ['an unquoted attribute', wrap('<g id=a/>'), 'malformed'],
    ['crossed tags', wrap('<g><defs></g></defs>'), 'malformed'],
    ['an open end', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><g>', 'malformed'],
    ['content after the end', `${wrap('')}<svg/>`, 'malformed'],
    ['another root', '<html></html>', 'not-svg'],
    ['another namespace', '<svg xmlns="urn:x" viewBox="0 0 64 64"/>', 'value-not-allowed'],
    ['no view box', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'no-view-box'],
    ['nothing', '', 'malformed'],
  ])('%s', (_name, svg, code) => {
    expect(codes(svg)).toContain(code)
  })

  it('lists every refused name in one answer', () => {
    expect(codes(wrap('<use/><image/><g onclick="x"/>'))).toEqual([
      'element-not-allowed',
      'element-not-allowed',
      'attribute-not-allowed',
    ])
  })

  it('never repeats a refused value back', () => {
    const result = parseIcon(wrap('<path fill="url(https://secret.example)"/>'))
    expect(JSON.stringify(result)).not.toContain('secret')
  })
})

describe('parseIcon bounds its work', () => {
  it('refuses by size before it parses', () => {
    expect(codes(wrap(' '.repeat(MAX_ICON_BYTES)))).toEqual(['too-large'])
  })

  it('counts bytes, not characters', () => {
    expect(codes(wrap('', ` aria-label="${'é'.repeat(MAX_ICON_BYTES / 2)}"`))).toEqual([
      'too-large',
    ])
  })

  it('refuses deep nesting', () => {
    const nest = (levels: number): string => wrap('<g>'.repeat(levels) + '</g>'.repeat(levels))
    expect(codes(nest(MAX_ICON_DEPTH - 1))).toEqual([])
    expect(codes(nest(MAX_ICON_DEPTH))).toEqual(['too-deep'])
  })

  it('refuses too many elements', () => {
    expect(codes(wrap('<g/>'.repeat(MAX_ICON_ELEMENTS - 1)))).toEqual([])
    expect(codes(wrap('<g/>'.repeat(MAX_ICON_ELEMENTS)))).toEqual(['too-many-elements'])
  })
})

describe('printing a parsed icon', () => {
  const STYLED = wrap(
    '<style>.o{stroke:#57534e}@media (prefers-color-scheme:dark){.o{stroke:#a8a29e}}</style><g class="o" stroke="#57534e"/>',
  )

  it('prints the same icon again', () => {
    const first = parseIcon(STYLED)
    if (!first.ok) throw new Error('refused')
    expect(parseIcon(printIcon(first.icon))).toEqual(first)
  })

  it('resolves each theme into attributes and drops the style block', () => {
    const parsed = parseIcon(STYLED)
    if (!parsed.ok) throw new Error('refused')
    expect(printIconAt(parsed.icon, 'light', 40)).toContain('<g stroke="#57534e"/>')
    const dark = printIconAt(parsed.icon, 'dark', 40)
    expect(dark).toContain('<g stroke="#a8a29e"/>')
    expect(dark).toContain('width="40" height="40"')
    expect(dark).not.toContain('style')
  })
})
