/** A chat is written down in one place only, the files of its person: no other source names a store, a file or a log. */
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CHAT_INSTRUCTIONS } from '../chat-instructions.js'

const DIR = fileURLToPath(new URL('..', import.meta.url))
const FORBIDDEN =
  /\b(logger|console|getItem|setItem|useKitHubStorage|useKitFiles|localStorage|sessionStorage|AsyncStorage|useCapQuery|useCapMutation|useKitKeepFrame\(|fetch)\b/

/** The app's own files, those of the markup included. */
const SOURCES = readdirSync(DIR, { recursive: true, encoding: 'utf8' }).filter(
  (name) => /\.tsx?$/.test(name) && !name.includes('__tests__'),
)
/** Whatever could load an address that an answer names, or draw what it wrote as a page. */
const LOADING =
  /\b(Image|ImageBackground|MediaViewer|KitRichText|WebView|XMLHttpRequest|dangerouslySetInnerHTML)\b/

describe('what an answer can make the app do', () => {
  it('nothing by itself: no source draws a page or a picture an answer names, and an address opens from two: a link that was asked about, and the hub’s own list of services', () => {
    const drawing = SOURCES.filter((name) => LOADING.test(readFileSync(`${DIR}/${name}`, 'utf8')))
    expect(drawing.toSorted()).toEqual([
      'CameraPictures.tsx',
      'PhotoView.tsx',
      'host-modules-ambient.ts',
      'own/ServiceMark.tsx',
    ])
    const opening = SOURCES.filter((name) =>
      readFileSync(`${DIR}/${name}`, 'utf8').includes('openURL'),
    )
    expect(opening.toSorted()).toEqual([
      'host-modules-ambient.ts',
      'own/use-open-site.ts',
      'use-answer-pages.tsx',
    ])
    const sites = SOURCES.filter((name) =>
      readFileSync(`${DIR}/${name}`, 'utf8').includes('useOpenSite()'),
    )
    expect(sites.toSorted()).toEqual([
      'own/AccountPage.tsx',
      'own/KeyPage.tsx',
      'own/use-open-site.ts',
    ])
  })

  it('the mark of a service is one of a closed list, whatever the hub calls it', () => {
    const drawn = readFileSync(`${DIR}/own/ServiceMark.tsx`, 'utf8')
    expect(drawn.match(/<Image\b/g)).toHaveLength(1)
    expect(drawn).toContain('!MARKS.has(service)')
    expect(drawn).toContain('/api/addon-assets/ai/assets/providers/${service}.svg')
  })

  it('the pictures of the cameras are the hub’s own links, never an address of an answer', () => {
    const drawn = readFileSync(`${DIR}/CameraPictures.tsx`, 'utf8')
    expect(drawn.match(/<Image\b/g)).toHaveLength(1)
    expect(drawn).toContain('source={{ uri: url }}')
    expect(drawn).toContain("const url = state?.kind === 'ready' ? state.link.url : null")
    expect(drawn).not.toMatch(/<(ImageBackground|MediaViewer|KitRichText|WebView)\b/)
    const using = SOURCES.filter((name) =>
      readFileSync(`${DIR}/${name}`, 'utf8').includes('CameraPictures.js'),
    )
    expect(using).toEqual(['HomeResults.tsx'])
  })
})

describe('the photos of the person', () => {
  it('are drawn from where the kit says this phone has them, and nowhere else', () => {
    const drawn = readFileSync(`${DIR}/PhotoView.tsx`, 'utf8')
    expect(drawn.match(/<Image\b/g)).toHaveLength(1)
    expect(drawn).toContain('source={{ uri }}')
    expect(drawn).toContain("const uri = place?.state === 'here' ? place.uri : null")
  })

  it('one source reaches for them, by the name of the kit', () => {
    const naming = (word: string): string[] =>
      SOURCES.filter((name) => readFileSync(`${DIR}/${name}`, 'utf8').includes(word)).toSorted()
    expect(naming("'useKitImages'")).toEqual(['kit-parts.ts'])
    expect(naming('useKitPhotos()')).toEqual(['use-chat-session.ts'])
  })
})

describe('what the app keeps', () => {
  it('its chats, in the files of the person, where the viewer deletes those with them', () => {
    const naming = (word: string): string[] =>
      SOURCES.filter((name) => readFileSync(`${DIR}/${name}`, 'utf8').includes(word)).toSorted()
    expect(naming('useKitFiles')).toEqual(['kit-parts.ts', 'use-past-chats.ts'])
    expect(naming('logger')).toEqual(['use-past-chats.ts'])
    const keeping = readFileSync(`${DIR}/use-past-chats.ts`, 'utf8')
    // A file's name and a reason (`StoreTrouble`), how many photos were not kept, and nothing else.
    expect(keeping.match(/logger\b.*/g)).toEqual([
      "logger } from '@dominevo/viewer-kit'",
      "logger.warn('chat', 'a kept chat', trouble),",
      "logger.warn('chat', 'photos of a chat were not kept', { count }),",
    ])
    expect(keeping).toContain('PAST?.useKitFiles')
  })

  it('nothing else: no other source reaches a store or a log', () => {
    const sources = SOURCES.filter(
      (name) => name !== 'use-past-chats.ts' && name !== 'kit-parts.ts',
    )
    expect(sources.length).toBeGreaterThan(10)
    for (const name of sources)
      expect(readFileSync(`${DIR}/${name}`, 'utf8'), name).not.toMatch(FORBIDDEN)
  })

  it('four sources ask the hub something themselves: the words of the chat, the switches of its cards, the links to the pictures and the own accounts', () => {
    const asking = SOURCES.filter((name) =>
      readFileSync(`${DIR}/${name}`, 'utf8').includes('useCapClient'),
    )
    expect(asking.toSorted()).toEqual([
      'own/use-own-hub.ts',
      'use-camera-pictures.ts',
      'use-home-reader.ts',
      'use-home-switches.ts',
    ])
    const pictures = readFileSync(`${DIR}/use-camera-pictures.ts`, 'utf8')
    expect(pictures.match(/hub\./g)).toHaveLength(1)
    expect(pictures).toMatch(/hub\.query\(\s*'snapshot',\s*'getSnapshotLinks',/)
    const source = readFileSync(`${DIR}/use-home-reader.ts`, 'utf8')
    const calls = [...source.matchAll(/hub\.\w+\(\s*\w+,\s*'(\w+)'/g)].map(([, method]) => method)
    expect(calls).toEqual([
      'answerHomeConsent',
      'getChatLooks',
      'getHomeConsent',
      'answer',
      'getAvailability',
      'getHomeConsent',
      'getChoices',
      'setChoice',
    ])
    expect(source.match(/hub\./g)).toHaveLength(8)
    expect(source).toContain("const CAP = 'aiAssist'")
    expect(source).toContain("const CHANGE_CAP = 'homeChange'")
    const switches = readFileSync(`${DIR}/use-home-switches.ts`, 'utf8')
    const acts = [...switches.matchAll(/hub\.(\w+)\(\s*'(\w+)',\s*'(\w+)'/g)]
    expect(acts.map(([, , cap, method]) => `${cap}.${method}`)).toEqual([
      'deviceManager.getDeviceStatusAggregateBatch',
      'switch.setState',
    ])
    expect(switches.match(/hub\./g)).toHaveLength(2)
  })

  it('a key goes only into the three calls that need it, each a write: what is read may be logged', () => {
    const source = readFileSync(`${DIR}/own/use-own-hub.ts`, 'utf8')
    const calls = [...source.matchAll(/hub\.(\w+)\(CAP, '(\w+)', (\{[^}]*\})/g)]
    expect(calls).toHaveLength(source.match(/hub\./g)?.length ?? 0)
    expect(calls.map(([, kind, method]) => `${kind} ${method}`)).toEqual([
      'query getOwnAccounts',
      'mutate testOwnKey',
      'mutate addOwnAccount',
      'mutate changeOwnKey',
      'mutate updateOwnAccount',
      'mutate updateOwnAccount',
      'mutate retryOwnAccount',
      'mutate removeOwnAccount',
      'mutate setOwnFirst',
    ])
    const carrying = calls.flatMap(([, , method, input = '']) =>
      /\bkey\b|\.\.\.account/.test(input) ? [method] : [],
    )
    expect(carrying).toEqual(['testOwnKey', 'addOwnAccount', 'changeOwnKey'])
    // Held by the pages that type it, in their own state.
    const holding = SOURCES.filter((name) =>
      readFileSync(`${DIR}/${name}`, 'utf8').includes('setKey'),
    )
    expect(holding.toSorted()).toEqual(['own/AccountPage.tsx', 'own/AddAccount.tsx'])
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
