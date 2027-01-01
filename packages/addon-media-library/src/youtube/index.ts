/**
 * YouTube in Media, assembled: one factory the addon calls, so the shared files only wire it.
 * Nothing here knows who saves links, and nothing of the save hand-over reaches the reads.
 */
import {
  type AddonHttpReply,
  type AddonHttpRequest,
  type IAddonHttpRoute,
  type IMediaYoutubeProvider,
  type IScopedLogger,
  type YoutubeKeyCheck,
  OAUTH_CONFIRM_HEADER,
  oauthLandingUrl,
} from '@dominevo/types'
import { z } from 'zod'
import type { LibraryDb } from '../db.js'
import type { RemoteFetch } from '../remote-fetch.js'
import type { AgeLimit } from '../visibility.js'
import {
  type AccountsState,
  YOUTUBE_CALLBACK_PATH,
  YOUTUBE_CONFIRM_PATH,
  YOUTUBE_INTEGRATION,
  YoutubeAccounts,
} from './accounts.js'
import { createYoutubeApi } from './api.js'
import { YoutubeCache } from './cache.js'
import { FollowStore } from './follows.js'
import { createGoogleOauth } from './oauth.js'
import { createMediaYoutubeProvider } from './provider.js'
import { PersonShares, QuotaLedger } from './quota.js'
import { YoutubeReads, type YoutubeSettings } from './reads.js'
import { YOUTUBE_COLLECTIONS } from './rows.js'
import { createSaveGate, type LimitedPersonProof, type LinkSaver, YoutubeSaves } from './save.js'
import { YoutubeSchedule } from './schedule.js'
import { YoutubeService } from './service.js'

export {
  YOUTUBE_ACCOUNT_SECRET_PATHS,
  YOUTUBE_ACCOUNTS_KEY,
  StoredAccountsSchema,
} from './accounts.js'
export type { AccountsState, StoredAccount } from './accounts.js'
export type { YoutubeSettings } from './reads.js'
export type { LinkSaver, LimitedPersonProof, SaverPresence } from './save.js'

export interface YoutubePerson {
  readonly id: string
  readonly name: string
}

/** The one-use cookie of a return from Google. Sent only to the confirming route, never readable by a page. */
export const RETURN_COOKIE = '__Secure-dominevo-youtube-return'

const ConfirmBodySchema = z.object({ accept: z.boolean() })

