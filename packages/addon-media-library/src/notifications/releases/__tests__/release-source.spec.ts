/** The release kinds and their rules as the front door reads them, beside the ready ones. */
import { scheduleForSendTimes } from '@dominevo/types'
import { RuleKindSchema, SourceRuleListSchema } from '@dominevo/types/notification-source'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FollowRelease } from '../../../follow-service.js'
import { RELEASE_KINDS, releaseRecordKinds, ReleaseRuleBodySchema } from '../record-kinds.js'
import { kindIdOf, releaseSummary } from '../release-kinds.js'
import { RELEASE_LINES_MAX } from '../release-lines.js'
import { groupReleases, releaseWords } from '../release-text.js'
import { MIN, type ReleaseWorld, releaseWorld, SUNDAY_EVENING } from './release-world.js'

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]
const at = (days: readonly number[], hour: number) =>
  scheduleForSendTimes([{ days, minute: hour * 60 }])
let w: ReleaseWorld

beforeEach(async () => {
  w = await releaseWorld()
})
afterEach(() => w.close())

describe('the kinds', () => {
  it('say who they are for, in a few words and in full', async () => {
    const kinds = await w.made().source.listKinds({ locale: 'it', ownerUserId: 'ann' })
    const forAdmins = kinds.filter((k) => k.audience === 'admin').map((k) => k.kindId)
    expect(forAdmins).toEqual(['releases-missing', 'library-problems'])
    for (const { kindId, description = '', help = '' } of kinds) {
      if (kindId === 'ready-everyone') continue
      expect(description.length).toBeLessThan(45)
      expect(help.length).toBeGreaterThan(description.length)
    }
  })

  it('are personal, off, sent in the evening, to nobody yet', async () => {
    const { source } = w.made()
    const kinds = (await source.listKinds({ locale: 'it', ownerUserId: 'ann' })).filter(
      (k) => !k.kindId.startsWith('ready'),
    )
    for (const kind of kinds) expect(RuleKindSchema.safeParse(kind).error).toBeUndefined()
    expect(kinds.map((k) => [k.kindId, k.label, k.level, k.cardinality, k.defaults])).toEqual([
      [
        'releases-tomorrow',
        'Uscite di domani',
        'personal',
        'one-per-person',
        { schedule: at(ALL_DAYS, 19), targetIds: [] },
      ],
      [
        'releases-week',
        'Uscite della settimana',
        'personal',
        'one-per-person',
        { schedule: at([0], 19), targetIds: [] },
      ],
      [
        'release-news',
        'Nuova stagione o nuova data',
        'personal',
        'one-per-person',
        { schedule: at(ALL_DAYS, 19), targetIds: [] },
      ],
      [
        'season-announced',
        'Nuova stagione annunciata',
        'personal',
        'one-per-person',
        { schedule: at(ALL_DAYS, 19), targetIds: [] },
      ],
      [
        'season-dated',
        'Una stagione annunciata ha una data',
        'personal',
        'one-per-person',
        { schedule: at(ALL_DAYS, 19), targetIds: [] },
      ],
      [
        'unwatched-reminder',
        'Non ancora guardati',
        'personal',
        'one-per-person',
        { schedule: at([5], 19), targetIds: [], idleDays: '14' },
      ],
      [
        'releases-missing',
        'Uscito ma ancora mancante',
        'personal',
        'one-per-person',
        { schedule: at(ALL_DAYS, 19), targetIds: [], missingDays: '3' },
      ],
      [
        'library-problems',
        'Problemi della libreria',
        'personal',
        'one-per-person',
        { schedule: at(ALL_DAYS, 19), targetIds: [], freePercent: '10' },
      ],
    ])
    const { rules } = SourceRuleListSchema.parse(
      await source.listRules({ ownerUserId: 'ann', locale: 'it' }),
    )
    expect(rules.map((r) => [r.id, r.rev, r.enabled, r.targets, r.summary])).toEqual([
      ['me:ann', 0, false, { kind: 'ids', ids: [] }, 'Tutti i titoli seguiti'],
      ['release-tomorrow:ann', 0, false, { kind: 'ids', ids: [] }, 'Ogni giorno alle 19:00'],
      ['release-week:ann', 0, false, { kind: 'ids', ids: [] }, 'domenica alle 19:00'],
      ['release-news:ann', 0, false, { kind: 'ids', ids: [] }, 'Ogni giorno alle 19:00'],
      ['release-announced:ann', 0, false, { kind: 'ids', ids: [] }, 'Ogni giorno alle 19:00'],
      ['release-dated:ann', 0, false, { kind: 'ids', ids: [] }, 'Ogni giorno alle 19:00'],
      ['release-unwatched:ann', 0, false, { kind: 'ids', ids: [] }, 'venerdì alle 19:00'],
      ['release-missing:ann', 0, false, { kind: 'ids', ids: [] }, 'Ogni giorno alle 19:00'],
      ['release-problems:ann', 0, false, { kind: 'ids', ids: [] }, 'Ogni giorno alle 19:00'],
    ])
  })
})

