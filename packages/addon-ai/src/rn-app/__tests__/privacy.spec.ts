/** Nothing of a chat is written down: the app's sources name no store, no file, no log and no hub call. */
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CHAT_INSTRUCTIONS } from '../chat-instructions.js'

const DIR = fileURLToPath(new URL('..', import.meta.url))
const FORBIDDEN =
  /\b(logger|console|getItem|setItem|useKitHubStorage|useKitFiles|localStorage|sessionStorage|AsyncStorage|useCapQuery|useCapMutation|useCapClient|useKitKeepFrame\(|fetch)\b/

describe('what the app keeps', () => {
  it('nothing: no source reaches a store, a log or the hub', () => {
    const sources = readdirSync(DIR).filter((name) => /\.tsx?$/.test(name))
    expect(sources.length).toBeGreaterThan(10)
    for (const name of sources)
      expect(readFileSync(`${DIR}/${name}`, 'utf8'), name).not.toMatch(FORBIDDEN)
  })

  it('the per-person store is only a sign of who is there: one source names it', () => {
    const naming = readdirSync(DIR)
      .filter((name) => /\.tsx?$/.test(name))
      .filter((name) => readFileSync(`${DIR}/${name}`, 'utf8').includes('useKitStorage'))
    expect(naming.sort()).toEqual(['kit-parts.ts', 'use-person-gone.ts'])
  })

  it('the instructions are the same words for everybody', () => {
    expect(CHAT_INSTRUCTIONS).not.toMatch(/\{\{|\$\{/)
  })
})