function cookieOf(headers: Readonly<Record<string, string>>, name: string): string | null {
  for (const part of (headers['cookie'] ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return null
}

export interface YoutubeDeps {
  readonly addonId: string
  readonly db: LibraryDb
  readonly fetch: RemoteFetch
  readonly settings: () => Promise<YoutubeSettings>
  readonly accountsState: AccountsState
  readonly ageLimitOf: (userId: string) => Promise<AgeLimit>
  /** The hub's public address (`local-network`, role `publicEndpoint`); `null` without one. */
  readonly publicOrigin: () => Promise<string | null>
  /** Everybody with an account on the hub, with the name they are known by. Throws when that cannot be read. */
  readonly people: () => Promise<readonly YoutubePerson[]>
  readonly saver: LinkSaver
  readonly videoRoots: () => Promise<readonly string[]>
  /** Whether an album of this name is hidden from the person. Throws when that cannot be read. */
  readonly hasHiddenAlbum: (userId: string, name: string) => Promise<boolean>
  /** Whether the person's account still holds the right to Media. Throws when that cannot be read. */
  readonly mayUseMedia: (userId: string) => Promise<boolean>
  /** The check a stricter surface brings for a person held to an age limit; absent: they are refused. */
  readonly limitedPersonProof?: LimitedPersonProof
  readonly logger: IScopedLogger
  readonly now: () => number
}

export interface Youtube {
  readonly provider: IMediaYoutubeProvider
  readonly routes: readonly IAddonHttpRoute[]
  readonly schedule: YoutubeSchedule
  readonly accounts: YoutubeAccounts
  readonly service: YoutubeService
  checkKey(): Promise<YoutubeKeyCheck>
  /** Declare the collections and start the hourly read. */
  start(): Promise<void>
  stop(): void
}

export function createYoutube(deps: YoutubeDeps): Youtube {
  const { db, now, logger } = deps
  const invalid = (what: string) => (message: string) =>
    logger.warn('youtube: a stored row cannot be read', { meta: { what, error: message } })
  const api = createYoutubeApi(deps.fetch)
  const cache = new YoutubeCache(db, now, invalid('cache'))
  const quota = new QuotaLedger(db, now, invalid('quota'))
  const shares = new PersonShares(db, now, invalid('shares'))
  const reads = new YoutubeReads({
    api,
    quota,
    shares,
    cache,
    settings: deps.settings,
    now,
    logger,
  })
  const follows = new FollowStore(db, now, invalid('follows'))
  const accounts = new YoutubeAccounts({
    state: deps.accountsState,
    oauth: createGoogleOauth(deps.fetch),
    api,
    cache,
    settings: deps.settings,
    publicOrigin: deps.publicOrigin,
    reads,
    personName: async (userId) =>
      (await deps.people()).find((person) => person.id === userId)?.name ?? null,
    ageLimitOf: deps.ageLimitOf,
    mayUseMedia: deps.mayUseMedia,
    addonId: deps.addonId,
    now,
    logger,
  })
  const saves = new YoutubeSaves({
    enabled: async () => (await deps.settings()).saveEnabled,
    videoRoots: deps.videoRoots,
    saver: deps.saver,
    hasHiddenAlbum: deps.hasHiddenAlbum,
    gate: createSaveGate({
      ageLimitOf: deps.ageLimitOf,
      ...(deps.limitedPersonProof === undefined
        ? {}
        : { limitedPersonProof: deps.limitedPersonProof }),
    }),
    logger,
  })
  const schedule = new YoutubeSchedule({
    reads,
    follows,
    accounts,
    cache,
    quota,
    shares,
    ageLimitOf: deps.ageLimitOf,
    people: async () => (await deps.people()).map((person) => person.id),
    now,
    logger,
  })
  const service = new YoutubeService({
    api,
    reads,
    follows,
    accounts,
    saves,
    settings: deps.settings,
    ageLimitOf: deps.ageLimitOf,
    publicOrigin: deps.publicOrigin,
    saverPresence: () => deps.saver.presence(),
    lastScheduledRead: () => schedule.lastReadAt(),
    logger,
  })
  const cookiePath = `/addon/${deps.addonId}/${YOUTUBE_INTEGRATION}/oauth`
  const cookie = (value: string, maxAgeSec: number): string =>
    `${RETURN_COOKIE}=${value}; Max-Age=${String(maxAgeSec)}; Path=${cookiePath}; HttpOnly; Secure; SameSite=Strict`
  const callback = async (req: AddonHttpRequest, reply: AddonHttpReply): Promise<void> => {
    // The query holds Google's code: it is handed on and never logged.
    const outcome = await accounts.callback(req.query)
    const origin = await deps.publicOrigin().catch(() => null)
    reply.header('Cache-Control', 'no-store')
    if (outcome.status === 'error') {
      reply.redirect(oauthLandingUrl(origin, { ...outcome, addonId: deps.addonId }))
      return
    }
    // Nothing is linked yet. The browser that came back is known by this cookie alone; the address
    // of the result page says only that a confirmation is asked.
    reply.header('Set-Cookie', cookie(outcome.ticket, outcome.maxAgeSec))
    reply.redirect(
      oauthLandingUrl(origin, {
        status: 'confirm',
        addonId: deps.addonId,
        integration: YOUTUBE_INTEGRATION,
      }),
    )
  }
  const confirmView = async (req: AddonHttpRequest, reply: AddonHttpReply): Promise<void> => {
    reply.header('Cache-Control', 'no-store')
    const ticket = cookieOf(req.headers, RETURN_COOKIE)
    const view = ticket === null ? null : await accounts.confirmView(ticket)
    if (view === null) reply.status(404).send({})
    else reply.status(200).send(view)
  }
  const confirm = async (req: AddonHttpRequest, reply: AddonHttpReply): Promise<void> => {
    reply.header('Cache-Control', 'no-store')
    const ticket = cookieOf(req.headers, RETURN_COOKIE)
    const body = ConfirmBodySchema.safeParse(req.body)
    // The header is one a page of another site cannot send.
    if (ticket === null || !body.success || req.headers[OAUTH_CONFIRM_HEADER] !== '1') {
      reply.status(400).send({ status: 'error', reason: 'invalid_request' })
      return
    }
    const answer = await accounts.confirm(ticket, body.data.accept)
    reply.header('Set-Cookie', cookie('', 0))
    reply.status(200).send(answer)
  }
  return {
    provider: createMediaYoutubeProvider({ service, accounts, saves }),
    routes: [
      {
        method: 'GET',
        path: YOUTUBE_CALLBACK_PATH,
        access: 'public',
        rateLimit: 'auth',
        description: 'Return of a person’s Google sign-in for YouTube in Media',
        handler: callback,
      },
      {
        method: 'GET',
        path: YOUTUBE_CONFIRM_PATH,
        access: 'public',
        rateLimit: 'auth',
        description: 'Whose home account a returned Google sign-in would be linked to',
        handler: confirmView,
      },
      {
        method: 'POST',
        path: YOUTUBE_CONFIRM_PATH,
        access: 'public',
        rateLimit: 'auth',
        description: 'Confirm or refuse linking a returned Google sign-in',
        handler: confirm,
      },
    ],
    schedule,
    accounts,
    service,
    checkKey: () => service.checkKey(),
    start: async () => {
      for (const declaration of YOUTUBE_COLLECTIONS) await db.declare(declaration)
      schedule.start()
    },
    stop: () => schedule.stop(),
  }
}
