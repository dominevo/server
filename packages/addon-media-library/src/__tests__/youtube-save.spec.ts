import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mediaYoutubeCapability } from '@dominevo/types'
import { collectZodSecretPaths } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { ITEMS } from '../rows.js'
import { MAX_RUNNING_SAVES } from '../youtube/save.js'
import { itemRow } from './plex-fixtures.js'
import { videoId } from './youtube-fake.js'
import { cleanText, isFolderName } from '../youtube/text.js'
import {
  ANN,
  BEA,
  KID,
  ROOT,
  TEST_KEY,
  youtubeRig,
  type RigOptions,
  type YoutubeRig,
} from './youtube-rig.js'

describe('YouTube in Media: handing a video to whoever saves links', () => {
  let rig: YoutubeRig
  const open = async (options: RigOptions = {}): Promise<YoutubeRig> => {
    rig = await youtubeRig(options)
    rig.google.addChannel(1, [rig.google.video(1, 1)])
    return rig
  }
  afterEach(() => rig.close())

  const save = (caller = ANN, over: { album?: string; proof?: string } = {}) =>
    rig.youtube.provider.saveToLibrary({
      caller,
      videoId: videoId(1),
      album: over.album ?? 'Gardening',
      ...(over.proof === undefined ? {} : { proof: over.proof }),
    })
  const offered = async (caller = ANN): Promise<boolean> => {
    const status = await rig.youtube.provider.getOverview({ caller })
    if (!status.ok) throw new Error(status.reason)
    return status.saveOffered
  }

  it('is off by default: refused, nothing handed over, nothing offered to the app', async () => {
    await open()
    expect(await save()).toEqual({ ok: false, reason: 'not-offered' })
    expect(rig.state.saveRequests).toEqual([])
    expect(await offered()).toBe(false)
    expect(await rig.youtube.provider.getSave({ caller: ANN, requestId: 'req-1' })).toEqual({
      ok: false,
      reason: 'not-offered',
    })
  })

  it('hands over the address, the folder and the choices, and no credential', async () => {
    await open()
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    rig.state.accounts = [
      {
        userId: 'ann',
        refreshToken: 'refresh-secret',
        accessToken: 'access-secret',
        accessExpiresAt: 0,
        needsSignIn: false,
        linkedAt: 0,
        accountName: null,
      },
    ]
    await rig.youtube.provider.getVideo({ caller: ANN, videoId: videoId(1) })
    expect(await offered()).toBe(true)
    const result = await rig.youtube.provider.saveToLibrary({
      caller: ANN,
      videoId: videoId(1),
      album: 'Gardening',
      quality: '720p',
      subtitles: true,
    })
    expect(result).toEqual({ ok: true, requestId: 'req-1' })
    expect(rig.state.saveRequests).toEqual([
      {
        url: `https://www.youtube.com/watch?v=${videoId(1)}`,
        folder: join('/mnt/videos', 'Gardening'),
        title: 'Video 1',
        quality: '720p',
        subtitles: true,
        requestedBy: 'ann',
      },
    ])
    const sent = JSON.stringify(rig.state.saveRequests)
    for (const secret of [TEST_KEY, 'refresh-secret', 'access-secret', rig.google.client.secret]) {
      expect(sent).not.toContain(secret)
    }
    // The asker follows the request; another person is told nothing of it.
    expect(await rig.youtube.provider.getSave({ caller: ANN, requestId: 'req-1' })).toMatchObject({
      ok: true,
      status: { state: 'saving', percent: 40 },
    })
    expect(await rig.youtube.provider.getSave({ caller: BEA, requestId: 'req-1' })).toMatchObject({
      ok: true,
      status: { state: 'unknown' },
    })
  })

  it('offers nothing when nobody provides it, and says so on the settings page', async () => {
    await open()
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    rig.state.saverPresence = 'absent'
    expect(await offered()).toBe(false)
    expect(await save()).toEqual({ ok: false, reason: 'provider-unavailable' })
    expect(rig.state.saveRequests).toEqual([])
    expect((await rig.youtube.provider.getSetup({ caller: ANN })).save).toEqual({
      enabled: true,
      provider: 'absent',
    })
    rig.state.saverPresence = 'unknown'
    expect((await rig.youtube.provider.getSetup({ caller: ANN })).save.provider).toBe('unknown')
    expect(await offered()).toBe(false)
  })

  it('refuses an album that is a path, a missing video folder, and a provider that says no', async () => {
    await open()
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    for (const album of ['../outside', 'a/b', '..', 'a\\b']) {
      expect(await save(ANN, { album })).toEqual({ ok: false, reason: 'invalid-album' })
    }
    rig.state.videoRoots = []
    expect(await save()).toEqual({ ok: false, reason: 'no-video-folder' })
    rig.state.videoRoots = ['/mnt/videos']
    rig.state.saverAccepts = false
    expect(await save()).toEqual({ ok: false, reason: 'provider-refused' })
    expect(rig.state.saveRequests).toHaveLength(1)
  })

  it('refuses a child’s own account when no check is brought', async () => {
    await open()
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    rig.state.limits.set('kid', 12)
    expect(await save(KID, { proof: '1234' })).toEqual({ ok: false, reason: 'not-allowed' })
    expect(rig.state.saveRequests).toEqual([])
  })

  it('takes the decision of who may ask from one place: a check plugged in there opens it', async () => {
    const seen: string[] = []
    await open({
      limitedPersonProof: async (asker) => {
        seen.push(`${asker.userId}:${asker.proof ?? ''}`)
        return asker.proof === '1234'
      },
    })
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    rig.state.limits.set('kid', 12)
    expect(await save(KID, { proof: '0000' })).toEqual({ ok: false, reason: 'not-allowed' })
    expect(await save(KID)).toEqual({ ok: false, reason: 'not-allowed' })
    expect(await save(KID, { proof: '1234' })).toEqual({ ok: true, requestId: 'req-1' })
    expect(seen).toEqual(['kid:0000', 'kid:', 'kid:1234'])
    // A grown-up is never asked for it.
    expect(await save(ANN)).toMatchObject({ ok: true })
    expect(seen).toHaveLength(3)
  })

  it('takes an album only when it is one folder name on every file system', async () => {
    await open()
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    const refused = [
      'CON',
      'nul',
      'Aux.txt',
      'com1',
      'LPT9.old',
      'Gardening.',
      'Gardening ',
      ' Gardening',
      'Garden\u0007ing',
      'Garden\ning',
      'Garden\u202Eing',
      'Garden\u200Fing',
      'Garden\u2066ing',
      'a:b',
      'what?',
      '',
    ]
    for (const album of refused) {
      expect(isFolderName(album), JSON.stringify(album)).toBe(false)
      if (album === '') continue
      expect(await save(ANN, { album }), JSON.stringify(album)).toEqual({
        ok: false,
        reason: 'invalid-album',
      })
    }
    expect(rig.state.saveRequests).toEqual([])
    // Each save ends before the next: only the names are under test here.
    rig.state.saverStatus = { state: 'done', percent: 100, path: null, detail: null }
    for (const album of ['Gardening', 'Console', 'Été 2026', 'a.b', 'com10', '日本の庭']) {
      expect(await save(ANN, { album }), album).toMatchObject({ ok: true })
    }
    expect(rig.state.saveRequests.map((request) => request.folder)).toEqual([
      '/mnt/videos/Gardening',
      '/mnt/videos/Console',
      '/mnt/videos/Été 2026',
      '/mnt/videos/a.b',
      '/mnt/videos/com10',
      '/mnt/videos/日本の庭',
    ])
  })

  it('hands the title on as plain text: no control or bidirectional characters, one line, bounded', async () => {
    await open()
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    rig.google.addChannel(2, [
      rig.google.video(7, 2, {
        title: 'How\u202E to\r\n prune\u0000 roses\u2066 ' + 'x'.repeat(400),
      }),
    ])
    const shown = await rig.youtube.provider.getVideo({ caller: ANN, videoId: videoId(7) })
    if (!shown.ok) throw new Error(shown.reason)
    expect(shown.video.title).toBe(`How to prune roses ${'x'.repeat(281)}`)
    await rig.youtube.provider.saveToLibrary({ caller: ANN, videoId: videoId(7), album: 'Roses' })
    expect(rig.state.saveRequests[0]?.title).toBe(shown.video.title)
    expect(cleanText('\u202E\u0007')).toBe('')
  })

  it('tells only an administrator where the file is and what the provider said', async () => {
    await open()
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    rig.state.saverStatus = {
      state: 'failed',
      percent: null,
      path: '/mnt/videos/Gardening/Video 1.mkv',
      detail: 'ENOSPC at /mnt/videos',
    }
    const mine = await save(ANN)
    const roots = await save(ROOT)
    if (!mine.ok || !roots.ok) throw new Error('not handed over')
    expect(await rig.youtube.provider.getSave({ caller: ANN, requestId: mine.requestId })).toEqual({
      ok: true,
      status: { state: 'failed', percent: null, path: null, detail: null },
    })
    expect(
      await rig.youtube.provider.getSave({ caller: ROOT, requestId: roots.requestId }),
    ).toEqual({ ok: true, status: rig.state.saverStatus })
    // Somebody else's request is unknown to a person, whoever they are.
    expect(
      await rig.youtube.provider.getSave({ caller: BEA, requestId: mine.requestId }),
    ).toMatchObject({ status: { state: 'unknown', path: null, detail: null } })
  })

  it('asks the same gate before saying where a copy is', async () => {
    await open({ limitedPersonProof: async (asker) => asker.proof === '1234' })
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    rig.state.limits.set('kid', 12)
    const asked = await save(KID, { proof: '1234' })
    if (!asked.ok) throw new Error(asked.reason)
    const { requestId } = asked
    expect(await rig.youtube.provider.getSave({ caller: KID, requestId })).toEqual({
      ok: false,
      reason: 'not-allowed',
    })
    expect(await rig.youtube.provider.getSave({ caller: KID, requestId, proof: '0000' })).toEqual({
      ok: false,
      reason: 'not-allowed',
    })
    expect(
      await rig.youtube.provider.getSave({ caller: KID, requestId, proof: '1234' }),
    ).toMatchObject({ ok: true, status: { state: 'saving' } })
  })

  it('declares the proof a secret of the capability and writes it in no log line', async () => {
    const { saveToLibrary, getSave } = mediaYoutubeCapability.methods
    expect(collectZodSecretPaths(saveToLibrary.input)).toEqual(['proof'])
    expect(collectZodSecretPaths(getSave.input)).toEqual(['proof'])
    // Both travel in a request body, never in an address.
    expect([saveToLibrary.kind, getSave.kind]).toEqual(['mutation', 'mutation'])
    await open({ limitedPersonProof: async (asker) => asker.proof === 'pin-4711' })
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    rig.state.limits.set('kid', 12)
    await save(KID, { proof: 'pin-0000' })
    const asked = await save(KID, { proof: 'pin-4711' })
    if (!asked.ok) throw new Error(asked.reason)
    await rig.youtube.provider.getSave({
      caller: KID,
      requestId: asked.requestId,
      proof: 'pin-4711',
    })
    expect(rig.logger.lines.length).toBeGreaterThan(1)
    const logged = JSON.stringify(rig.logger.lines)
    expect(logged).not.toContain('pin-4711')
    expect(logged).not.toContain('pin-0000')
    expect(JSON.stringify(rig.state.saveRequests)).not.toContain('pin-')
  })

  it('keeps the two halves apart: the hand-over reads no key, the reads know no saving', async () => {
    await open()
    const source = (name: string): string =>
      readFileSync(join(import.meta.dirname, '..', 'youtube', name), 'utf8')
    const imports = (name: string): string[] =>
      [...source(name).matchAll(/from '(\.[^']+)'/g)].map((match) => match[1] ?? '')
    expect(imports('save.ts').sort()).toEqual(['../visibility.js', './links.js', './text.js'])
    expect(imports('text.ts')).toEqual([])
    for (const name of [
      'api.ts',
      'reads.ts',
      'cache.ts',
      'quota.ts',
      'accounts.ts',
      'oauth.ts',
      'schedule.ts',
    ]) {
      expect(imports(name)).not.toContain('./save.js')
      expect(source(name)).not.toMatch(/download/i)
    }
  })

  it('adds nothing to an album hidden from the person, however its name is written', async () => {
    await open()
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    const album = itemRow({ id: 'folder:a:secret', kind: 'album', title: 'Secret Garden' })
    await rig.real.db.upsertMany(ITEMS, ['id'], [album])
    await rig.library.setItemBlocks(album.id, ['ann'])
    for (const name of ['Secret Garden', 'secret  GARDEN']) {
      expect(await save(ANN, { album: name })).toEqual({ ok: false, reason: 'invalid-album' })
    }
    expect(rig.state.saveRequests).toEqual([])
    // Somebody it is not hidden from adds to it, and Ann adds to any other.
    expect(await save(BEA, { album: 'Secret Garden' })).toMatchObject({ ok: true })
    expect(await save(ANN, { album: 'Gardening' })).toMatchObject({ ok: true })
  })

  it('bounds the saves one person has running, and frees a place when one ends', async () => {
    await open()
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    const many = await Promise.all(Array.from({ length: MAX_RUNNING_SAVES + 2 }, () => save()))
    expect(many.filter((answer) => answer.ok)).toHaveLength(MAX_RUNNING_SAVES)
    expect(many.filter((answer) => !answer.ok)).toEqual([
      { ok: false, reason: 'too-many-saves' },
      { ok: false, reason: 'too-many-saves' },
    ])
    expect(rig.state.saveRequests).toHaveLength(MAX_RUNNING_SAVES)
    expect(await save(BEA)).toMatchObject({ ok: true })
    rig.state.saverStatus = { state: 'done', percent: 100, path: null, detail: null }
    expect(await save()).toMatchObject({ ok: true })
  })

  it('keeps a place taken while the provider does not say how its save stands', async () => {
    await open()
    rig.state.settings = { ...rig.state.settings, saveEnabled: true }
    for (let i = 0; i < MAX_RUNNING_SAVES; i += 1) await save()
    rig.state.saverStatusFails = true
    expect(await save()).toEqual({ ok: false, reason: 'too-many-saves' })
  })
})
