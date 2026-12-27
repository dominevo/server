/** An answer cut into blocks: every construct, and what stands still while the rest is being written. */
import { describe, expect, it } from 'vitest'
import { type Block, parseBlocks } from '../blocks.js'
import { FIXTURE } from './fixture.js'

const done = (source: string): readonly Block[] => parseBlocks(source, false)
const writing = (source: string): readonly Block[] => parseBlocks(source, true)
const paragraph = (text: string, open = false): Block => ({ kind: 'paragraph', text, open })
const heading = (level: number, text: string): Block => ({
  kind: 'heading',
  level,
  text,
  open: false,
})
const code = (language: string, text: string, open = false): Block => ({
  kind: 'code',
  language,
  code: text,
  open,
})
const list = (start: number | null, ...items: readonly (readonly Block[])[]): Block => ({
  kind: 'list',
  start,
  items,
})

describe('blocks', () => {
  it('paragraphs keep their lines', () => {
    expect(done('a\nb\n\n\nc')).toEqual([paragraph('a\nb'), paragraph('c')])
    expect(done('')).toEqual([])
    expect(done('a\r\nb')).toEqual([paragraph('a\nb')])
  })

  it('headings, only with a space, and without the closing signs', () => {
    expect(done('# A\n### B ##\ntext\n###### C')).toEqual([
      heading(1, 'A'),
      heading(3, 'B'),
      paragraph('text'),
      heading(6, 'C'),
    ])
    expect(done('#tag\n####### x')).toEqual([paragraph('#tag\n####### x')])
  })

  it('a rule', () => {
    expect(done('a\n\n---\n***\n_ _ _\nb')).toEqual([
      paragraph('a'),
      { kind: 'rule' },
      { kind: 'rule' },
      { kind: 'rule' },
      paragraph('b'),
    ])
  })

  it('a quote holds blocks', () => {
    expect(done('> a\n> b\n>\n> - c\nd')).toEqual([
      { kind: 'quote', blocks: [paragraph('a\nb'), list(null, [paragraph('c')])] },
      paragraph('d'),
    ])
  })
})

describe('lists', () => {
  it('two levels, blank lines between items, and the number it starts from', () => {
    expect(done('- a\n- b\n  - c\n\n* d')).toEqual([
      list(
        null,
        [paragraph('a')],
        [paragraph('b'), list(null, [paragraph('c')])],
        [paragraph('d')],
      ),
    ])
    expect(done('3. a\n4) b')).toEqual([list(3, [paragraph('a')], [paragraph('b')])])
    expect(done('1. a\n  - b\n    - c')).toEqual([
      list(1, [paragraph('a'), list(null, [paragraph('b'), list(null, [paragraph('c')])])]),
    ])
  })

  it('an item holds its other lines, paragraphs and code', () => {
    expect(done('1. a\nb\n\n   c\n   ```sh\n   x\n     y\n   ```\n2. d\n\ne')).toEqual([
      list(1, [paragraph('a\nb'), paragraph('c'), code('sh', 'x\n  y')], [paragraph('d')]),
      paragraph('e'),
    ])
  })

  it('another sort of list is another list; a number in a sentence is none', () => {
    expect(done('- a\n1. b')).toEqual([list(null, [paragraph('a')]), list(1, [paragraph('b')])])
    expect(done('born in\n1984. A year')).toEqual([paragraph('born in\n1984. A year')])
    expect(done('text\n1. a')).toEqual([paragraph('text'), list(1, [paragraph('a')])])
    expect(done('-5 degrees')).toEqual([paragraph('-5 degrees')])
  })

  it('a box to tick is the text that was written', () => {
    expect(done('- [x] a')).toEqual([list(null, [paragraph('[x] a')])])
  })
})

describe('code', () => {
  it('keeps every sign, and only the first word names the language', () => {
    expect(done('```bash title\n# no\n\n  <b>**x**\n```\nafter')).toEqual([
      code('bash', '# no\n\n  <b>**x**'),
      paragraph('after'),
    ])
    expect(done('````\n```\n````')).toEqual([code('', '```')])
    expect(done('~~~js\nx\n~~~')).toEqual([code('js', 'x')])
  })

  it('a block of a language nobody knows, `view` included, is code', () => {
    expect(done('```view\n{"kind":"table"}\n```')).toEqual([code('view', '{"kind":"table"}')])
  })

  it('open until its end is written; then, or when the answer ends, it is whole', () => {
    expect(writing('```bash\nls')).toEqual([code('bash', 'ls', true)])
    expect(writing('```bash\nls\n``')).toEqual([code('bash', 'ls', true)])
    expect(writing('```bash\nls\n```\n')).toEqual([code('bash', 'ls')])
    expect(done('```bash\nls')).toEqual([code('bash', 'ls')])
  })
})

