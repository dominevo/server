import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  NO_UPDATE_HEADERS,
  answerManifest,
  expoSignatureHeader,
  parseSlot,
  resolveNativeAsset,
} from '../expo-updates-response'

const BOUNDARY = 'bTEST'

function stage(root: string, platform: string, runtime: string, sig: string, key: string): string {
  const dir = path.join(root, platform)
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true })
  // Deliberately odd spacing: the bytes must come back untouched.
  const manifest = `{ "id":"${platform}-id","runtimeVersion":"${runtime}",
  "launchAsset":{"key":"${key}","contentType":"application/javascript","hash":"h"},
  "assets":[{"key":"img-${platform}","contentType":"image/png"}] }`
  fs.writeFileSync(path.join(dir, 'manifest.json'), manifest)
  fs.writeFileSync(path.join(dir, 'manifest.sig'), `${sig}\n`)
  fs.writeFileSync(path.join(dir, 'assets', key), `bundle-${platform}`)
  fs.writeFileSync(path.join(dir, 'assets', `img-${platform}`), 'png')
  return manifest
}

describe('expo updates response', () => {
  let root: string
  let iosManifest: string
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'native-'))
    iosManifest = stage(root, 'ios', '0.1.11', 'SIG-IOS==', 'launch-ios')
    stage(root, 'android', '0.1.11', 'SIG-ANDROID==', 'launch-android')
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  it('serves a multipart manifest part: verbatim bytes + the pre-signed signature', () => {
    const out = answerManifest(root, { platformHeader: 'ios', runtimeHeader: '0.1.11' }, BOUNDARY)
    if (out.kind !== 'update') throw new Error('expected an update')
    expect(out.headers['content-type']).toBe(`multipart/mixed; boundary=${BOUNDARY}`)
    expect(out.headers['expo-protocol-version']).toBe('1')
    expect(out.headers['expo-sfv-version']).toBe('0')
    expect(out.headers['cache-control']).toBe('private, max-age=0')
    const text = out.body.toString('utf8')
    expect(text.startsWith(`--${BOUNDARY}\r\n`)).toBe(true)
    expect(text.endsWith(`\r\n--${BOUNDARY}--\r\n`)).toBe(true)
    expect(text).toContain('content-disposition: form-data; name="manifest"')
    expect(text).toContain('expo-signature: sig="SIG-IOS==", keyid="main", alg="rsa-v1_5-sha256"')
    expect(text).toContain(`\r\n\r\n${iosManifest}\r\n--${BOUNDARY}--`)
    expect(expoSignatureHeader('x')).toBe('sig="x", keyid="main", alg="rsa-v1_5-sha256"')
  })

  it('picks the bundle of the requested platform', () => {
    const out = answerManifest(
      root,
      { platformHeader: 'android', runtimeHeader: '0.1.11' },
      BOUNDARY,
    )
    if (out.kind !== 'update') throw new Error('expected an update')
    const text = out.body.toString('utf8')
    expect(text).toContain('SIG-ANDROID==')
    expect(text).toContain('android-id')
    expect(text).not.toContain('SIG-IOS==')
  })

  it('answers no update (204) for another runtime, with the reason', () => {
    const out = answerManifest(root, { platformHeader: 'ios', runtimeHeader: '0.1.7' }, BOUNDARY)
    expect(out).toMatchObject({ kind: 'refusal', status: 204 })
    expect(out.kind === 'refusal' && out.reason).toContain('runtime mismatch')
    // Without expo-protocol-version the client parses the empty 204 as a manifest.
    expect(out.kind === 'refusal' && out.headers['expo-protocol-version']).toBe('1')
  })

  it('every 204 refusal carries the protocol headers (no bundle staged too)', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-'))
    const none = answerManifest(empty, { platformHeader: 'ios', runtimeHeader: '0.1.11' }, BOUNDARY)
    fs.rmSync(empty, { recursive: true })
    expect(none.kind === 'refusal' && none.headers['expo-protocol-version']).toBe('1')
    expect(NO_UPDATE_HEADERS['expo-protocol-version']).toBe('1')
  })

  it('answers 204 when no bundle is staged and 400 for a bad platform', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-'))
    const none = answerManifest(empty, { platformHeader: 'ios', runtimeHeader: '0.1.11' }, BOUNDARY)
    expect(none).toMatchObject({ kind: 'refusal', status: 204 })
    expect(none.kind === 'refusal' && none.reason).toContain('no-bundle')
    fs.rmSync(empty, { recursive: true })
    expect(
      answerManifest(root, { platformHeader: 'web', runtimeHeader: '0.1.11' }, BOUNDARY),
    ).toMatchObject({ kind: 'refusal', status: 400 })
  })

  it('serves a named asset with the manifest content type', () => {
    expect(resolveNativeAsset(root, 'launch-android')).toEqual({
      kind: 'asset',
      absPath: path.join(root, 'android', 'assets', 'launch-android'),
      contentType: 'application/javascript',
    })
    expect(resolveNativeAsset(root, 'img-ios')).toMatchObject({
      contentType: 'image/png',
    })
  })

  it('refuses traversal and unknown assets', () => {
    fs.writeFileSync(path.join(root, 'secret.txt'), 's')
    for (const key of ['../secret.txt', '..', 'a/b', '%2e%2e', 'nope']) {
      expect(resolveNativeAsset(root, key).kind).toBe('refusal')
    }
  })

  it('an unreadable bundle is 204 with a reason, never a throw', () => {
    fs.writeFileSync(path.join(root, 'ios', 'manifest.json'), '{ not json')
    const bad = answerManifest(root, { platformHeader: 'ios', runtimeHeader: '0.1.11' }, BOUNDARY)
    expect(bad).toMatchObject({ kind: 'refusal', status: 204 })
    expect(bad.kind === 'refusal' && bad.reason).toContain('unreadable-bundle')
    fs.writeFileSync(path.join(root, 'android', 'manifest.sig'), '\n')
    const empty = answerManifest(
      root,
      { platformHeader: 'android', runtimeHeader: '0.1.11' },
      BOUNDARY,
    )
    expect(empty).toMatchObject({ kind: 'refusal', status: 204 })
    expect(empty.kind === 'refusal' && empty.reason).toContain('empty manifest.sig')
  })

  it('a key the manifest names whose file is missing is refused', () => {
    fs.rmSync(path.join(root, 'ios', 'assets', 'img-ios'))
    const out = resolveNativeAsset(root, 'img-ios')
    expect(out).toEqual({ kind: 'refusal', reason: 'unknown asset img-ios' })
  })

  it('re-reads a new release whose files keep the same mtime (npm pins it to 1985)', () => {
    const npmEpoch = new Date('1985-10-26T08:15:00Z')
    const manifestFile = path.join(root, 'ios', 'manifest.json')
    const sigFile = path.join(root, 'ios', 'manifest.sig')
    for (const f of [manifestFile, sigFile]) fs.utimesSync(f, npmEpoch, npmEpoch)
    const first = answerManifest(root, { platformHeader: 'ios', runtimeHeader: '0.1.11' }, BOUNDARY)
    if (first.kind !== 'update') throw new Error('expected an update')
    expect(first.body.toString('utf8')).toContain('"ios-id"')
    fs.writeFileSync(
      manifestFile,
      fs.readFileSync(manifestFile, 'utf8').replace('ios-id', 'ios-next'),
    )
    fs.writeFileSync(sigFile, 'SIG-IOS-NEXT==\n')
    for (const f of [manifestFile, sigFile]) fs.utimesSync(f, npmEpoch, npmEpoch)
    const second = answerManifest(
      root,
      { platformHeader: 'ios', runtimeHeader: '0.1.11' },
      BOUNDARY,
    )
    if (second.kind !== 'update') throw new Error('expected an update')
    expect(second.body.toString('utf8')).toContain('"ios-next"')
    expect(second.body.toString('utf8')).toContain('SIG-IOS-NEXT==')
  })

  it('re-reads a bundle whose manifest changed on disk', () => {
    const first = answerManifest(root, { platformHeader: 'ios', runtimeHeader: '0.1.11' }, BOUNDARY)
    expect(first.kind).toBe('update')
    const file = path.join(root, 'ios', 'manifest.json')
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('0.1.11', '0.2.0'))
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000))
    const second = answerManifest(
      root,
      { platformHeader: 'ios', runtimeHeader: '0.1.11' },
      BOUNDARY,
    )
    expect(second).toMatchObject({ kind: 'refusal', status: 204 })
  })
})

