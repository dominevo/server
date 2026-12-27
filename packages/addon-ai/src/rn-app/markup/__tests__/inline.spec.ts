/** The words inside a block: what is styled, what is a link, and what stays as it was written. */
import { describe, expect, it } from 'vitest'
import { hostOf, safeHref } from '../href.js'
import { type Inline, parseInline, plainText } from '../inline.js'

const text = (value: string): Inline => ({ kind: 'text', text: value })
const strong = (...children: Inline[]): Inline => ({ kind: 'strong', children })
const emphasis = (...children: Inline[]): Inline => ({ kind: 'emphasis', children })
const strike = (...children: Inline[]): Inline => ({ kind: 'strike', children })
const link = (href: string, ...children: Inline[]): Inline => ({ kind: 'link', href, children })
const code = (value: string): Inline => ({ kind: 'code', text: value })
const BREAK: Inline = { kind: 'break' }
const done = (source: string): readonly Inline[] => parseInline(source, false)
const writing = (source: string): readonly Inline[] => parseInline(source, true)

describe('styles', () => {
  it('bold, italic, both, strike', () => {
    expect(done('a **b** c')).toEqual([text('a '), strong(text('b')), text(' c')])
    expect(done('__b__ _i_ *i*')).toEqual([
      strong(text('b')),
      text(' '),
      emphasis(text('i')),
      text(' '),
      emphasis(text('i')),
    ])
    expect(done('***x***')).toEqual([emphasis(strong(text('x')))])
    expect(done('**a *b* c**')).toEqual([strong(text('a '), emphasis(text('b')), text(' c'))])
    expect(done('~~no~~ ~5')).toEqual([strike(text('no')), text(' ~5')])
  })

  it('what only looks like a style stays as written', () => {
    for (const source of [
      'a_name_here',
      '2 * 3 * 4',
      '** a **',
      '*alone',
      '**alone',
      'a ~ b',
      '****',
    ])
      expect(plainText(done(source)), source).toBe(source)
    expect(done('a_name_here')).toEqual([text('a_name_here')])
  })

  it('a backslash keeps a sign, also at the end', () => {
    expect(done('\\*a\\* \\\\ \\q \\')).toEqual([text('*a* \\ \\q \\')])
  })

  it('code is taken as it is, whatever it holds', () => {
    expect(done('`220 °C`')).toEqual([code('220 °C')])
    expect(done('``a ` b``')).toEqual([code('a ` b')])
    expect(done('`**no** <br> [a](https://b.c)`')).toEqual([code('**no** <br> [a](https://b.c)')])
    expect(done('one ` alone')).toEqual([text('one ` alone')])
  })

  it('a new line and <br> break the line', () => {
    expect(done('a  \nb<br>c<br/>d<BR />e\\\nf')).toEqual(
      ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((word, i) =>
        i === 0 ? [text(word)] : [BREAK, text(word)],
      ),
    )
  })
})

describe('while it is being written', () => {
  it('an unclosed bold, strike or code is already drawn; a lone star or line stays', () => {
    expect(writing('a **bol')).toEqual([text('a '), strong(text('bol'))])
    expect(writing('a ~~bol')).toEqual([text('a '), strike(text('bol'))])
    expect(writing('a `cod')).toEqual([text('a '), code('cod')])
    expect(writing('a *bol')).toEqual([text('a *bol')])
    expect(writing('a _bol')).toEqual([text('a _bol')])
  })

  it('signs that may still become something are not shown', () => {
    expect(writing('a **')).toEqual([text('a ')])
    expect(writing('a **b*')).toEqual([text('a '), strong(text('b'))])
    expect(writing('a `')).toEqual([text('a ')])
  })

  it('a link whose address is half there shows its words only', () => {
    expect(writing('see [the guide](https://exa')).toEqual([text('see the guide')])
    expect(done('see [the guide](https://exa')).toEqual([
      text('see [the guide]('),
      link('https://exa', text('https://exa')),
    ])
  })
})

