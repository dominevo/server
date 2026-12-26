/**
 * A message that carries a list (planning#1614), through the provider's real send with every real
 * adapter: what leaves for the service is read from the request, or from the mail.
 */
import {
  BLOCKS_TEXT_SPEC_MORE,
  NASTY,
  list,
  messageOf,
  sendBlocks,
  textSentTo,
} from './support/blocks-world.js'
import { describe, expect, it } from 'vitest'

const SECTIONS = [
  { title: 'Done', rows: [{ title: 'Database', value: '02:00' }, { title: 'Photos' }] },
  {
    title: 'Failed',
    count: 1,
    rows: [{ title: 'Archive', detail: 'Disk full', value: '03:10', tone: 'danger' as const }],
  },
]
/** What a message in html reads as: Telegram counts this, "after entities parsing". */
const shown = (text: string): string =>
  text
    .replace(/<[^>]+>/g, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
const manyRows = (count: number, title = (i: number): string => `Copy ${i + 1}`) =>
  Array.from({ length: count }, (_, i) => ({ title: title(i), value: 'done' }))

describe('a list says itself in the format of each destination', () => {
  const inOrder = (open: string, close: string): string =>
    `${open}Done${close}\n• Database · 02:00\n• Photos\n\n` +
    `${open}Failed (1)${close}\n• Archive · Disk full · 03:10`

  it.each([
    ['telegram', inOrder('<b>', '</b>')],
    ['discord', inOrder('**', '**')],
    ['whatsapp', inOrder('*', '*')],
    ['pushover', inOrder('', '')],
    ['ntfy', inOrder('', '')],
    ['gotify', inOrder('', '')],
    ['zentik', inOrder('', '')],
    ['webhook', inOrder('', '')],
  ])('%s', async (kind, expected) => {
    expect(await textSentTo(kind, messageOf(SECTIONS))).toBe(expected)
  })

  it.each([
    'pushover',
    'ntfy',
    'gotify',
  ])('%s is not told the plain text is markup', async (kind) => {
    const { request, renderedAs } = await sendBlocks(kind, messageOf(SECTIONS))
    expect(renderedAs?.format).toBe('text')
    expect(JSON.stringify(request)).not.toMatch(/"html"|"markdown":true|text\/markdown/)
  })

  it('the webhook gets the blocks as data too, and beside a body its sender wrote', async () => {
    const { request } = await sendBlocks('webhook', messageOf(SECTIONS))
    expect(request).toMatchObject({ body: { value: { blocks: [list(SECTIONS)] } } })
    const own = await sendBlocks('webhook', { ...messageOf(SECTIONS, 'own'), body: 'Look *here*' })
    expect(own.request).toMatchObject({
      body: { value: { body: 'Look *here*', blocks: [list(SECTIONS)] } },
    })
  })

  it('email: a table in the html part, the whole list in the order it was sent in the text part', async () => {
    const { mail } = await sendBlocks('email', messageOf(SECTIONS))
    expect(mail?.text).toBe(inOrder('', ''))
    expect(mail?.html).toMatch(/<table[^>]*>.*<\/table>/)
    expect(mail?.html?.match(/<tr>/g)).toHaveLength(5)
    expect(mail?.html).toMatch(/<th [^>]*>Failed \(1\)<\/th>/)
    expect(mail?.html).toMatch(/Archive<br><small>Disk full<\/small><\/td><td [^>]*>03:10<\/td>/)
    // Inline styles alone, nothing fetched, and no ground or ink that one of the two themes would hide.
    expect(mail?.html).not.toMatch(/<style|class=|<img|src=|url\(|background/)
  })
})

describe('a body its sender wrote is sent unchanged', () => {
  it.each([
    'telegram',
    'discord',
    'whatsapp',
    'pushover',
    'ntfy',
    'gotify',
    'zentik',
    'email',
  ])('%s', async (kind) => {
    const text = await textSentTo(kind, { ...messageOf(SECTIONS, 'own'), body: 'Look at 2 jobs' })
    expect(text).toBe('Look at 2 jobs')
  })
})

describe('row text from outside is escaped', () => {
  const nasty = messageOf([{ title: NASTY, rows: [{ title: NASTY, detail: NASTY, value: NASTY }] }])
  const plain = 'x < & _u_ *b* `c` [l](u) ~s~ end'

  it.each([
    ['telegram', 'x &lt; &amp; _u_ *b* `c` [l](u) ~s~ end', '<b>', '</b>'],
    ['discord', 'x \\< & \\_u\\_ \\*b\\* \\`c\\` \\[l\\](u) \\~s\\~ end', '**', '**'],
    [
      'whatsapp',
      'x < & \u02CDu\u02CD \u2217b\u2217 \u02CBc\u02CB [l](u) \u223Cs\u223C end',
      '*',
      '*',
    ],
    ['pushover', plain, '', ''],
    ['ntfy', plain, '', ''],
    ['gotify', plain, '', ''],
    ['zentik', plain, '', ''],
    ['webhook', plain, '', ''],
  ])('%s', async (kind, said, open, close) => {
    expect(await textSentTo(kind, nasty)).toBe(
      `${open}${said}${close}\n• ${said} · ${said} · ${said}`,
    )
  })

  it('email', async () => {
    const { mail } = await sendBlocks('email', nasty)
    expect(mail?.html).toContain('>x &lt; &amp; _u_ *b* `c` [l](u) ~s~ end</th>')
    expect(mail?.html).not.toMatch(/x < |& _/)
    expect(mail?.text).toBe(`${plain}\n• ${plain} · ${plain} · ${plain}`)
  })
})

describe('a list too long is cut at a whole row, by the limit of the destination', () => {
  const COUNT = 4000
  const HEADED = [{ title: 'Jobs', rows: manyRows(COUNT, (i) => `Copy <${i + 1}> & *more*`) }]
  const size = (text: string, unit: 'characters' | 'bytes' | 'shown'): number =>
    unit === 'bytes'
      ? Buffer.byteLength(text, 'utf8')
      : (unit === 'shown' ? shown(text) : text).length

  it.each([
    ['telegram', 4096, 'shown', /^• Copy &lt;\d+&gt; &amp; \*more\* · done$/],
    ['discord', 2000, 'characters', /^• Copy \\<\d+\\> & \\\*more\\\* · done$/],
    ['whatsapp', 4096, 'characters', /^• Copy <\d+> & \u2217more\u2217 · done$/],
    ['pushover', 1024, 'characters', /^• Copy <\d+> & \*more\* · done$/],
    ['ntfy', 4096, 'bytes', /^• Copy <\d+> & \*more\* · done$/],
    ['gotify', 4096, 'characters', /^• Copy <\d+> & \*more\* · done$/],
    ['zentik', 4_000, 'characters', /^• Copy <\d+> & \*more\* · done$/],
  ] as const)('%s, %i %s', async (kind, max, unit, whole) => {
    const message = messageOf(HEADED)
    const text = await textSentTo(kind, message)
    const [, ...rows] = text.split('\n')
    const closing = rows.pop()
    for (const row of rows) expect(row).toMatch(whole)
    expect(closing).toBe(BLOCKS_TEXT_SPEC_MORE.replace('{{count}}', String(COUNT - rows.length)))
    expect(size(text, unit)).toBeLessThanOrEqual(max)
    // The most rows that fit: one more would not.
    expect(size(text, unit) + size(`\n${rows.at(-1) ?? ''}`, unit) + 1).toBeGreaterThan(max)
    expect((await sendBlocks(kind, message)).renderedAs?.truncated).toBe(true)
  })

  it.each([
    ['telegram', 4096],
    ['whatsapp', 4096],
  ])('%s counts the title and the link it writes in the same text', async (kind, max) => {
    const text = await textSentTo(kind, {
      ...messageOf(HEADED),
      title: 'Night & day',
      clickUrl: 'https://example.com/?a=1&b=2',
    })
    expect(text).toContain('example.com')
    const { length } = kind === 'telegram' ? shown(text) : text
    expect(length).toBeLessThanOrEqual(max)
    expect(length).toBeGreaterThan(max - 80)
  })

  it('telegram counts a long link once, as the text somebody reads', async () => {
    const clickUrl = `https://example.com/?a=1&b=${'x'.repeat(490)}`
    const text = await textSentTo('telegram', {
      ...messageOf(HEADED),
      title: 'Night & day',
      clickUrl,
      attachments: [{ mediaType: 'image', url: 'https://example.com/a.jpg' }],
    })
    const seen = shown(text)
    expect(seen).toContain('• Copy <1> & *more* · done')
    expect(seen.endsWith(clickUrl)).toBe(true)
    expect(seen.length).toBeLessThanOrEqual(1024)
    expect(text.match(/^• /gm)?.length).toBeGreaterThan(8)
  })

  it('one row that is itself cut is reported as cut', async () => {
    const message = messageOf([{ rows: [{ title: 'x '.repeat(900) }] }])
    expect((await sendBlocks('pushover', message)).renderedAs?.truncated).toBe(true)
    expect((await sendBlocks('gotify', message)).renderedAs?.truncated).toBe(false)
  })

  it.each(['telegram', 'whatsapp'])('%s: a caption holds 1024', async (kind) => {
    const text = await textSentTo(kind, {
      ...messageOf(HEADED),
      title: 'Night',
      attachments: [{ mediaType: 'image', url: 'https://example.com/a.jpg' }],
    })
    const { length } = kind === 'telegram' ? shown(text) : text
    expect(length).toBeLessThanOrEqual(1024)
    expect(length).toBeGreaterThan(900)
  })

  it('email cuts each part by its own weight, and the table is still closed', async () => {
    const { mail } = await sendBlocks('email', messageOf(HEADED))
    const said = mail?.text.split('\n').filter((line) => line.startsWith('•')).length ?? 0
    expect(mail?.text).toMatch(new RegExp(`\n…and ${COUNT - said} more$`))
    expect(mail?.text.length).toBeLessThanOrEqual(100_000)
    const rows = mail?.html?.match(/<tr><td style/g)?.length ?? 0
    // The table weighs more a row, so it holds fewer; the text part is not cut for it.
    expect(rows).toBeLessThan(said)
    expect(mail?.html).toContain(`…and ${COUNT - rows} more</td></tr></table>`)
  })

  const failed = (title: string) => ({ title, value: 'full', tone: 'danger' as const })
  const late = { title: 'Late', value: 'soon', tone: 'warning' as const }
  /** Two sections with an urgent row among harmless ones, both past what any limit holds. */
  const MIXED = [
    { title: 'Nightly', rows: [...manyRows(3000), late, ...manyRows(3000)] },
    { title: 'Weekly', rows: [...manyRows(3000), failed('Archive'), failed('Mirror')] },
  ]

  it.each([
    ['telegram', '<b>', '</b>'],
    ['discord', '**', '**'],
    ['whatsapp', '*', '*'],
    ['pushover', '', ''],
    ['ntfy', '', ''],
    ['gotify', '', ''],
    ['zentik', '', ''],
  ])('%s: a cut shows every failed or urgent row first, under its own title', async (kind, open, close) => {
    const text = await textSentTo(kind, messageOf(MIXED))
    expect(text.split('\n').slice(0, 9)).toEqual([
      `${open}Nightly${close}`,
      '• Late · soon',
      '',
      `${open}Weekly${close}`,
      '• Archive · full',
      '• Mirror · full',
      '',
      `${open}Nightly${close}`,
      '• Copy 1 · done',
    ])
  })

  it('email does the same in both parts', async () => {
    const { mail } = await sendBlocks('email', messageOf(MIXED))
    expect(mail?.text.split('\n').slice(0, 6)).toEqual([
      'Nightly',
      '• Late · soon',
      '',
      'Weekly',
      '• Archive · full',
      '• Mirror · full',
    ])
    const order = [...(mail?.html ?? '').matchAll(/Nightly|Weekly|Late|Archive|Mirror|Copy 1</g)]
    expect(order.slice(0, 7).map(([word]) => word)).toEqual([
      'Nightly',
      'Late',
      'Weekly',
      'Archive',
      'Mirror',
      'Nightly',
      'Copy 1<',
    ])
  })

  it.each([
    'telegram',
    'discord',
    'whatsapp',
    'pushover',
    'ntfy',
  ])('%s: one row longer than the limit is said as far as it goes, its marks whole', async (kind) => {
    const text = await textSentTo(
      kind,
      messageOf([
        {
          title: 'Failed',
          rows: [
            { title: '& * '.repeat(490), detail: '_ < '.repeat(490), value: 'x'.repeat(1990) },
            { title: 'B' },
          ],
        },
      ]),
    )
    expect(text).toContain('Failed')
    expect(text).toMatch(/…\n…and 1 more$/)
    expect(text).not.toMatch(/&(?!amp;|lt;)\w|\\…/)
    expect(
      size(text, kind === 'ntfy' ? 'bytes' : kind === 'telegram' ? 'shown' : 'characters'),
    ).toBeLessThanOrEqual(4096)
  })
})
