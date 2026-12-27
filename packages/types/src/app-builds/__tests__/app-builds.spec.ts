import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppEntrySchema } from '../../capabilities/app-source.cap.js'
import { readAppEntry } from '../app-builds.js'

const APP = 'dist/rn-app/demo'
const BETA = `${APP}/beta`

describe('readAppEntry: the builds a package holds', () => {
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'app-builds-'))
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '2.0.0' }))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function write(at: string, text: string): void {
    mkdirSync(dirname(join(dir, at)), { recursive: true })
    writeFileSync(join(dir, at), text)
  }
  function build(at: string, code: string, manifest?: object): void {
    write(`${at}/index.native.js`, code)
    write(`${at}/index.web.js`, code)
    if (manifest !== undefined) write(`${at}/build.json`, JSON.stringify(manifest))
  }
  const files = (at: string) => ({ native: `${at}/index.native.js`, web: `${at}/index.web.js` })
  const read = () => {
    const entry = readAppEntry(dir, APP, 25)
    if (entry !== null) expect(AppEntrySchema.parse(entry)).toEqual(entry)
    return entry
  }

  it('is null while nothing is built, or half of it', () => {
    expect(read()).toBeNull()
    write(`${APP}/index.native.js`, 'a')
    expect(read()).toBeNull()
  })

  it('a build made by hand is the stable one, named by the package and its bytes', () => {
    build(APP, 'a')
    const first = read()
    expect(first).toEqual({
      kind: 'rn-plugin',
      ...files(APP),
      hostApi: 25,
      version: expect.stringMatching(/^2\.0\.0\+[0-9a-f]{12}$/),
    })
    build(APP, 'b')
    expect(read()).not.toEqual(first)
  })

  it('what the build says of itself wins over what the addon says of its source', () => {
    build(APP, 'a', { hostApi: 24, nativeModules: ['react', 'react-native'] })
    expect(read()).toMatchObject({ hostApi: 24, nativeModules: ['react', 'react-native'] })
  })

  it('a published package holds both, each with its own version, host API and signature', () => {
    const signature = { keyId: 'k', value: 'v' }
    build(APP, 'a', { version: '1.0.0+a', hostApi: 24, nativeModules: ['react'] })
    build(BETA, 'b', { version: '2.0.0+b', hostApi: 26, nativeModules: ['react'], signature })
    expect(read()).toEqual({
      kind: 'rn-plugin',
      ...files(APP),
      version: '1.0.0+a',
      hostApi: 24,
      nativeModules: ['react'],
      beta: {
        ...files(BETA),
        version: '2.0.0+b',
        hostApi: 26,
        nativeModules: ['react'],
        signature,
      },
    })
  })

  it('a beta that became the stable build is not listed twice', () => {
    build(APP, 'b', { version: '2.0.0+b', hostApi: 26 })
    build(BETA, 'b', { version: '2.0.0+b', hostApi: 26 })
    expect(read()).not.toHaveProperty('beta')
  })

  it('an app never promoted has only its beta', () => {
    build(BETA, 'b', { version: '2.0.0+b', hostApi: 26 })
    expect(read()).toEqual({
      kind: 'rn-plugin',
      beta: { ...files(BETA), version: '2.0.0+b', hostApi: 26 },
    })
  })

  it('a manifest that cannot be read says which file it is', () => {
    build(APP, 'a', { hostApi: 'x' })
    expect(read).toThrow(`${APP}/build.json`)
  })
})
