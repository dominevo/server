/** What the pieces are GIVEN: the addon's wiring, and the reads it makes about people and targets. */
import { appRootId, type FeatureCatalog, type Followed } from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { recordingLogger } from '../../__tests__/helpers.js'
import { readAllTargets } from '../all-targets.js'
import { createMediaNotifications } from '../index.js'
import { MEDIA_FEATURE, type MediaAccount, readMediaPeople } from '../people.js'
import { type TokenOf, titleTokens } from '../title-tokens.js'
import { MOVIE_KEY, recordsWorld, SERIES_KEY } from './support.js'

const MOVIE: Followed = {
  kind: 'movie',
  id: 'tmdb:m:20',
  tmdbId: 20,
  title: 'Il faro',
  year: 2026,
  createdAt: 1,
  libraryItemId: null,
  releaseDate: null,
  hasFile: false,
  catalogRefreshedAt: null,
}
const SERIES: Followed = {
  kind: 'series',
  id: 'tmdb:s:10',
  tmdbId: 10,
  title: 'Costa Nord',
  year: 2025,
  fromSeason: 1,
  createdAt: 1,
  libraryItemId: null,
  missingCount: 0,
  nextAirDate: null,
  catalogRefreshedAt: null,
}

const DESCRIPTION = {
  role: 'services' as const,
  instanceMode: 'multiple' as const,
  kind: 'destination',
  canTest: false,
  kinds: [],
}

const targetsApi = (
  running: readonly string[],
  installed: readonly string[],
): Parameters<typeof readAllTargets>[0] => ({
  capabilities: { getCapability: { query: async () => ({ providers: running }) } },
  integrationInstances: {
    describe: { query: async () => DESCRIPTION },
    listInstances: { query: async () => [] },
  },
  addons: {
    list: {
      query: async () =>
        installed.map((id) => ({
          manifest: { id, capabilities: [{ name: 'notification-output' }] },
        })),
    },
  },
})

describe('the titles a form offers and a save takes', () => {
  let made: ReturnType<typeof createMediaNotifications>
  let tokenOf: TokenOf

  beforeEach(async () => {
    const { records } = await recordsWorld()
    tokenOf = await titleTokens(async () => 'k')
    made = createMediaNotifications({
      records,
      store: {
        queryItems: async () => [],
        queryAllItems: async () => [],
        progressOf: async () => [],
        continueRemovals: async () => new Map(),
        visible: async () => [],
        queryFiles: async () => [],
        titleRuleFor: async (userId) => () => userId === 'boss',
        audienceOf: async (_ids, userIds) => ({ seen: userIds, unread: [], unknownIds: 0 }),
        accessVersion: () => '0',
      },
      follows: {
        followedSubject: async () => ({ followed: false, reason: 'movie-not-followed' }),
        listFollowed: async (sees) => [
          MOVIE,
          ...(sees === undefined || sees([], undefined) ? [SERIES] : []),
        ],
        heldCalendar: async () => ({
          titles: () => [],
          releases: async () => [],
          missing: async () => [],
        }),
        datedFollows: async () => [],
        copiesOf: async () => [],
      },
      collections: { joined: async () => [] },
      health: {
        read: async () => ({
          problems: [],
          disks: [],
          unknown: [],
          titlesBlock: null,
          isScanHiccup: false,
        }),
      },
      loadPoster: async () => null,
      peerBytes: undefined,
      artifacts: {
        importTicket: { mutate: () => Promise.reject(new Error('unused')) },
        setOwned: { mutate: () => Promise.reject(new Error('unused')) },
      },
      targetsApi: targetsApi([], []),
      people: {
        accounts: async () => [],
        features: async () => ({ catalog: [], roleOverrides: {} }),
      },
      notificationSend: {
        getSupport: { query: () => Promise.reject(new Error('unused')) },
        raise: { mutate: () => Promise.reject(new Error('unused')) },
      },
      titleSecret: async () => 'k',
      language: () => 'en',
      windowMin: () => 10,
      logger: recordingLogger(),
      now: () => 1,
    })
  })

  const save = (userId: string, title: string): Promise<{ readonly status: string }> =>
    made.source.saveRule({
      kindId: 'ready',
      id: `me:${userId}`,
      ownerUserId: userId,
      name: '',
      enabled: true,
      config: { scope: 'chosen', titles: [tokenOf(title)] },
    })

  it('are those that person may see; an administrator writes for everyone from all', async () => {
    const offers = async (ownerUserId?: string): Promise<string> =>
      JSON.stringify(await made.source.listKinds(ownerUserId === undefined ? {} : { ownerUserId }))
    expect(await offers('anna')).toContain(tokenOf(MOVIE_KEY))
    expect(await offers('anna')).not.toContain('Costa Nord')
    expect(await offers()).toContain(tokenOf(SERIES_KEY))
    expect(await save('anna', SERIES_KEY)).toMatchObject({ status: 'invalid' })
    expect(await save('anna', MOVIE_KEY)).toMatchObject({ status: 'saved' })
    expect(await save('boss', SERIES_KEY)).toMatchObject({ status: 'saved' })
  })
})

describe('who may use Media', () => {
  const account = (id: string, over: Partial<MediaAccount> = {}): MediaAccount => ({
    id,
    isAdmin: false,
    disabled: false,
    scopes: [],
    ...over,
  })
  const ENTRY = {
    app: 'media',
    addonId: 'media-library',
    label: { key: 'media', fallback: 'Media' },
    defaultRoles: ['viewer' as const],
  }
  const catalog: FeatureCatalog = [
    { ...ENTRY, kind: 'app-root', id: appRootId('media') },
    { ...ENTRY, kind: 'feature', id: MEDIA_FEATURE },
  ]
  const accounts = async (): Promise<readonly MediaAccount[]> => [
    account('holds', { scopes: [{ type: 'grants', items: [] }] }),
    account('lacks', {
      scopes: [
        {
          type: 'grants',
          items: [{ kind: 'feature', featureId: MEDIA_FEATURE, effect: 'revoke' }],
        },
      ],
    }),
    account('off', { disabled: true, isAdmin: true }),
    account('boss', { isAdmin: true }),
  ]
  const read = async (features: () => Promise<FeatureCatalog>): Promise<unknown> =>
    Object.fromEntries(
      (
        await readMediaPeople(
          {
            accounts,
            features: async () => ({
              catalog: await features(),
              roleOverrides: {},
            }),
          },
          () => {},
        )
      ).map(({ id, access }) => [id, access]),
    )

  it('is read from what each account holds', async () => {
    expect(await read(async () => catalog)).toEqual({
      holds: 'allowed',
      lacks: 'not-allowed',
      off: 'disabled',
      boss: 'allowed',
    })
  })

  it('is unknown, never allowed, when the catalog cannot be read or does not know Media', async () => {
    const unknown = { holds: 'unknown', lacks: 'unknown', off: 'disabled', boss: 'allowed' }
    expect(await read(() => Promise.reject(new Error('down')))).toEqual(unknown)
    expect(await read(async () => [])).toEqual(unknown)
  })
})

describe('the targets', () => {
  it('an installed addon that does not run is unreadable, not without targets', async () => {
    const read = await readAllTargets(targetsApi(['zentik'], ['zentik', 'telegram']))
    expect(read.unreadable).toMatchObject([
      { addonId: 'telegram', error: expect.stringContaining('not running') },
    ])
  })
})
