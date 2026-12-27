/** Nothing of a chat is written down: the app's sources name no store, no file, no log and no hub call. */
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CHAT_INSTRUCTIONS } from '../chat-instructions.js'

const DIR = fileURLToPath(new URL('..', import.meta.url))
const FORBIDDEN =
  /\b(logger|console|getItem|setItem|useKitHubStorage|useKitFiles|localStorage|sessionStorage|AsyncStorage|useCapQuery|useCapMutation|useCapClient|useKitKeepFrame\(|fetch)\b/

/** The app's own files, those of the markup included. */
const SOURCES = readdirSync(DIR, { recursive: true, encoding: 'utf8' }).filter(
  (name) => /\.tsx?$/.test(name) && !name.includes('__tests__'),
)
/** Whatever could load an address that an answer names, or draw what it wrote as a page. */
const LOADING =
  /\b(Image|ImageBackground|MediaViewer|KitRichText|WebView|XMLHttpRequest|dangerouslySetInnerHTML)\b/

describe('what an answer can make the app do', () => {
  it('nothing by itself: no source draws a picture or a page, and one alone opens an address', () => {
    for (const name of SOURCES)
      expect(readFileSync(`${DIR}/${name}`, 'utf8'), name).not.toMatch(LOADING)
    const opening = SOURCES.filter((name) =>
      readFileSync(`${DIR}/${name}`, 'utf8').includes('openURL'),
    )
    expect(opening.toSorted()).toEqual(['host-modules-ambient.ts', 'use-answer-pages.tsx'])
  })
})

describe('what the app keeps', () => {
  it('nothing: no source reaches a store, a log or the hub', () => {
    const sources = SOURCES
    expect(sources.length).toBeGreaterThan(10)
    for (const name of sources)
      expect(readFileSync(`${DIR}/${name}`, 'utf8'), name).not.toMatch(FORBIDDEN)
  })

  it('the per-person store is only a sign of who is there: one source names it', () => {
    const naming = SOURCES.filter((name) =>
      readFileSync(`${DIR}/${name}`, 'utf8').includes('useKitStorage'),
    )
    expect(naming.toSorted()).toEqual(['kit-parts.ts', 'use-person-gone.ts'])
  })

  it('the instructions are the same words for everybody', () => {
    expect(CHAT_INSTRUCTIONS).not.toMatch(/\{\{|\$\{/)
  })
})