describe('a save', () => {
  const save = (over: Record<string, unknown> = {}) =>
    w.made().source.saveRule({
      kindId: 'releases-week',
      id: 'release-week:ann',
      ownerUserId: 'ann',
      name: '',
      enabled: true,
      config: { schedule: at([5], 8), targetIds: ['ann-phone'] },
      ...over,
    })

  it('keeps the day and the hour; an old revision is a conflict', async () => {
    expect(await save({ ifRev: 0 })).toMatchObject({
      status: 'saved',
      rule: { rev: 1, enabled: true, summary: 'Friday at 08:00' },
    })
    expect(await save({ ifRev: 0, enabled: false })).toMatchObject({
      status: 'conflict',
      rule: { rev: 1, enabled: true },
    })
  })

  it('takes one hour, and for the week one day', async () => {
    const twoHours = scheduleForSendTimes([
      { days: [1], minute: 480 },
      { days: [1], minute: 1140 },
    ])
    const invalid = async (schedule: unknown) =>
      save({ config: { schedule, targetIds: [] } }).then((r) => JSON.stringify(r))
    expect(await invalid(at([1, 2], 8))).toContain('Choose one day of the week.')
    expect(await invalid(twoHours)).toContain('Choose one time of the day.')
    const band = { windows: [{ days: [1], startMinute: 0, endMinute: 600 }] }
    expect(await invalid(band)).toContain('Choose one time of the day.')
    expect(await invalid(undefined)).toContain('invalid')
  })

  it('takes the reminder’s days from the three offered, and one day of the week', async () => {
    const reminder = (idleDays: string, days: readonly number[]) =>
      save({
        kindId: 'unwatched-reminder',
        id: 'release-unwatched:ann',
        config: { schedule: at(days, 19), targetIds: [], idleDays },
      })
    expect(await reminder('30', [5])).toMatchObject({ status: 'saved' })
    expect(await reminder('9', [5])).toMatchObject({ status: 'invalid' })
    expect(await reminder('30', [4, 5])).toMatchObject({ status: 'invalid' })
  })

  it.each(RELEASE_KINDS)('%s keeps how it is delivered beside the settings', async (kind) => {
    const id = `release-${kind}:ann`
    const { source } = w.made()
    const stored = async () =>
      (await source.listRules({ ownerUserId: 'ann', kindId: kindIdOf(kind) })).rules[0]
    await w.save(kind, 'ann')
    expect(await stored()).not.toHaveProperty('delivery')
    await w.save(kind, 'ann', { delivery: { keepInFrontMin: 5 } })
    // An app that does not know it, a switch and a send all leave it as it was.
    await w.save(kind, 'ann', { hour: 8 })
    await source.setRuleEnabled({ id, enabled: false })
    await source.setRuleEnabled({ id, enabled: true })
    await w.tickAt(SUNDAY_EVENING + 7 * 24 * 60 * MIN)
    const kept = await stored()
    expect(kept).toMatchObject({ rev: 5, enabled: true, delivery: { keepInFrontMin: 5 } })
    expect(kept?.config).not.toHaveProperty('delivery')
    await w.save(kind, 'ann', { hour: 8, delivery: {} })
    expect((await stored())?.delivery).toEqual({})
  })

  it('reads a stored delivery this version does not know as never chosen', async () => {
    await save({ delivery: { keepInFrontMin: 5 } })
    const row = await w.records.kind(releaseRecordKinds['release-rules']).get('release-week:ann')
    const body = ReleaseRuleBodySchema.parse(row?.data)
    const read = ReleaseRuleBodySchema.parse({ ...body, delivery: { keepInFrontMin: 10 } })
    expect(read).toMatchObject({ enabled: true, delivery: {} })
    expect(ReleaseRuleBodySchema.parse({ ...body, delivery: 'later' }).delivery).toBeUndefined()
  })

  it('is the owner’s own: no rule for everyone, no rule of somebody else', async () => {
    expect(await save({ ownerUserId: null })).toEqual({ status: 'not-found' })
    expect(await save({ id: 'release-week:ben' })).toEqual({ status: 'not-found' })
    expect(await save({ id: 'release-tomorrow:ann' })).toEqual({ status: 'not-found' })
    const { rules } = await w.made().source.listRules({ ownerUserId: null })
    expect(rules).toEqual([])
  })

  it('goes with its person, and leaves the rules of the others', async () => {
    await save()
    await w.save('week', 'ben')
    const { source } = w.made()
    await source.removeUser({ userId: 'ann' })
    const { rules } = await source.listRules({})
    expect(rules.map((r) => r.id)).toEqual(['release-week:ben'])
    expect(await source.deleteRule({ id: 'release-week:ann' })).toEqual({ status: 'not-found' })
  })
})