describe('links', () => {
  it('web and mail addresses, with styles inside the words', () => {
    expect(done('[a **b**](https://example.org/x_(1)?q=1 "title")')).toEqual([
      link('https://example.org/x_(1)?q=1', text('a '), strong(text('b'))),
    ])
    expect(done('[me](mailto:a@example.org)')).toEqual([link('mailto:a@example.org', text('me'))])
    expect(done('**[a](http://example.org)**')).toEqual([
      strong(link('http://example.org', text('a'))),
    ])
  })

  it('an address written out, without the punctuation after it', () => {
    expect(done('(https://example.org/a_b_c).')).toEqual([
      text('('),
      link('https://example.org/a_b_c', text('https://example.org/a_b_c')),
      text(').'),
    ])
    expect(done('<https://example.org>')).toEqual([
      link('https://example.org', text('https://example.org')),
    ])
  })

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert',
    'data:text/html,x',
    'file:///etc/passwd',
    'dominevo://settings',
    'tel:112',
    'sms:112',
    '//example.org',
    '/path',
    'https:example.org',
    'https://',
    'https://%65xample.org',
    'https://exa\u202emple.org',
    'https://exa\u200bmple.org',
    'https://exa\u3164mple.org',
    'https://example.org\\@example.com',
    'https://example.org/a\\b',
    'https://a@b@example.org',
    'https://b\u00fccher.example',
    'https://ex\u0430mple.org',
    'https://example\u3002org',
    'https://example\uff0eorg',
    'https://example.org:x',
    'https://2130706433',
    'https://0x7f.1',
    'https://192.168.01.1',
    'mailto:a@ex\u0430mple.org',
    'mailto:a%40example.org',
  ])('%s is plain text', (href) => {
    expect(safeHref(href)).toBeNull()
    // Shown as it was written, address included.
    expect(plainText(done(`[tap](<${href}>)`))).toContain('[tap](<')
    expect(JSON.stringify(done(`[tap](<${href}>) ${href}`))).not.toContain('"link"')
  })

  it('names the host it really goes to', () => {
    expect(hostOf('https://example.com@example.org/x')).toBe('example.org')
    expect(hostOf('https://Example.org:8443?x=@example.com')).toBe('example.org:8443')
    expect(hostOf('https://example.org#@example.com')).toBe('example.org')
    expect(hostOf('mailto:a@example.org?subject=x')).toBe('a@example.org')
    expect(hostOf('https://xn--bcher-kva.example/ü')).toBe('xn--bcher-kva.example')
    expect(hostOf('http://192.168.1.1:80/x')).toBe('192.168.1.1:80')
    expect(hostOf('http://[fe80::1]:80/x')).toBe('[fe80::1]:80')
  })
})

describe('what is never interpreted', () => {
  it('HTML stays text', () => {
    for (const source of [
      '<b>x</b>',
      '<script>alert(1)</script>',
      '<img src=x onerror=y>',
      '&lt;b&gt;',
    ])
      expect(done(source)).toEqual([text(source)])
  })

  it('a picture is the text that was written, its address no link', () => {
    for (const source of [
      '![a cat](https://example.org/a_b_.png)',
      '![](https://example.org/x.png)',
    ]) {
      expect(done(`see ${source} *now*`)).toEqual([text(`see ${source} `), emphasis(text('now'))])
      expect(plainText(writing(source.slice(0, -4)))).toBe(source.slice(0, -4))
    }
    expect(plainText(done('[![a](https://e.org/b.png)](https://e.org)'))).toBe(
      '![a](https://e.org/b.png)',
    )
  })

  it('a formula keeps every sign', () => {
    for (const source of [
      '$a_1 * b_2 * c$',
      '$$x^2 * y * z$$',
      '\\(a * b *c*\\)',
      '\\[ x_1 _y_ \\]',
    ])
      expect(done(source)).toEqual([text(source)])
    expect(done('$5 and *x* and $6')).toEqual([
      text('$5 and '),
      emphasis(text('x')),
      text(' and $6'),
    ])
  })
})

describe('a very long text', () => {
  const N = 40_000
  it.each([
    ['stars', '*a '.repeat(N)],
    ['bold', '**a '.repeat(N)],
    ['pairs', '*a* _b_ '.repeat(N)],
    ['open brackets', '['.repeat(N)],
    ['links in links', `${'['.repeat(N)}a${'](b)'.repeat(N)}`],
    ['half links', '[a](https://e.org "'.repeat(N)],
    ['ticks', Array.from({ length: 600 }, (_, i) => '`'.repeat(i + 1)).join(' ')],
    ['dollars', '$$ \\( \\[ $a'.repeat(N)],
    ['addresses', 'https://'.repeat(N)],
    ['dots', `https://a${'.'.repeat(N)}`],
    ['angles', '<https://a'.repeat(N)],
    ['images', '![a'.repeat(N)],
    ['spaces', `[a](b${' '.repeat(N)}`],
    ['spaces before an address', `[a](${' '.repeat(N)}x`],
    ['spaces and a title', `[a](b${' '.repeat(N)}"c"${' '.repeat(N)}x`],
  ])('%s: soon done', (_name, source) => {
    const start = performance.now()
    done(source)
    writing(source)
    expect(performance.now() - start).toBeLessThan(1_500)
  })

  it('styles in styles stop at a depth a phone can draw', () => {
    const depth = (nodes: readonly Inline[]): number =>
      Math.max(0, ...nodes.map((node) => ('children' in node ? 1 + depth(node.children) : 0)))
    const nested = `${'*a **b '.repeat(200)}c${' d** e*'.repeat(200)}`
    expect(depth(done(nested))).toBeLessThanOrEqual(8)
    expect(depth(writing('**a '.repeat(500)))).toBeLessThanOrEqual(8)
  })
})
