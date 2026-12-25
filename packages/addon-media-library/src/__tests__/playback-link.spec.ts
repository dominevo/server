import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFilePlaneHandler } from '../file-plane.js'
import {
  buildPlaybackLinks,
  PLAYBACK_LINK_EXP_BUCKET_MS,
  playbackLinkExpiry,
  playbackLinkTtlMs,
} from '../playback-link.js'
import { createLinkPlaneHandler } from '../playback-link-plane.js'
import { createLinkSecret, type LinkSecretState } from '../playback-link-secret.js'
import { createSubtitlePlaneHandler } from '../subtitle-plane.js'
import { recordingLogger } from './helpers.js'

const A = 'arr-movies:m:7'
const B = 'arr-movies:m:8'
const SECRET = 'test-secret-0123456789'
const BODY_A = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251))
const BODY_B = Buffer.from(Array.from({ length: 1000 }, (_, i) => (i * 3) % 251))
const HOUR = 3_600_000

interface Rig {
  readonly base: string
  readonly dir: string
  readonly server: Server
  readonly clock: { now: number }
}

async function startRig(): Promise<Rig> {
  const dir = mkdtempSync(join(tmpdir(), 'dominevo-link-plane-'))
  const root = join(dir, 'library')
  mkdirSync(root)
  writeFileSync(join(root, 'a.mkv'), BODY_A)
  writeFileSync(join(root, 'b.mkv'), BODY_B)
  writeFileSync(join(root, 'a.en.srt'), '1\n00:00:01,000 --> 00:00:02,000\nhello\n')
  const catalogue = new Map<string, string>([
    [A, join(root, 'a.mkv')],
    [B, join(root, 'b.mkv')],
  ])
  const logger = recordingLogger()
  const clock = { now: 1_000_000_000_000 }
  const handler = createLinkPlaneHandler({
    secret: async () => SECRET,
    now: () => clock.now,
    makerIsActive: async () => true,
    file: createFilePlaneHandler({
      lookup: async (id) => catalogue.get(id) ?? null,
      becameHidden: async () => false,
      roots: async () => [root],
      logger,
    }),
    subtitle: createSubtitlePlaneHandler({
      sidecars: async (id) =>
        id === A
          ? [
              {
                id: 'en',
                filePath: join(root, 'a.en.srt'),
                format: 'srt',
                language: 'en',
                forced: false,
                label: 'English',
              },
            ]
          : [],
      roots: async () => [root],
      logger,
    }),
    ruleFor: async () => ({ hidden: new Set<string>(), maxAge: null, showUnrated: false }),
    logger,
  })
  const server = createServer((req, res) => {
    void handler(req, res)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return { base: `http://127.0.0.1:${port}`, dir, server, clock }
}

function mint(rig: Rig, itemId: string): ReturnType<typeof buildPlaybackLinks> {
  return buildPlaybackLinks({
    planeBase: '/addon/media-library',
    userId: 'ann',
    itemId,
    sidecarIds: ['en'],
    durationMs: 2 * HOUR,
    secret: SECRET,
    nowMs: rig.clock.now,
  })
}

/** The link as the plane sees it: the plane's own prefix is stripped by the data-plane router. */
function planeUrl(rig: Rig, link: string): string {
  return `${rig.base}${link.replace('/addon/media-library/link', '')}`
}

describe('media playback link plane', () => {
  let rig: Rig
  beforeEach(async () => {
    rig = await startRig()
  })
  afterEach(async () => {
    rig.server.closeAllConnections()
    await new Promise<void>((done) => rig.server.close(() => done()))
    rmSync(rig.dir, { recursive: true, force: true })
  })

  it('serves a Range request of a valid link with no Authorization, and sends no referrer', async () => {
    const links = mint(rig, A)
    const response = await fetch(planeUrl(rig, links.video), {
      headers: { Range: 'bytes=100-199' },
    })
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 100-199/1000')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(BODY_A.subarray(100, 200))
    const head = await fetch(planeUrl(rig, links.video), { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('accept-ranges')).toBe('bytes')
  })

  it('serves the subtitle link as WebVTT, with the unsigned delay applied', async () => {
    const links = mint(rig, A)
    const url = planeUrl(rig, links.subtitles['en'] ?? '')
    const plain = await fetch(url)
    expect(plain.status).toBe(200)
    expect(await plain.text()).toContain('00:00:01.000 --> 00:00:02.000')
    const shifted = await fetch(`${url}&offsetMs=1000`)
    expect(await shifted.text()).toContain('00:00:02.000 --> 00:00:03.000')
  })

  it('refuses a link whose item id was swapped: A cannot fetch B', async () => {
    const links = mint(rig, A)
    const forged = planeUrl(rig, links.video).replace(encodeURIComponent(A), encodeURIComponent(B))
    expect(forged).not.toBe(planeUrl(rig, links.video))
    expect((await fetch(forged)).status).toBe(403)
  })

  it('refuses a link whose kind was swapped: a video link is not a subtitle link', async () => {
    const links = mint(rig, A)
    const sig = new URL(planeUrl(rig, links.video)).search
    expect((await fetch(`${rig.base}/subtitle/${encodeURIComponent(A)}/en${sig}`)).status).toBe(403)
  })

  it('refuses a link whose person was swapped or removed', async () => {
    const own = planeUrl(rig, mint(rig, A).video)
    expect(own).toContain('u=ann&')
    expect((await fetch(own.replace('u=ann', 'u=bob'))).status).toBe(403)
    expect((await fetch(own.replace('u=ann&', ''))).status).toBe(403)
  })

  it('refuses a tampered expiry, a missing signature and a truncated one', async () => {
    const links = mint(rig, A)
    const url = new URL(planeUrl(rig, links.video))
    const exp = Number(url.searchParams.get('exp'))
    const sig = url.searchParams.get('sig') ?? ''
    const path = `${rig.base}${url.pathname}`
    expect((await fetch(`${path}?exp=${exp + 60_000}&sig=${sig}`)).status).toBe(403)
    expect((await fetch(`${path}?exp=${exp}`)).status).toBe(403)
    expect((await fetch(`${path}?exp=${exp}&sig=${sig.slice(0, 10)}`)).status).toBe(403)
    expect((await fetch(path)).status).toBe(403)
  })

  it('refuses an expired link even though its signature is valid', async () => {
    const links = mint(rig, A)
    expect((await fetch(planeUrl(rig, links.video))).status).toBe(200)
    rig.clock.now = links.expiresAt + 1
    const response = await fetch(planeUrl(rig, links.video))
    expect(response.status).toBe(403)
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  })

  it('refuses a link signed with another secret', async () => {
    const other = buildPlaybackLinks({
      planeBase: '/addon/media-library',
      userId: 'ann',
      itemId: A,
      sidecarIds: [],
      durationMs: null,
      secret: 'another-secret',
      nowMs: rig.clock.now,
    })
    expect((await fetch(planeUrl(rig, other.video))).status).toBe(403)
  })
})

describe('playback link expiry', () => {
  it('lives max(duration x 1.5 + 30 min, 2 h), capped at 12 h', () => {
    expect(playbackLinkTtlMs(null)).toBe(2 * HOUR)
    expect(playbackLinkTtlMs(20 * 60_000)).toBe(2 * HOUR)
    expect(playbackLinkTtlMs(3 * HOUR)).toBe(5 * HOUR)
    expect(playbackLinkTtlMs(40 * HOUR)).toBe(12 * HOUR)
  })

  it('buckets the expiry up so the URL is stable, and never below the TTL', () => {
    const now = 1_000_000_123_456
    const exp = playbackLinkExpiry(now, 3 * HOUR)
    expect(exp % PLAYBACK_LINK_EXP_BUCKET_MS).toBe(0)
    expect(exp).toBeGreaterThanOrEqual(now + 5 * HOUR)
    expect(playbackLinkExpiry(now + 1000, 3 * HOUR)).toBe(exp)
  })
})

describe('link signing secret', () => {
  function memory(initial: string, persists = true): LinkSecretState & { sets: string[] } {
    let value = initial
    const sets: string[] = []
    return {
      sets,
      get: async () => value,
      set: async (next) => {
        sets.push(next)
        if (persists) value = next
      },
    }
  }

  it('mints once, persists, and reuses the stored value', async () => {
    const state = memory('')
    const first = await createLinkSecret(state, () => undefined)()
    expect(first).not.toBeNull()
    expect(await createLinkSecret(state, () => undefined)()).toBe(first)
    expect(state.sets).toHaveLength(1)
  })

  it('stays deferred when the store refuses the write over a locked secret', async () => {
    const warnings: string[] = []
    const locked: LinkSecretState = {
      get: async () => '',
      set: async () => {
        throw new Error('SecretOverwriteRefusedError')
      },
    }
    expect(await createLinkSecret(locked, (m) => warnings.push(m))()).toBeNull()
    expect(warnings).toHaveLength(1)
  })

  it('refuses a secret that does not read back', async () => {
    expect(await createLinkSecret(memory('', false), () => undefined)()).toBeNull()
  })
})