describe('OTA slots (planning#1209)', () => {
  let root: string
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'slots-'))
    stage(path.join(root, 'beta'), 'ios', '0.1.11', 'SIG-BETA==', 'launch-beta')
    stage(path.join(root, 'stable'), 'ios', '0.1.11', 'SIG-STABLE==', 'launch-stable')
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  const ask = (channelHeader: unknown) =>
    answerManifest(
      root,
      { platformHeader: 'ios', runtimeHeader: '0.1.11', channelHeader },
      BOUNDARY,
    )

  it('only the exact value beta selects beta; everything else is stable', () => {
    const cases: ReadonlyArray<readonly [unknown, 'beta' | 'stable']> = [
      ['beta', 'beta'],
      ['stable', 'stable'],
      ['production', 'stable'],
      [undefined, 'stable'],
      ['BETA', 'stable'],
      ['beta ', 'stable'],
      [['beta'], 'stable'],
      ['garbage', 'stable'],
      ['../beta', 'stable'],
      ['beta/../../etc', 'stable'],
    ]
    for (const [header, slot] of cases) {
      expect(parseSlot(header)).toBe(slot)
      const out = ask(header)
      if (out.kind !== 'update') throw new Error('expected an update')
      expect(out.body.toString('utf8')).toContain(slot === 'beta' ? 'SIG-BETA==' : 'SIG-STABLE==')
      expect(out.note).toContain(`slot ${slot}`)
    }
  })

  it('an empty slot is no update and never falls back to the other slot', () => {
    fs.rmSync(path.join(root, 'stable', 'ios'), { recursive: true })
    const stable = ask('production')
    expect(stable).toMatchObject({ kind: 'refusal', status: 204 })
    expect(stable.kind === 'refusal' && stable.reason).toContain('no-bundle')
    expect(stable.kind === 'refusal' && stable.reason).toContain('slot stable')
    expect(ask('beta').kind).toBe('update')
    fs.rmSync(path.join(root, 'beta', 'ios'), { recursive: true })
    expect(ask('beta')).toMatchObject({ kind: 'refusal', status: 204 })
  })

  it('an assets request resolves within the slot first, the header or stable by default', () => {
    expect(resolveNativeAsset(root, 'launch-beta', 'beta')).toMatchObject({
      absPath: path.join(root, 'beta', 'ios', 'assets', 'launch-beta'),
    })
    expect(resolveNativeAsset(root, 'launch-stable')).toMatchObject({
      absPath: path.join(root, 'stable', 'ios', 'assets', 'launch-stable'),
    })
    // The same content-hash key in both slots: each client gets its own slot's file.
    stage(path.join(root, 'beta'), 'ios', '0.1.11', 'SIG-BETA==', 'shared')
    stage(path.join(root, 'stable'), 'ios', '0.1.11', 'SIG-STABLE==', 'shared')
    expect(resolveNativeAsset(root, 'shared', 'beta')).toMatchObject({
      absPath: path.join(root, 'beta', 'ios', 'assets', 'shared'),
    })
    expect(resolveNativeAsset(root, 'shared', 'production')).toMatchObject({
      absPath: path.join(root, 'stable', 'ios', 'assets', 'shared'),
    })
    expect(resolveNativeAsset(root, 'img-ios', '../beta').kind).toBe('asset')
  })

  it('the old flat layout serves one bundle for both slots', () => {
    const flat = fs.mkdtempSync(path.join(os.tmpdir(), 'flat-'))
    stage(flat, 'ios', '0.1.11', 'SIG-FLAT==', 'launch-flat')
    try {
      for (const channelHeader of ['beta', 'stable', undefined]) {
        const out = answerManifest(
          flat,
          { platformHeader: 'ios', runtimeHeader: '0.1.11', channelHeader },
          BOUNDARY,
        )
        if (out.kind !== 'update') throw new Error('expected an update')
        expect(out.body.toString('utf8')).toContain('SIG-FLAT==')
      }
      expect(resolveNativeAsset(flat, 'launch-flat', 'beta').kind).toBe('asset')
    } finally {
      fs.rmSync(flat, { recursive: true, force: true })
    }
  })

  it('a slotted layout never reads a leftover flat bundle', () => {
    stage(root, 'ios', '0.1.11', 'SIG-FLAT==', 'launch-flat')
    fs.rmSync(path.join(root, 'stable', 'ios'), { recursive: true })
    expect(ask(undefined)).toMatchObject({ kind: 'refusal', status: 204 })
    expect(resolveNativeAsset(root, 'launch-flat').kind).toBe('refusal')
  })
})