describe('the words', () => {
  const TODAY = '2026-06-07'
  const film = (id: number, day = '2026-06-08'): FollowRelease => ({
    entry: {
      kind: 'movie',
      followId: `f${String(id)}`,
      title: `Film ${String(id)}`,
      year: 2026,
      releaseDate: day,
    },
    title: { kind: 'movie', tmdbId: id, followId: `f${String(id)}` },
    libraryItemId: null,
    waitedFrom: day,
  })

  it('list a bounded number, and count the others', () => {
    const many = Array.from({ length: RELEASE_LINES_MAX + 3 }, (_, i) => film(i))
    const { title, body } = releaseWords('it', 'tomorrow', groupReleases(many), TODAY)
    expect(title).toBe('Domani (lun 8 giu): 13 uscite')
    expect(body.split('\n')).toHaveLength(RELEASE_LINES_MAX + 1)
    expect(body).toMatch(/e altre 3$/)
  })

  it.each([
    ['en', 'and one more'],
    ['it', "e un'altra"],
  ] as const)('one release left out is said in the singular (%s)', (locale, end) => {
    const many = Array.from({ length: RELEASE_LINES_MAX + 1 }, (_, i) => film(i))
    const { body } = releaseWords(locale, 'tomorrow', groupReleases(many), TODAY)
    expect(body.split('\n').at(-1)).toBe(end)
  })

  it('a long title is never cut inside a character', () => {
    const title = `${'x'.repeat(78)}\u{1F468}\u200D\u{1F469}\u200D\u{1F467} and more`
    const release: FollowRelease = {
      ...film(1),
      entry: {
        kind: 'movie',
        followId: 'f1',
        title,
        year: null,
        releaseDate: '2026-06-08',
      },
    }
    const words = releaseWords('en', 'tomorrow', groupReleases([release]), TODAY)
    expect(words.title).toBe(`Tomorrow (Mon, Jun 8): ${'x'.repeat(78)}…`)
  })

  it('a very long title keeps the message inside the limits of the send door', () => {
    const long = [film(1), film(2)].map(
      (release): FollowRelease => ({
        ...release,
        entry: {
          kind: 'movie',
          followId: release.title.followId,
          title: 'x'.repeat(400),
          year: null,
          releaseDate: '2026-06-08',
        },
      }),
    )
    const { title } = releaseWords('en', 'week', groupReleases(long), TODAY)
    expect(title.length).toBeLessThanOrEqual(200)
  })

  it('a rule of some days names them', () => {
    const config = { schedule: at([1, 5], 20), targetIds: [] }
    expect(releaseSummary('en', 'tomorrow', config)).toBe('Mon, Fri at 20:00')
  })
})
