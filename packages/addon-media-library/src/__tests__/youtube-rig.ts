/** YouTube in Media over the real SQLite store and the fake Google. */
import type { MediaAgeStep, MediaLinkSaveRequest, MediaLinkSaveStatus } from '@dominevo/types'
import { LibraryStore } from '../library-store.js'
import type { AgeLimit } from '../visibility.js'
import {
  createYoutube,
  type LinkSaver,
  type StoredAccount,
  type Youtube,
} from '../youtube/index.js'
import { YOUTUBE_COLLECTIONS } from '../youtube/rows.js'
import type { LimitedPersonProof, SaverPresence } from '../youtube/save.js'
import type { YoutubeSettings } from '../youtube/reads.js'
import type { YoutubeCaller } from '../youtube/service.js'
import { openRealDb, type RealDb, recordingLogger, type RecordingLogger } from './helpers.js'
import { FakeGoogle } from './youtube-fake.js'

export const TEST_KEY = 'test-key-AAAA'
export const ANN: YoutubeCaller = { userId: 'ann', isAdmin: false }
export const BEA: YoutubeCaller = { userId: 'bea', isAdmin: false }
export const KID: YoutubeCaller = { userId: 'kid', isAdmin: false }
export const ROOT: YoutubeCaller = { userId: 'root', isAdmin: true }

/** 1 Jan 2027 18:00 UTC: 10:00 in Los Angeles. */
export const START = Date.UTC(2027, 0, 1, 18, 0, 0)

/** What a spec changes while it runs. */
export interface RigState {
  settings: YoutubeSettings
  now: number
  publicOrigin: string | null
  people: string[] | Error
  /** The name each person is known by on the hub; absent: their id. */
  readonly names: Map<string, string>
  readonly limits: Map<string, MediaAgeStep>
  /** People who lost the right to use Media. */
  readonly noMedia: Set<string>
  /** Whether the rights can be read at all. */
  rightsUnreadable: boolean
  accounts: StoredAccount[]
  /** While set, a write of the accounts waits for it. */
  holdWrite: Promise<void> | null
  /** Writes of the accounts asked for so far. */
  writes: number
  saverPresence: SaverPresence
  saverAccepts: boolean
  saverStatus: MediaLinkSaveStatus
  saverStatusFails: boolean
  readonly saveRequests: MediaLinkSaveRequest[]
  videoRoots: string[]
}

export interface YoutubeRig {
  readonly google: FakeGoogle
  readonly youtube: Youtube
  readonly logger: RecordingLogger
  readonly real: RealDb
  /** The library's own store over the same database: its titles and who they are hidden from. */
  readonly library: LibraryStore
  readonly state: RigState
  /** A second instance over the same store and state: the hub after a restart. */
  restarted(): Youtube
  close(): void
}

export interface RigOptions {
  readonly limitedPersonProof?: LimitedPersonProof
}

export async function youtubeRig(options: RigOptions = {}): Promise<YoutubeRig> {
  const real = await openRealDb()
  const google = new FakeGoogle()
  google.keys.add(TEST_KEY)
  const logger = recordingLogger()
  const library = new LibraryStore(real.db, logger)
  await library.init()
  const state: RigState = {
    settings: {
      apiKey: TEST_KEY,
      clientKind: 'tv',
      clientId: google.client.id,
      clientSecret: google.client.secret,
      saveEnabled: false,
    },
    now: START,
    publicOrigin: null,
    people: ['ann', 'bea', 'kid', 'root'],
    limits: new Map(),
    names: new Map(),
    noMedia: new Set(),
    rightsUnreadable: false,
    accounts: [],
    holdWrite: null,
    writes: 0,
    saverPresence: 'present',
    saverAccepts: true,
    saverStatus: { state: 'saving', percent: 40, path: null, detail: null },
    saverStatusFails: false,
    saveRequests: [],
    videoRoots: ['/mnt/videos'],
  }
  const saver: LinkSaver = {
    presence: async () => state.saverPresence,
    save: async (request) => {
      state.saveRequests.push(request)
      return state.saverAccepts
        ? { accepted: true, requestId: `req-${String(state.saveRequests.length)}` }
        : { accepted: false, reason: 'busy' }
    },
    status: async () => {
      if (state.saverStatusFails) throw new Error('no answer')
      return state.saverStatus
    },
  }
  const build = (): Youtube =>
    createYoutube({
      addonId: 'media-library',
      db: real.db,
      fetch: google.fetch,
      settings: async () => state.settings,
      accountsState: {
        get: async () => state.accounts,
        set: async (next) => {
          state.writes += 1
          if (state.holdWrite !== null) await state.holdWrite
          state.accounts = next
        },
      },
      ageLimitOf: async (userId): Promise<AgeLimit> => ({
        maxAge: state.limits.get(userId) ?? null,
        showUnrated: false,
      }),
      publicOrigin: async () => state.publicOrigin,
      mayUseMedia: async (userId) => {
        if (state.rightsUnreadable) throw new Error('the rights cannot be read')
        return !state.noMedia.has(userId)
      },
      people: async () => {
        if (state.people instanceof Error) throw state.people
        return state.people.map((id) => ({ id, name: state.names.get(id) ?? id }))
      },
      saver,
      videoRoots: async () => state.videoRoots,
      hasHiddenAlbum: (userId, name) => library.hasHiddenAlbum(userId, name),
      ...(options.limitedPersonProof === undefined
        ? {}
        : { limitedPersonProof: options.limitedPersonProof }),
      logger,
      now: () => state.now,
    })
  for (const declaration of YOUTUBE_COLLECTIONS) await real.db.declare(declaration)
  return {
    google,
    youtube: build(),
    logger,
    real,
    library,
    state,
    restarted: build,
    close: () => real.close(),
  }
}