describe('tables', () => {
  const HEAD = '| Name | Size |\n|:--|--:|\n'
  const table = (rows: readonly (readonly string[])[], open = false): Block => ({
    kind: 'table',
    head: ['Name', 'Size'],
    align: ['left', 'right'],
    rows,
    open,
  })

  it('cells, sides, and rows made as long as the first one', () => {
    expect(done(`${HEAD}| a | 1 |\n| b |\n| c \\| d | 2 | 3 |`)).toEqual([
      table([
        ['a', '1'],
        ['b', ''],
        ['c | d', '2 | 3'],
      ]),
    ])
    expect(done('a | b\n--- | :-:\n1 | 2\n\nend')).toEqual([
      { kind: 'table', head: ['a', 'b'], align: [null, 'center'], rows: [['1', '2']], open: false },
      paragraph('end'),
    ])
  })

  it('right after a sentence, and a sentence right after it', () => {
    expect(done(`Here:\n${HEAD}| a | 1 |\nend`)).toEqual([
      paragraph('Here:'),
      table([['a', '1']]),
      paragraph('end'),
    ])
  })

  it('what stands beyond the last name stays in the last column', () => {
    expect(done(`${HEAD}| a | 1 | 2 | 3 |`)).toEqual([table([['a', '1 | 2 | 3']])])
  })

  it('is one only with a line of dashes as long as its first', () => {
    expect(done('| a | b |\n| 1 | 2 |')).toEqual([paragraph('| a | b |\n| 1 | 2 |')])
    expect(done('| a | b |\n|---|')).toEqual([paragraph('| a | b |\n|---|')])
  })

  it('while written: a table once the dashes are complete, then row by whole row', () => {
    for (const names of ['| Na', '| Name | Size |', '| Name | Size |\n', '| Name | Size |\n|:--|-'])
      expect(writing(names), names).toEqual([paragraph('', true)])
    expect(writing('|x| is\nnever')).toEqual([paragraph('|x| is\nnever', true)])
    expect(writing(HEAD)).toEqual([table([], true)])
    expect(writing(`${HEAD}| a | 1`)).toEqual([table([], true)])
    expect(writing(`${HEAD}| a | 1 |\n| b`)).toEqual([table([['a', '1']], true)])
    expect(writing(`${HEAD}| a | 1 |\n\nPer`)).toEqual([
      table([['a', '1']]),
      paragraph('Per', true),
    ])
  })
})

describe('while it is being written', () => {
  it('a line that may still become anything is not shown yet', () => {
    for (const start of [
      '#',
      '## ',
      '-',
      '--',
      '* ',
      '1',
      '12.',
      '`',
      '```',
      '```ba',
      '~',
      '>',
      '> -',
      '|--',
    ])
      expect(writing(`text\n\n${start}`)[0], start).toEqual(
        paragraph('text', writing(`text\n\n${start}`).length === 1),
      )
    expect(writing('text\n#')).toEqual([paragraph('text', true)])
    expect(writing('')).toEqual([paragraph('', true)])
  })

  /** All but the last block never change again, whatever comes. */
  const standsStill = (source: string): void => {
    let before: readonly Block[] = []
    for (let end = 0; end <= source.length; end += 1) {
      const now = writing(source.slice(0, end))
      expect(now.length, JSON.stringify(source.slice(0, end))).toBeGreaterThanOrEqual(before.length)
      expect(now.slice(0, before.length), JSON.stringify(source.slice(0, end))).toEqual(before)
      before = now.slice(0, -1)
    }
    expect(done(source).slice(0, before.length)).toEqual(before)
  }

  it('every prefix of an answer parses, and a finished block never changes', () => {
    standsStill(FIXTURE)
  })

  it('nor does one of an answer made of any pieces', () => {
    const PIECES = [
      ...['a', 'b c', ' ', '  ', '\n', '\n', '\n\n', '#', '# ', '-', '- ', '* ', '1', '. ', '2) '],
      ...[
        '`',
        '```',
        '```\n',
        '~~~',
        '|',
        ' | ',
        '|--|--|\n',
        '---',
        '***',
        '> ',
        '>',
        '**',
        '_',
        '\t',
        '<br>',
      ],
    ]
    let seed = 7
    const next = (below: number): number => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % below
    }
    for (let run = 0; run < 400; run += 1)
      standsStill(Array.from({ length: 24 }, () => PIECES[next(PIECES.length)]).join(''))
  })
})

describe('a very long answer', () => {
  const N = 20_000
  it.each([
    ['an ordinary one', FIXTURE.repeat(200)],
    ['quotes in quotes', '>'.repeat(N)],
    ['lists in lists', Array.from({ length: 400 }, (_, i) => `${' '.repeat(i * 2)}- a`).join('\n')],
    ['one line of dashes', '- '.repeat(N)],
    ['pipes', `${'|'.repeat(N)}\n${'|-'.repeat(N)}\n`],
    ['headers without a table', 'a | b\n'.repeat(N)],
    ['blank lines', '\n'.repeat(N)],
    ['items', '- a\n'.repeat(N)],
    ['a long word after a fence', `\`\`\`${'a'.repeat(N)}\``],
    ['a long fence', `${'~'.repeat(N)}\``],
    ['spaces under a line', `a | b\n${' '.repeat(N)}-${' '.repeat(N)}x`],
    ['spaces', `# a${' '.repeat(N)}b`],
    ['hashes', `# a${' #'.repeat(N)}b`],
  ])('%s: soon done', (_name, source) => {
    const start = performance.now()
    done(source)
    writing(source)
    expect(performance.now() - start).toBeLessThan(1_500)
  })
})
