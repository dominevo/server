// @vitest-environment jsdom
/** The answers as they are drawn, in the mounted app: what each piece shows, says and does, and what never happens. */
import { act, cleanup, fireEvent, type RenderResult, render, within } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatApp from '../index.js'
import { FIXTURE } from '../markup/__tests__/fixture.js'
import { bump, host, reactNative, resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

let view: RenderResult
const all = (id: string): readonly HTMLElement[] => view.queryAllByTestId(id)
const at = (id: string, index = 0): HTMLElement => {
  const found = all(id)[index]
  if (found === undefined) throw new Error(`no ${id} ${index}`)
  return found
}
const words = (id: string): readonly (string | null)[] => all(id).map((node) => node.textContent)
const press = (id: string, index = 0): void => void fireEvent.click(at(id, index))
const settle = (change: () => void = () => undefined): Promise<void> =>
  act(async () => {
    change()
    await Promise.resolve()
    await Promise.resolve()
  })
const ask = (): void => {
  view = render(createElement(ChatApp))
  fireEvent.change(at('chat-input'), { target: { value: 'ciao' } })
  press('chat-send')
}
const answered = async (text: string): Promise<void> => {
  ask()
  await settle(() => host.engine.finish(text))
}
/** The answer so far, once its drawing is due. */
const writes = (text: string): void => {
  act(() => host.engine.write(text))
  act(() => vi.advanceTimersByTime(100))
}

const NARROW = `| Formato | Una foto |\n|---|---|\n| JPEG | 4 MB |\n| RAW | 25 MB |`
const WIDE = `| Pianta | Luce | Acqua | Altezza | Fioritura | Nota |
|---|---|---|---|---|---|
| Lavanda | Pieno sole | 1 volta | 60 cm | Giugno e luglio | Teme i ristagni |
| Felce | Ombra | 3 volte | 80 cm | | Ama l'umidità |`

beforeEach(() => {
  resetHost()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('an answer in Markdown', () => {
  it('is drawn without its signs, and copied with them', async () => {
    await answered(FIXTURE)
    const answer = at('chat-answer-text')
    expect(answer.textContent).toContain('Servono circa tre ore, quasi tutte di riposo. Quattro')
    expect(answer.textContent).not.toMatch(/\*\*|~~|```|\|--|##/)
    expect(words('markup-quote')).toEqual([
      'Se la crosta scurisce troppo,\ncopri con un foglio di alluminio.',
    ])
    fireEvent.contextMenu(answer)
    press('action-copy')
    await settle()
    expect(host.copied).toEqual([FIXTURE])
  })

  it('names its headings as headings, once each', async () => {
    await answered(FIXTURE)
    const headings = [...at('chat-answer-text').querySelectorAll('[data-role=header]')]
    expect(headings.map((node) => node.textContent)).toEqual([
      'Pane semplice',
      'Ingredienti',
      'Passi',
    ])
  })

  it('numbers its steps and marks the others, one mark inside the other', async () => {
    await answered('- a\n  - b\n\n3. c\n4. d')
    expect(at('chat-answer-text').textContent).toBe('•a◦b3.c4.d')
  })

  it('HTML and pictures stay the words they are', async () => {
    const text =
      'a <img src="https://example.org/x.png"> <b>b</b>\n\n![gatto](https://example.org/c.png)'
    await answered(text)
    expect(at('chat-answer-text').textContent).toBe(text.replace('\n\n', ''))
    expect(at('chat-answer-text').querySelectorAll('img, b, a')).toHaveLength(0)
    expect(host.addresses).toEqual([])
  })

  it('a screen reader goes block by block, and each has the actions of the answer', async () => {
    await answered('uno\n\ndue')
    expect(at('chat-answer-text').getAttribute('data-accessible')).toBe('false')
    const blocks = [...at('chat-answer-text').querySelectorAll('[data-actions]')]
    expect(blocks.map((node) => node.getAttribute('data-actions'))).toEqual([
      'copy redo',
      'copy redo',
    ])
    fireEvent.doubleClick(blocks[1] ?? at('no such block'))
    await settle()
    expect(host.copied).toEqual(['uno\n\ndue'])
  })
})

describe('code', () => {
  const CODE = 'for f in *.jpg; do\n  mv "$f" b\ndone'

  it('has its language and Copy above it; Copy takes the code alone', async () => {
    await answered(`Così:\n\`\`\`bash\n${CODE}\n\`\`\`\nFine.`)
    expect(at('markup-code').textContent).toBe(`bashCopia${CODE}`)
    press('markup-code-copy')
    await settle()
    expect(host.copied).toEqual([CODE])
    expect(within(at('markup-code')).getByLabelText(/^Codice, bash/)).toBeTruthy()
  })

  it('says when it could not be copied', async () => {
    host.copyFails = true
    await answered('```\na\n```')
    press('markup-code-copy')
    await settle()
    expect(host.notices).toEqual(['Non è stato possibile copiare'])
  })

  it('cannot be copied while it is being written', () => {
    vi.useFakeTimers()
    ask()
    writes('```bash\nfor f in')
    expect(all('markup-code')).toHaveLength(1)
    expect(all('markup-code-copy')).toHaveLength(0)
    writes('```bash\nfor f in\n```\n\nE poi')
    expect(all('markup-code-copy')).toHaveLength(1)
  })

  it('a fence of any other name is code too', async () => {
    await answered('```view\n{"a":1}\n```')
    expect(at('markup-code').textContent).toBe('viewCopia{"a":1}')
  })
})

describe('a table', () => {
  it('narrow: a grid with its numbers to the right, and nothing to open', async () => {
    await answered(NARROW)
    expect(words('markup-table-row')).toEqual(['JPEG4 MB', 'RAW25 MB'])
    expect(all('markup-table-scroll')).toHaveLength(0)
    expect(all('markup-table-open')).toHaveLength(0)
    const sides = [...at('markup-table-row').querySelectorAll('span')].map((cell) =>
      cell.getAttribute('data-text-align'),
    )
    expect(sides).toEqual(['left', 'right'])
  })

  it('is read a row at a time, each value with its column', async () => {
    await answered(NARROW)
    expect(at('markup-table-row', 1).getAttribute('aria-label')).toBe(
      'Formato: RAW, Una foto: 25 MB',
    )
    expect(at('markup-table-row', 1).getAttribute('data-accessible')).toBe('true')
  })

  it('a row with a link is read cell by cell, or nobody could reach the link', async () => {
    await answered('| a | b |\n|---|---|\n| x | [y](https://example.org) |')
    expect(at('markup-table-row').getAttribute('data-accessible')).toBe('false')
  })

  it('wide: it scrolls sideways and opens on the whole screen', async () => {
    await answered(WIDE)
    expect(all('markup-table-scroll')).toHaveLength(1)
    expect(words('markup-table-open')).toEqual(['Apri la tabella'])
    press('markup-table-open')
    expect(view.container.querySelector('h1')?.textContent).toBe('Tabella')
    expect(words('chat-table-row')).toEqual([
      'LavandaPieno sole · 1 volta · 60 cmGiugno e luglio · Teme i ristagni',
      "FelceOmbra · 3 volte · 80 cmAma l'umidità",
    ])
    expect(at('chat-scroll').closest('[aria-hidden=true]')).not.toBeNull()
  })

  it('opened: found by any word, copied whole, and Back returns to the chat', async () => {
    await answered(WIDE)
    press('markup-table-open')
    const search = (value: string): void =>
      void fireEvent.change(at('chat-table-search'), { target: { value } })
    search('UMIDITA')
    expect(all('chat-table-row')).toHaveLength(1)
    search('cactus')
    expect(all('chat-table-row')).toHaveLength(0)
    expect(at('chat-table').textContent).toContain('Nessuna riga trovata')
    press('action-copy-table')
    await settle()
    expect(host.copied[0]?.split('\n')).toHaveLength(3)
    expect(host.copied[0]).toContain('Pianta\tLuce\tAcqua')
    act(() => expect(host.back?.()).toBe(true))
    expect(all('chat-table')).toHaveLength(0)
    expect(host.back).toBeNull()
    expect(view.container.querySelector('h1')?.textContent).toBe('Chat')
  })

  it('cannot be opened while it is being written', () => {
    vi.useFakeTimers()
    ask()
    writes(`${WIDE}\n`)
    expect(all('markup-table')).toHaveLength(1)
    expect(all('markup-table-open')).toHaveLength(0)
  })

  it('opened, it goes with its chat when somebody else signs in', async () => {
    await answered(WIDE)
    press('markup-table-open')
    host.person = 'bruno'
    await settle(bump)
    expect(all('chat-table')).toHaveLength(0)
    expect(view.container.textContent).not.toContain('Lavanda')
  })
})

describe('a link', () => {
  const HREF = 'https://example.org/guide/formati?x=1'
  const LINK = `Leggi la [guida di example.com](${HREF}).`

  it('shows where it really goes, and opens only when told', async () => {
    await answered(LINK)
    expect(all('chat-link')).toHaveLength(0)
    press('markup-link')
    expect(at('chat-link').textContent).toContain('Aprire questo link?')
    expect(words('chat-link-host')).toEqual(['example.org'])
    expect(words('chat-link-address')).toEqual([HREF])
    expect(host.addresses).toEqual([])
    press('chat-link-open')
    await settle()
    expect(host.addresses).toEqual([HREF])
    expect(all('chat-link')).toHaveLength(0)
  })

  it('its address can be copied instead', async () => {
    await answered(LINK)
    press('markup-link')
    press('chat-link-copy')
    await settle()
    expect(host.copied).toEqual([HREF])
    expect(host.addresses).toEqual([])
    expect(all('chat-link')).toHaveLength(0)
  })

  it.each(['web', 'ios'])('says when nothing opens it (%s)', async (os) => {
    reactNative.Platform.OS = os
    host.openFails = true
    await answered(LINK)
    press('markup-link')
    press('chat-link-open')
    await settle()
    await settle()
    expect(host.notices).toEqual(['Non è stato possibile aprire il link'])
  })

  it('a keyboard opens the sheet too', async () => {
    await answered(LINK)
    expect(at('markup-link').getAttribute('data-role')).toBe('link')
    fireEvent.keyDown(at('markup-link'), { key: 'Enter' })
    expect(all('chat-link')).toHaveLength(1)
  })

  it('an address of any other kind is no link', async () => {
    await answered(
      '[a](javascript:alert(1)) [b](file:///etc/hosts) [c](dominevo://x) [d](data:text/html,x)',
    )
    expect(at('chat-answer-text').textContent).toContain('[b](file:///etc/hosts)')
    expect(all('markup-link')).toHaveLength(0)
  })
})

it('a link of the opened table opens its sheet too', async () => {
  const rows = '| 1 | 2 | 3 | 4 | [y](https://example.org/y) |'
  await answered(
    `| aaaaaaaa | bbbbbbbb | cccccccc | dddddddd | eeeeeeee |\n|--|--|--|--|--|\n${rows}`,
  )
  press('markup-table-open')
  expect(words('chat-table-row')).toEqual(['12 · 3 · 4y'])
  // Read piece by piece, or nobody could reach the link.
  expect(at('chat-table-row').getAttribute('data-accessible')).toBe('false')
  fireEvent.click(within(at('chat-table')).getByTestId('markup-link'))
  expect(words('chat-link-address')).toEqual(['https://example.org/y'])
})

describe('while it is being written', () => {
  it('a finished block is not drawn again, however long the answer grows', () => {
    vi.useFakeTimers()
    ask()
    const done = '```bash\na\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n'
    writes(`${done}Poi`)
    const before = { ...host.drawn }
    for (let count = 1; count <= 20; count += 1) writes(`${done}Poi${' ancora'.repeat(count)}`)
    expect(at('chat-answer-text').textContent).toContain('Poi ancora ancora')
    expect(host.drawn['markup-code']).toBe(before['markup-code'])
    expect(host.drawn['markup-table']).toBe(before['markup-table'])
  })

  it('is drawn at most ten times a second, and whole at once when it ends', async () => {
    vi.useFakeTimers()
    ask()
    writes('a')
    const seen = new Set<string | null>()
    for (let count = 0; count < 100; count += 1) {
      act(() => {
        host.engine.write(`a${'b'.repeat(count)}`)
        vi.advanceTimersByTime(10)
      })
      seen.add(at('chat-answer-text').textContent)
    }
    expect(seen.size).toBeGreaterThan(5)
    expect(seen.size).toBeLessThanOrEqual(11)
    await settle(() => host.engine.finish('fine'))
    expect(words('chat-answer-text')).toEqual(['fine'])
  })

  it('no sign of Markdown shows itself before it is decided', () => {
    vi.useFakeTimers()
    ask()
    for (const part of ['Un **gras', 'Un **grassetto*', 'a\n\n``', 'a\n\n| b | c |', 'a\n\n#']) {
      writes(part)
      expect(at('chat-answer-text').textContent, part).not.toMatch(/[*`|#]/)
    }
  })
})
