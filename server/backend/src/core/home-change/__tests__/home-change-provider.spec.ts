/**
 * `home-change` (planning#1665, D1294): what is proposed, what is left in the person's own hands, and
 * what one answer does.
 *
 * Disarm checks: `entry.userId !== userId` dropped; `isOver` always false; `answered` not kept;
 * `coverAsksBeforeMoving` left out of `isPlainCover`; the name or the room left out of `isWayIn`;
 * a cover meant by the word of its kind although another has the name; `may` not asked; the calls
 * resolved again at the answer; `flattenActionSteps` replaced by the top level; `stillAsJudged` always
 * true; the outcome of a call looked up by its name.
 */
import {
  type ActionStep,
  DeviceRole,
  DeviceType,
  HOME_CHANGE_MAX_TARGETS,
  type HomeChangeResult,
  type HomeProposal,
  HomeProposalSchema,
  type IScopedLogger,
  type OnForSpec,
} from '@dominevo/types'
import { TRPCError } from '@trpc/server'
import { describe, expect, it } from 'vitest'
import { device } from '../../home-read/__tests__/made-up-home.js'
import type { HomeDevice, HomeReads, HomeStatuses } from '../../home-read/ports.js'
import { type ChangePerson, createHomeChangeProvider } from '../home-change.provider.js'
import { createPendingChanges } from '../pending-changes.js'
import type { ChangePorts } from '../ports.js'
import { actionOf, command, type MadeUpChanges, madeUpChanges, quiet } from './made-up-changes.js'

const ANN: ChangePerson = { userId: 'u-ann', inPerson: true }

function world(over: Partial<ChangePorts> = {}, reads: Partial<HomeReads> = {}) {
  let clock = 1_000_000
  const ports: MadeUpChanges = madeUpChanges(over, reads)
  const pending = createPendingChanges(() => clock)
  const logged: { message: string; extra: unknown }[] = []
  const logger: IScopedLogger = {
    ...quiet,
    info: (message, extra) => logged.push({ message, extra }),
  }
  const as = (person: ChangePerson | null) =>
    createHomeChangeProvider({
      ports,
      pending,
      person,
      logger,
      now: () => clock,
      callTimeoutMs: 30,
    })
  return {
    ports,
    pending,
    logged,
    as,
    ann: as(ANN),
    pass: (ms: number) => {
      clock += ms
    },
  }
}

/** The made-up home with more devices in it, or with others in the place of its own. */
function homeWith(more: readonly HomeDevice[], statuses: HomeStatuses = {}): Partial<HomeReads> {
  const { reads } = madeUpChanges()
  const ids = more.map(({ id }) => id)
  return {
    devices: async () => [
      ...(await reads.devices()).filter(({ id }) => !ids.includes(id)),
      ...more,
    ],
    devicesWith: async (caps) => [...(await reads.devicesWith(caps)), ...ids],
    statuses: async (asked, caps) => ({ ...(await reads.statuses(asked, caps)), ...statuses }),
  }
}

const cardOf = (proposal: HomeProposal) => {
  expect(HomeProposalSchema.parse(proposal)).toEqual(proposal)
  if (proposal.status !== 'proposed') throw new Error(`not proposed: ${JSON.stringify(proposal)}`)
  return proposal
}
const shown = (proposal: HomeProposal) => cardOf(proposal).change.targets.map(({ name }) => name)
const CLIMATE = { mode: 'heat', target: 21, minTemp: 5, maxTemp: 30, tempStep: null }
const why = (proposal: HomeProposal) =>
  proposal.status === 'not_proposed' ? proposal.reason : proposal.status

describe('what is proposed', () => {
  it('names the lights that would change, as they are now, and changes nothing', async () => {
    const { ann, ports } = world()
    const card = cardOf(await ann.power({ on: false, name: 'luci' }))
    expect(card.change).toEqual({
      action: 'turn_off',
      value: null,
      unseen: false,
      does: null,
      targets: [
        {
          deviceId: 1,
          name: 'Luce tavolo',
          room: 'Cucina',
          kind: 'light',
          state: 'on',
          reading: { value: 60, unit: '%' },
        },
        {
          deviceId: 4,
          name: 'Lampada divano',
          room: 'Soggiorno',
          kind: 'light',
          state: 'on',
          reading: null,
        },
      ],
    })
    expect(card.hint).toContain('Luce cantina')
    expect(ports.made).toEqual([])
  })

  it('takes the lamps of a room and leaves its plugs alone, unless one is named', async () => {
    const { ann } = world()
    expect(shown(await ann.power({ on: false, room: 'cucina' }))).toEqual(['Luce tavolo'])
    expect(shown(await ann.power({ on: false, name: 'frigorifero' }))).toEqual([
      'Presa frigorifero',
    ])
  })

  it.each([
    [0, 'cover.close', 'close', null],
    [100, 'cover.open', 'open', null],
    [30, 'cover.setPosition', 'set_position', { value: 30, unit: '%' }],
  ] as const)('moves a shutter to %i', async (position, method, action, value) => {
    const { ann, ports } = world()
    const card = cardOf(await ann.cover({ position, name: 'tapparella' }))
    expect(card.change).toMatchObject({
      action,
      value,
      targets: [{ name: 'Tapparella soggiorno' }],
    })
    await ann.answer({ token: card.token, confirm: true })
    expect(ports.made).toMatchObject([
      { method, input: { deviceId: 7, ...(position === 30 ? { position } : {}) } },
    ])
  })

  it('runs an Action whose steps cannot be read, with the notice, once confirmed', async () => {
    const { ann, ports } = world({ actions: async () => [actionOf('Vacanza', null)] })
    const card = cardOf(await ann.run({ name: 'vacanza' }))
    expect(card.change).toMatchObject({ action: 'run', unseen: true, does: null })
    expect(ports.made).toEqual([])
    await ann.answer({ token: card.token, confirm: true })
    expect(ports.made).toMatchObject([{ method: 'actions.run' }])
  })

  it('shows what a thermostat is set to, not what it measures', async () => {
    const { ann, ports } = world()
    const card = cardOf(await ann.temperature({ degrees: 19.5 }))
    expect(card.change).toMatchObject({
      value: { value: 19.5, unit: '°C' },
      targets: [{ name: 'Termostato', reading: { value: 21, unit: '°C' } }],
    })
    // The lock of the home was not asked about: it is not named as left out.
    expect(card.hint).toBeNull()
    await ann.answer({ token: card.token, confirm: true })
    expect(ports.made).toMatchObject([
      { method: 'climateControl.setTarget', input: { deviceId: 5, target: 19.5 } },
    ])
  })

  it('runs a script, an automation or an Action, and says when it cannot see what it does', async () => {
    const { ann, ports } = world()
    const script = cardOf(await ann.run({ name: 'Buonanotte' }))
    expect(script.change).toMatchObject({ action: 'run', unseen: true })
    const film = cardOf(await ann.run({ name: 'la scena film' }))
    expect(film.change).toMatchObject({ targets: [{ name: 'Serata film' }], unseen: false })
    const sunset = cardOf(await ann.run({ name: 'luci al tramonto' }))
    for (const { token } of [script, film, sunset]) await ann.answer({ token, confirm: true })
    expect(ports.made.map(({ method, input }) => [method, input])).toEqual([
      ['scriptRunner.run', { deviceId: 22 }],
      ['actions.run', { actionId: 'internal:Serata film' }],
      ['automationControl.trigger', { deviceId: 23 }],
    ])
  })

  it('names the room of two that have one name', async () => {
    const twins = homeWith([
      device(40, 'Applique', DeviceType.Light, 'a-kitchen'),
      device(41, 'Applique', DeviceType.Light, 'a-garden'),
    ])
    const w = world(
      {
        make: ({ input }) =>
          input['deviceId'] === 41 ? Promise.reject(new Error('x')) : Promise.resolve(),
      },
      twins,
    )
    const card = cardOf(await w.ann.power({ on: true, name: 'applique' }))
    expect(shown(card)).toEqual(['Applique (Cucina)', 'Applique (Giardino)'])
    expect(await w.ann.answer({ token: card.token, confirm: true })).toMatchObject({
      failed: [{ name: 'Applique (Giardino)' }],
    })
    expect(w.pending.saidOf('u-ann')).toMatchObject([{ failed: ['Applique (Giardino)'] }])
  })

  it('sends the figure that is on the card', async () => {
    const { ann, ports } = world({}, homeWith([], { 5: { 'climate-control': CLIMATE } }))
    const card = cardOf(await ann.temperature({ degrees: 20.4567 }))
    expect(card.change.value).toEqual({ value: 20.5, unit: '°C' })
    await ann.answer({ token: card.token, confirm: true })
    expect(ports.made).toMatchObject([{ input: { deviceId: 5, target: 20.5 } }])
  })
})

describe('what an Action does, on its card', () => {
  const does = async (steps: ActionStep[], over: Partial<ChangePorts> = {}) => {
    const { ann } = world({ actions: async () => [actionOf('Prova', steps)], ...over })
    return cardOf(await ann.run({ name: 'Prova' })).change.does
  }

  it('is a few commands with their devices, and how many more', async () => {
    expect(await does([command('switch.off', 1, 4), command('cover.close', 7)])).toEqual({
      steps: ['Turn off Luce tavolo', 'Turn off Lampada divano', 'Close Tapparella soggiorno'],
      more: 0,
    })
    expect(
      await does([command('switch.off', 1, 2, 4), { kind: 'notify', targetId: 't', body: 'x' }]),
    ).toMatchObject({ more: 1 })
  })

  it('tells two of one name apart by their rooms, and counts both when it cannot', async () => {
    const twins = (second: string) =>
      homeWith([
        device(40, 'Applique', DeviceType.Light, 'a-kitchen'),
        device(41, 'Applique', DeviceType.Light, second),
      ])
    const actions = async () => [actionOf('Prova', [command('switch.off', 40, 41)])]
    const doesWith = async (reads: Partial<HomeReads>) =>
      cardOf(await world({ actions }, reads).ann.run({ name: 'Prova' })).change.does
    expect(await doesWith(twins('a-garden'))).toEqual({
      steps: ['Turn off Applique (Cucina)', 'Turn off Applique (Giardino)'],
      more: 0,
    })
    expect(await doesWith(twins('a-kitchen'))).toEqual({
      steps: ['Turn off Applique (Cucina)'],
      more: 1,
    })
  })

  it('counts each notification, and one command on one device once', async () => {
    const notify: ActionStep = { kind: 'notify', targetId: 't', body: 'x' }
    expect(await does([notify, notify])).toEqual({ steps: ['Send a notification'], more: 1 })
    expect(await does([command('switch.off', 1), command('switch.off', 1)])).toMatchObject({
      more: 0,
    })
  })

  it('has the figure of a command, or its bare name when that is not known yet', async () => {
    const move = (position: unknown): ActionStep => ({
      ...command('cover.position', 7),
      args: { position },
    })
    expect(await does([move(30)])).toMatchObject({
      steps: ['Move Tapparella soggiorno to 30% open'],
    })
    expect(await does([move('{{vars.x}}')])).toMatchObject({
      steps: ['Set position: Tapparella soggiorno'],
    })
  })

  it('says all the lights, with their area', async () => {
    const all = (areaId?: string): ActionStep => ({
      kind: 'command',
      target: { kind: 'domain', deviceType: DeviceType.Light, ...(areaId ? { areaId } : {}) },
      actionId: 'switch.off',
    })
    expect(await does([all()])).toMatchObject({ steps: ['Turn off all lights'] })
    expect(await does([all('a-kitchen')])).toMatchObject({ steps: ['Turn off all lights: Cucina'] })
  })

  it('leaves out a step that is switched off, with what is inside it', async () => {
    const steps: ActionStep[] = [
      command('switch.on', 1),
      { kind: 'parallel', enabled: false, steps: [command('cover.close', 7)] },
    ]
    expect(await does(steps)).toEqual({ steps: ['Turn on Luce tavolo'], more: 0 })
    expect(await does([{ kind: 'wait', seconds: 1 }])).toBeNull()
  })

  it('counts what this person does not see, without its name', async () => {
    const facts: ChangePorts['facts'] = async () =>
      new Map([
        [
          99,
          {
            type: DeviceType.Light,
            role: null,
            name: 'Luce studio',
            room: null,
            parentName: null,
            alsoCalled: [],
          },
        ],
      ])
    expect(await does([command('switch.on', 99)], { facts })).toEqual({ steps: [], more: 1 })
  })

  it('says when what it turns on goes off again', async () => {
    const on = (onFor: OnForSpec): ActionStep => ({ ...command('switch.on', 1), onFor })
    expect(await does([on({ seconds: 300 })])).toMatchObject({
      steps: ['Turn on Luce tavolo, off again after 5 minutes'],
    })
    expect(await does([on({ seconds: 5400 })], { lang: 'it' })).toMatchObject({
      steps: ['Accendi Luce tavolo, si spegne dopo 1 ora 30 minuti'],
    })
    expect(await does([on({ seconds: 60, whenAreaEmpty: true })])).toMatchObject({
      steps: ['Turn on Luce tavolo, off again after 1 minute, or when the area is empty'],
    })
    expect(await does([on({ seconds: { $var: 'm' }, unit: 'minutes' })])).toMatchObject({
      steps: ['Turn on Luce tavolo, off again after the time set in the action'],
    })
    // on for good and on for a time are two things
    expect(await does([command('switch.on', 1), on({ seconds: 300 })])).toMatchObject({
      steps: ['Turn on Luce tavolo', 'Turn on Luce tavolo, off again after 5 minutes'],
    })
  })

  it('a time does not open what a card may not turn on: a siren, a named way in, a fountain', async () => {
    const timed = (actionId: string, id: number): ActionStep => ({
      ...command(actionId, id),
      onFor: { seconds: 60 },
    })
    const reads = homeWith([
      device(40, 'Cancello', DeviceType.Switch, 'a-garden'),
      device(41, 'Fontanella', DeviceType.PetFountain, 'a-kitchen'),
    ])
    const ask = async (step: ActionStep) =>
      why(
        await world({ actions: async () => [actionOf('Prova', [step])] }, reads).ann.run({
          name: 'Prova',
        }),
      )
    expect(await ask(timed('switch.on', 21))).toBe('by_hand')
    expect(await ask(timed('switch.on', 40))).toBe('by_hand')
    expect(await ask(timed('petFountain.pumpOn', 41))).toBe('by_hand')
    expect(await ask(timed('switch.on', 1))).toBe('proposed')
  })

  it('is in the language of the person', async () => {
    expect(await does([command('switch.off', 1)], { lang: 'it' })).toMatchObject({
      steps: ['Spegni Luce tavolo'],
    })
  })
})

describe('what is asked back instead', () => {
  it('a name nobody has, with the nearest', async () => {
    const proposal = await world().ann.power({ on: true, name: 'abajur divanetto' })
    expect(proposal).toMatchObject({ status: 'not_proposed', reason: 'not_found' })
    expect(proposal.hint).toContain('Lampada divano')
  })

  it('neither a name nor a room, when there is more than one', async () => {
    const { ann } = world()
    expect(why(await ann.power({ on: false }))).toBe('which_one')
    expect(why(await ann.cover({ position: 0 }))).toBe('which_one')
  })

  it('what is so already, what is not reachable, what is too much at once', async () => {
    const { ann } = world()
    expect(why(await ann.power({ on: true, name: 'lampada divano' }))).toBe('already')
    expect(why(await ann.temperature({ degrees: 21 }))).toBe('already')
    expect(why(await ann.power({ on: true, name: 'luce cantina' }))).toBe('offline')
    const [lamp] = (await world().ports.reads.devices()).filter(({ id }) => id === 2)
    if (lamp === undefined) throw new Error('no lamp')
    const many = Array.from({ length: 11 }, (_, at) => ({
      ...lamp,
      id: 100 + at,
      name: `Faretto ${at}`,
    }))
    const crowd = world(
      {},
      {
        devices: async () => many,
        devicesWith: async () => many.map(({ id }) => id),
        statuses: async () => ({}),
      },
    )
    expect(why(await crowd.ann.power({ on: true, name: 'faretto' }))).toBe('too_many')
  })

  it('a figure the device does not take', async () => {
    const { ann } = world()
    expect(why(await ann.temperature({ degrees: 33 }))).toBe('out_of_range')
    expect(why(await ann.temperature({ degrees: 20.3 }))).toBe('out_of_range')
    // It reports no position: it opens and closes.
    expect(why(await ann.cover({ position: 40, name: 'tenda cucina' }))).toBe('cannot')
  })

  it('a thermostat that is off, or is not set to one temperature', async () => {
    for (const climate of [
      { mode: 'off', target: 21 },
      { mode: 'heat_cool', target: null },
    ]) {
      const { ann } = world({}, { statuses: async () => ({ 5: { 'climate-control': climate } }) })
      expect(why(await ann.temperature({ degrees: 20 }))).toBe('cannot')
    }
  })

  it('a switch that says it cannot be set', async () => {
    const { ann } = world({ switchOptions: async () => ({ supportsSetState: false }) })
    expect(why(await ann.power({ on: false, name: 'presa' }))).toBe('cannot')
  })
})

describe('a word for all of them', () => {
  it.each(['tutte le luci', 'all the lights', 'ogni luce'])('%j is "le luci"', async (name) => {
    const { ann } = world()
    const all = shown(await ann.power({ on: false, name }))
    expect(all).toEqual(shown(await ann.power({ on: false, name: 'le luci' })))
    expect(all.length).toBeGreaterThan(1)
  })

  it.each(['tutto', 'tutte', 'everything'])('%j alone finds nothing', async (name) => {
    const { ann } = world()
    expect(why(await ann.power({ on: false, name }))).toBe('not_found')
    expect(why(await ann.cover({ position: 0, name }))).toBe('not_found')
  })

  it.each(['tutte le serrature', 'tutte le sirene'])('%j stay by hand', async (name) => {
    expect(why(await world().ann.power({ on: true, name }))).toBe('by_hand')
  })

  it.each([
    'tutti i cancelli',
    'all the gates',
  ])('%j stay by hand, and no shutter moves for them', async (name) => {
    expect(why(await world().ann.cover({ position: 100, name }))).toBe('by_hand')
  })

  it('takes neither the curtain nor the garage door for "all blinds"', async () => {
    const answer = await world().ann.cover({ position: 0, name: 'all blinds' })
    expect(shown(answer)).toEqual(['Tapparella soggiorno'])
  })

  it('makes no card for more than the most at once', async () => {
    const crowd = (count: number) => {
      const lamps = Array.from({ length: count }, (_, at) =>
        device(100 + at, `Faretto ${at}`, DeviceType.Light, null),
      )
      return world(
        {},
        {
          devices: async () => lamps,
          devicesWith: async () => lamps.map(({ id }) => id),
          statuses: async () => ({}),
        },
      )
    }
    const change = { on: true, name: 'tutte le luci' }
    const most = await crowd(HOME_CHANGE_MAX_TARGETS).ann.power(change)
    expect(shown(most)).toHaveLength(HOME_CHANGE_MAX_TARGETS)
    expect(why(await crowd(HOME_CHANGE_MAX_TARGETS + 1).ann.power(change))).toBe('too_many')
  })
})

describe('a word for a kind of cover', () => {
  const cover = (id: number, name: string, role: DeviceRole | null, room = 'a-living') =>
    device(id, name, DeviceType.Cover, room, role === null ? {} : { role })
  const COVERS: readonly HomeDevice[] = [
    cover(60, 'Tapparella studio', DeviceRole.CoverShutter),
    cover(61, 'Est', DeviceRole.CoverBlind),
    cover(62, 'Tenda studio', DeviceRole.CoverCurtain, 'a-kitchen'),
    cover(63, 'Nord', DeviceRole.CoverCurtain),
    cover(64, 'Sole terrazza', DeviceRole.CoverAwning, 'a-garden'),
    cover(65, 'Tenda bagno', DeviceRole.CoverShutter),
    cover(66, 'Motore 1', null),
    cover(67, 'Portone', DeviceRole.CoverGarage, 'a-garage'),
    cover(68, 'Ovest', DeviceRole.CoverGate, 'a-garden'),
    cover(69, 'Tapparella sud', DeviceRole.CoverDoor),
    cover(70, 'cover_garage2', null),
  ]
  const only = (devices: readonly HomeDevice[]): Partial<HomeReads> => ({
    devices: async () => devices,
    devicesWith: async () => devices.map(({ id }) => id),
    statuses: async () => ({}),
  })
  const close = (name: string, devices = COVERS, room?: string) =>
    world({}, only(devices)).ann.cover({ position: 0, name, ...(room ? { room } : {}) })

  it.each([
    'tutte le tapparelle',
    'all blinds',
    'every shutter',
  ])('%j is every blind and shutter, whatever its name', async (name) => {
    expect(shown(await close(name)).toSorted()).toEqual(['Est', 'Tapparella studio', 'Tenda bagno'])
  })

  it.each([
    'tutte le tende',
    'all curtains',
  ])('%j moves no shutter, not even one that is called so', async (name) => {
    const answer = await close(name)
    const moved = shown(answer)
    expect(moved).toContain('Nord')
    expect(moved).toContain('Tenda studio')
    for (const other of ['Tenda bagno', 'Tapparella studio', 'Est']) {
      expect(moved).not.toContain(other)
    }
  })

  it('"le tende da sole" are the awnings', async () => {
    expect(shown(await close('le tende da sole'))).toEqual(['Sole terrazza'])
  })

  it('without a word for all, the one that has the name; the others of the kind are named', async () => {
    const answer = await close('la tapparella')
    expect(shown(answer)).toEqual(['Tapparella studio'])
    expect(answer).toMatchObject({ hint: expect.stringContaining('may be meant as well: Est') })
  })

  it('says which ones it left out: what nobody declared, and what is only by hand', async () => {
    const answer = await close('tutte le tapparelle')
    expect(answer).toMatchObject({
      hint: expect.stringMatching(
        /only by hand: (Tapparella sud, cover_garage2|cover_garage2, Tapparella sud)\..*not known what kind of cover it is: Motore 1\./,
      ),
    })
    expect(await close('tutte le tende')).toMatchObject({
      hint: expect.stringContaining('another kind of cover: Tenda bagno'),
    })
  })

  it('asks back when nobody declared any, and takes it by its name', async () => {
    const devices = [cover(66, 'Motore 1', null), cover(71, 'Motore 2', null)]
    const answer = await close('tutte le tapparelle', devices)
    expect(answer).toMatchObject({
      reason: 'which_one',
      hint: expect.stringContaining('Motore 1, Motore 2'),
    })
    expect(shown(await close('motore 1', devices))).toEqual(['Motore 1'])
  })

  it('takes every one of a room', async () => {
    expect(shown(await close('tutte le tapparelle del soggiorno')).toSorted()).toEqual([
      'Est',
      'Tapparella studio',
      'Tenda bagno',
    ])
  })

  it.each([
    'tutte le tapparelle',
    'tutte le tende',
    'all blinds',
    'all curtains',
    'tutte le porte',
    'tutti i portoni',
    'tutti i cancelli',
    'le serrande',
    'garage doors',
    'motore',
    'tutto',
  ])('%j never proposes a way in', async (name) => {
    const answer = await close(name)
    const moved = answer.status === 'proposed' ? shown(answer) : []
    for (const wayIn of ['Portone', 'Ovest', 'Tapparella sud', 'cover_garage2']) {
      expect(moved).not.toContain(wayIn)
    }
  })

  it.each([
    'tutte le tende e le tapparelle',
    'all the shutters and curtains',
    'tutte le tapparelle, le tende',
  ])('%j is every one of both kinds, and names what it left out', async (name) => {
    const answer = await close(name)
    const both = ['Est', 'Nord', 'Tapparella studio', 'Tenda bagno', 'Tenda studio']
    const moved = shown(answer)
    expect(moved).toEqual(expect.arrayContaining(both))
    for (const other of ['Motore 1', 'Portone', 'Ovest', 'Tapparella sud', 'cover_garage2']) {
      expect(moved).not.toContain(other)
    }
    expect(answer).toMatchObject({
      hint: expect.stringContaining('not known what kind of cover it is: Motore 1.'),
    })
  })

  it('two kinds of one room are those of that room, on either side of the "and"', async () => {
    const devices = [
      cover(61, 'Est', DeviceRole.CoverBlind),
      cover(63, 'Nord', DeviceRole.CoverCurtain),
      cover(72, 'Lato', DeviceRole.CoverBlind, 'a-kitchen'),
      cover(73, 'Alto', DeviceRole.CoverCurtain, 'a-kitchen'),
    ]
    for (const name of [
      'tutte le tende e le tapparelle del soggiorno',
      'tutte le tende del soggiorno e le tapparelle',
    ]) {
      expect(shown(await close(name, devices)).toSorted()).toEqual(['Est', 'Nord'])
    }
    const each = await close('le tende del soggiorno e le tapparelle della cucina', devices)
    expect(shown(each).toSorted()).toEqual(['Lato', 'Nord'])
  })

  it('says which of two kinds is not there', async () => {
    const answer = await close('tutte le tende e le tapparelle', [
      cover(63, 'Nord', DeviceRole.CoverCurtain),
    ])
    expect(shown(answer)).toEqual(['Nord'])
    expect(answer).toMatchObject({
      hint: expect.stringContaining('Nothing there fits: tapparelle'),
    })
  })

  it('an exact name goes before the kind, and is said to be of another one', async () => {
    const devices = [
      cover(74, 'Tenda', DeviceRole.CoverShutter),
      cover(63, 'Nord', DeviceRole.CoverCurtain),
    ]
    for (const name of ['tenda', 'la tenda']) {
      const answer = await close(name, devices)
      expect(shown(answer)).toEqual(['Tenda'])
      expect(answer).toMatchObject({
        hint: expect.stringMatching(/Declared as a shutter: Tenda\..*meant as well: Nord\./),
      })
    }
    expect(shown(await close('tutte le tende', devices))).toEqual(['Nord'])
  })

  it('a shutter with the exact name is proposed beside a garage door', async () => {
    const devices = [
      cover(75, 'Serranda garage', DeviceRole.CoverShutter, 'a-garage'),
      cover(76, 'Basculante', DeviceRole.CoverGarage, 'a-garage'),
    ]
    for (const name of ['Serranda garage', 'la serranda del garage']) {
      expect(shown(await close(name, devices))).toEqual(['Serranda garage'])
    }
  })

  it.each([
    [DeviceRole.CoverGarage, 'Serranda garage'],
    [DeviceRole.CoverGate, 'Tenda'],
    [DeviceRole.CoverDoor, 'Tapparella'],
    [null, 'Serranda garage'],
  ])('a way in (%s) stays by hand by its exact name %s', async (role, name) => {
    const devices = [cover(77, name, role), cover(61, 'Est', DeviceRole.CoverBlind)]
    expect(await close(name, devices)).toMatchObject({ reason: 'by_hand', about: name })
  })

  it('an exact name is judged again at the yes', async () => {
    let role: DeviceRole = DeviceRole.CoverShutter
    const w = world(
      {},
      {
        ...only([]),
        devices: async () => [cover(74, 'Tenda', role)],
        devicesWith: async () => [74],
      },
    )
    const card = cardOf(await w.ann.cover({ position: 100, name: 'tenda' }))
    role = DeviceRole.CoverGarage
    await w.ann.answer({ token: card.token, confirm: true })
    expect(w.ports.made).toEqual([])
  })

  it('the word for a kind and the name of one that nobody declared mean that one', async () => {
    const est = cover(78, 'Est', null)
    const others = [cover(66, 'Motore 1', null), cover(63, 'Nord', DeviceRole.CoverCurtain)]
    expect(shown(await close('tapparella est', [est, ...others]))).toEqual(['Est'])
    // Two of that name, a room only, or a name that says another kind: it asks back.
    const two = [est, cover(79, 'Est cucina', null)]
    expect(why(await close('tapparella est', two))).toBe('which_one')
    expect(why(await close('tapparella soggiorno', others))).toBe('which_one')
    expect(why(await close('tapparella est', [cover(80, 'Tenda est', null)]))).toBe('which_one')
  })

  it('a match by name of another declared kind says what it is', async () => {
    const answer = await close('la tenda', [cover(81, 'Tenda sala', DeviceRole.CoverShutter)])
    expect(shown(answer)).toEqual(['Tenda sala'])
    expect(answer).toMatchObject({
      hint: expect.stringContaining('Declared as a shutter: Tenda sala.'),
    })
  })

  it('a cover nobody declared is left out by every word for a kind, and named', async () => {
    const devices = [
      cover(66, 'Motore 1', null, 'a-kitchen'),
      cover(61, 'Est', DeviceRole.CoverBlind),
    ]
    for (const name of ['tutte le tapparelle', 'le tapparelle', 'all blinds and curtains']) {
      const answer = await close(name, devices)
      expect(shown(answer)).toEqual(['Est'])
      expect(answer).toMatchObject({ hint: expect.stringContaining('Motore 1') })
    }
  })

  describe('one kind in a room', () => {
    const HOME = [
      cover(63, 'Nord', DeviceRole.CoverCurtain, 'a-kitchen'),
      cover(61, 'Est', DeviceRole.CoverBlind),
      cover(82, 'Ovest', DeviceRole.CoverShutter),
    ]

    it.each([
      'tutte le tapparelle',
      'le tapparelle',
      'all blinds',
      'tapparella est',
    ])('%j moves none of another room, and names what the room has', async (name) => {
      const answer = await close(name, HOME, 'Cucina')
      expect(answer).toMatchObject({
        reason: 'not_found',
        hint: expect.stringMatching(/Not in Cucina: .*The covers are: Nord\./),
      })
    })

    it('names those of the home when the room has none', async () => {
      const lamp = device(1, 'Luce tavolo', DeviceType.Light, 'a-garage')
      expect(await close('le tapparelle', [...HOME, lamp], 'Garage')).toMatchObject({
        reason: 'not_found',
        hint: expect.stringMatching(/Not in Garage: .*Nord, Est, Ovest/),
      })
    })

    it('takes those of the room', async () => {
      const here = cover(88, 'Lato', null, 'a-kitchen')
      expect(shown(await close('tutte le tende', HOME, 'Cucina'))).toEqual(['Nord'])
      expect(shown(await close('lato', [...HOME, here], 'Cucina'))).toEqual(['Lato'])
    })

    it('takes the one cover with the exact name from another room, and says so', async () => {
      const answer = await close('est', HOME, 'Cucina')
      expect(shown(answer)).toEqual(['Est'])
      expect(answer).toMatchObject({ hint: expect.stringContaining('Not in Cucina') })
      const two = [...HOME, cover(89, 'Est', DeviceRole.CoverBlind, 'a-garden')]
      expect(why(await close('est', two, 'Cucina'))).toBe('not_found')
    })

    it('a lamp is still found in another room by its name', async () => {
      const answer = await world().ann.power({ on: false, name: 'luce tavolo', room: 'soggiorno' })
      expect(shown(answer)).toEqual(['Luce tavolo'])
    })
  })

  it('names a cover that was left out once', async () => {
    const answer = await close('le tende e le tapparelle', [
      cover(90, 'Tenda sala', DeviceRole.CoverCurtain),
      cover(91, 'Vorhang ovest', null),
      cover(61, 'Est', DeviceRole.CoverBlind),
    ])
    expect(shown(answer).toSorted()).toEqual(['Est', 'Tenda sala'])
    expect(answer).toMatchObject({
      hint: 'Left out, it is not known what kind of cover it is: Vorhang ovest. Say so.',
    })
  })

  it('asks which cover is meant without a word on kinds when one was a place', async () => {
    const answer = await close('tapparelle finestra', [cover(61, 'Est', DeviceRole.CoverBlind)])
    expect(answer).toMatchObject({ reason: 'which_one', hint: expect.stringContaining('Est') })
    expect(answer).not.toMatchObject({ hint: expect.stringContaining('Two kinds') })
  })

  describe('two kinds at once', () => {
    const BOTH = [
      cover(63, 'Nord', DeviceRole.CoverCurtain, 'a-kitchen'),
      cover(61, 'Est', DeviceRole.CoverBlind),
      cover(82, 'Ovest', DeviceRole.CoverShutter),
    ]

    it('in a room, moves none of another room and says which kind is not there', async () => {
      for (const name of ['le tende e le tapparelle', 'tutte le tende e le tapparelle']) {
        const answer = await close(name, BOTH, 'Cucina')
        expect(shown(answer)).toEqual(['Nord'])
        expect(answer).toMatchObject({ hint: expect.stringContaining('Not in Cucina: tapparelle') })
      }
      const inName = await close('le tende e le tapparelle della cucina', BOTH)
      expect(shown(inName)).toEqual(['Nord'])
      expect(inName).toMatchObject({ hint: expect.stringContaining('tapparelle cucina') })
      const none = await close('le tende e le tapparelle', BOTH, 'Garage')
      expect(why(none)).toBe('not_found')
    })

    it('in a room without either, proposes nothing and names what is where', async () => {
      const lamp = device(1, 'Luce tavolo', DeviceType.Light, 'a-garage')
      expect(await close('le tende e le tapparelle', [...BOTH, lamp], 'Garage')).toMatchObject({
        reason: 'not_found',
        hint: expect.stringMatching(/Not in Garage: tende, tapparelle.*Nord, Est, Ovest/),
      })
    })

    it('an "e" inside the name of a room or of a device joins no kinds', async () => {
      const devices = [
        cover(63, 'Nord', DeviceRole.CoverCurtain, 'a-both'),
        cover(61, 'Est', DeviceRole.CoverBlind, 'a-both'),
        cover(82, 'Ovest', DeviceRole.CoverShutter),
        cover(83, 'Tapparella e tenda', DeviceRole.CoverShutter, 'a-both'),
      ]
      const areas = async () => [
        { id: 'a-both', name: 'Sala e cucina' },
        { id: 'a-living', name: 'Soggiorno' },
      ]
      const { ann } = world({}, { ...only(devices), areas })
      const answer = await ann.cover({
        position: 0,
        name: 'tutte le tende e le tapparelle di sala e cucina',
      })
      expect(shown(answer).toSorted()).toEqual(['Est', 'Nord', 'Tapparella e tenda'])
      const one = await ann.cover({ position: 0, name: 'tapparella e tenda' })
      expect(shown(one)).toEqual(['Tapparella e tenda'])
    })

    it('a device called with a joiner alone does not join the kinds', async () => {
      const devices = [...BOTH, cover(93, 'E', DeviceRole.CoverAwning)]
      const answer = await close('tutte le tapparelle e le tende da sole', devices)
      expect(shown(answer).toSorted()).toEqual(['E', 'Est', 'Ovest'])
    })

    it('without an "and" asks back with what there is, and guesses none', async () => {
      const rollo = cover(84, 'Rollo camera', null)
      for (const name of ['tende tapparelle', 'tutte le tende tapparelle']) {
        expect(await close(name, [...BOTH, rollo])).toMatchObject({
          reason: 'which_one',
          hint: expect.stringMatching(/Nord.*Est.*Ovest/),
        })
      }
    })

    it('a second kind that is the name or the room of one cover says which', async () => {
      const devices = [
        ...BOTH,
        cover(85, 'Finestra cucina', DeviceRole.CoverShutter, 'a-kitchen'),
        cover(86, 'Finestra', DeviceRole.CoverBlind),
      ]
      expect(shown(await close('tapparella finestra cucina', devices))).toEqual(['Finestra cucina'])
      expect(shown(await close('la tapparella della finestra del soggiorno', devices))).toEqual([
        'Finestra',
      ])
    })

    it('with a way in, proposes the others and says the way in is by hand', async () => {
      const gate = cover(87, 'Cancello', DeviceRole.CoverGate, 'a-garden')
      for (const name of ['le tapparelle e i cancelli', 'tutti i cancelli e le tapparelle']) {
        for (const way of [gate, { ...gate, name: 'Sud' }]) {
          const answer = await close(name, [...BOTH, way])
          expect(shown(answer).toSorted()).toEqual(['Est', 'Ovest'])
          expect(answer).toMatchObject({
            hint: expect.stringContaining(`only by hand: ${way.name}.`),
          })
          expect(answer).not.toMatchObject({ hint: expect.stringContaining('meant as well') })
        }
      }
      const without = await close('le tapparelle e i cancelli', BOTH)
      expect(shown(without).toSorted()).toEqual(['Est', 'Ovest'])
      expect(without).toMatchObject({ hint: expect.stringContaining('fits: cancelli') })
      expect(why(await close('le tapparelle e i cancelli', [gate]))).toBe('by_hand')
    })
  })

  it('a role this person is not told still decides', async () => {
    const told = COVERS.map(({ role: _, ...device }) => device)
    const roles = new Map(COVERS.map(({ id, role }) => [id, role ?? null]))
    const ports = world({}, only(told)).ports
    const answer = await world(
      {
        facts: async (ids) =>
          new Map(
            [...(await ports.facts(ids))].map(([id, facts]) => [
              id,
              { ...facts, role: roles.get(id) ?? null },
            ]),
          ),
      },
      only(told),
    ).ann.cover({ position: 100, name: 'tutte le tende' })
    expect(shown(answer).toSorted()).toEqual(['Nord', 'Sole terrazza', 'Tenda studio'])
  })
})

describe('words for a way in', () => {
  const lamp = device(1, 'Luce tavolo', DeviceType.Light, null)
  const garage = (over: Partial<HomeDevice> = {}) =>
    device(90, 'Basculante', DeviceType.Cover, null, { role: DeviceRole.CoverGarage, ...over })

  it.each([
    'garage doors',
    'all the garage doors',
    'le porte del garage',
  ])('%j is by hand where there is one, and not "not found"', async (name) => {
    for (const reads of [{}, { devices: async () => [lamp, garage()] }]) {
      expect(why(await world({}, reads).ann.cover({ position: 100, name }))).toBe('by_hand')
    }
  })

  it('is by hand also for a person who is not told the role', async () => {
    const told = [lamp, garage({ role: undefined })]
    const { ports } = world({}, { devices: async () => told })
    const { ann } = world(
      {
        facts: async (ids) =>
          new Map(
            [...(await ports.facts(ids))].map(([id, facts]) => [
              id,
              id === 90 ? { ...facts, role: DeviceRole.CoverGarage } : facts,
            ]),
          ),
      },
      { devices: async () => told },
    )
    expect(why(await ann.cover({ position: 100, name: 'garage doors' }))).toBe('by_hand')
  })

  it('is not found where there is none, and names what there is', async () => {
    const answer = await world({}, { devices: async () => [lamp] }).ann.cover({
      position: 100,
      name: 'garage doors',
    })
    expect(answer).toMatchObject({
      reason: 'not_found',
      hint: expect.stringContaining('Luce tavolo'),
    })
  })

  it('a lamp or a temperature asked for so is by hand only when it is one', async () => {
    const near = [
      device(9, 'Camera garage', DeviceType.Camera, null),
      device(91, 'Lato', DeviceType.Cover, 'a-garage', { role: DeviceRole.CoverShutter }),
    ]
    for (const devices of [near.slice(0, 1), near.slice(1)]) {
      const { ann } = world({}, { devices: async () => devices })
      expect(why(await ann.power({ on: true, name: 'garage' }))).toBe('cannot')
      expect(why(await ann.temperature({ degrees: 20, name: 'garage' }))).toBe('cannot')
    }
    const { ann } = world({}, { devices: async () => [lamp] })
    expect(why(await ann.power({ on: true, name: 'garage' }))).toBe('not_found')
    expect(why(await ann.temperature({ degrees: 20, name: 'garage' }))).toBe('not_found')
    expect(why(await world().ann.power({ on: true, name: 'garage doors' }))).toBe('by_hand')
  })
})

describe('what stays in the hands of the person', () => {
  it('a lock, a siren and a garage door, by name', async () => {
    const { ann } = world()
    expect(await ann.power({ on: true, name: 'porta ingresso' })).toMatchObject({
      reason: 'by_hand',
      about: 'Porta ingresso',
    })
    expect(why(await ann.power({ on: true, name: 'sirena' }))).toBe('by_hand')
    expect(await ann.power({ on: true, name: 'sirena' })).toMatchObject({
      hint: expect.stringContaining('do not offer to do it'),
    })
    for (const position of [0, 50, 100]) {
      expect(why(await ann.cover({ position, name: 'portone' }))).toBe('by_hand')
    }
    expect(why(await ann.cover({ position: 100, room: 'garage' }))).toBe('by_hand')
    // The words for a gate fit every cover by its kind: with none of that name, no shutter moves for it.
    expect(why(await ann.cover({ position: 100, name: 'il cancello' }))).toBe('by_hand')
  })

  it('a device of which the hub does not know what it is', async () => {
    const { ann } = world({ facts: async () => new Map() })
    expect(why(await ann.power({ on: false, name: 'luce tavolo' }))).toBe('cannot')
    expect(why(await ann.cover({ position: 0, name: 'tapparella' }))).toBe('cannot')
  })

  it.each<[string, ActionStep[]]>([
    ['opens the garage', [command('cover.open', 8)]],
    ['unlocks', [command('lock.unlock', 6)]],
    ['sounds a siren that is a switch', [command('switch.on', 21)]],
    ['runs another one', [{ kind: 'action', actionId: 'internal:x' }]],
    [
      'opens it inside a group',
      [{ kind: 'parallel', steps: [command('switch.on', 1), command('cover.open', 8)] }],
    ],
    [
      'moves every cover there is',
      [{ kind: 'command', target: { kind: 'domain' }, actionId: 'cover.open' }],
    ],
  ])('an Action that %s', async (_, steps) => {
    const { ann } = world({ actions: async () => [actionOf('Prova', steps)] })
    expect(why(await ann.run({ name: 'Prova' }))).toBe('by_hand')
  })

  describe('a way in that says so by its name, its room or what it belongs to', () => {
    const covers = homeWith([
      device(40, 'Cancello', DeviceType.Cover, 'a-garden'),
      device(41, 'cover_garage2', DeviceType.Cover, null),
      device(42, 'Einfahrtstor', DeviceType.Cover, null),
      device(43, 'Serranda', DeviceType.Cover, 'a-garage'),
      device(44, 'Relè cancello', DeviceType.Switch, 'a-kitchen'),
      device(45, 'Relè', DeviceType.Switch, 'a-garage'),
      device(48, 'Passo carraio', DeviceType.Cover, null),
      device(49, 'Hauseingang', DeviceType.Cover, null),
      device(50, 'Scheda cancello', DeviceType.Generic, null),
      device(51, 'Canale 1', DeviceType.Switch, 'a-kitchen', { parentDeviceId: 50 }),
      device(52, 'Motore 1', DeviceType.Cover, 'a-kitchen', { parentDeviceId: 50 }),
      device(53, 'Apri cancello', DeviceType.Switch, null, { role: DeviceRole.BinaryHelper }),
      device(54, 'Ingresso', DeviceType.Switch, 'a-kitchen'),
    ])

    it.each([
      'Cancello',
      'cover_garage2',
      'Einfahrtstor',
      'Serranda',
      'Passo carraio',
      'Hauseingang',
      'Motore 1',
    ])('a cover: %s', async (name) => {
      const { ann } = world({}, covers)
      expect(why(await ann.cover({ position: 100, name }))).toBe('by_hand')
    })

    it('a cover asked for by its room only', async () => {
      const { ann } = world({}, covers)
      expect(why(await ann.cover({ position: 100, room: 'giardino' }))).toBe('by_hand')
    })

    it.each([
      'relè cancello',
      'canale 1',
      'apri cancello',
      'ingresso',
    ])('a switch: %s', async (name) => {
      expect(why(await world({}, covers).ann.power({ on: true, name }))).toBe('by_hand')
    })

    it('a switch, by its room', async () => {
      const { ann } = world({}, covers)
      expect(why(await ann.power({ on: true, room: 'garage', name: 'relè' }))).toBe('by_hand')
    })

    it('not a lamp, a shutter or a thermostat of the hall, nor a helper of another name', async () => {
      const hall = { areaId: null, location: 'Ingresso' }
      const climate = { mode: 'heat', target: 21, minTemp: 5, maxTemp: 30, tempStep: null }
      const reads = homeWith(
        [
          device(46, 'Applique', DeviceType.Light, null, hall),
          device(47, 'Persiana', DeviceType.Cover, null, {
            ...hall,
            role: DeviceRole.CoverShutter,
          }),
          device(48, 'Radiatore', DeviceType.Climate, null, hall),
          device(49, 'Ospiti', DeviceType.Switch, null, { role: DeviceRole.BinaryHelper }),
        ],
        { 48: { 'climate-control': climate } },
      )
      const { ann } = world({}, reads)
      expect(shown(await ann.power({ on: true, name: 'applique' }))).toEqual(['Applique'])
      expect(shown(await ann.power({ on: true, room: 'ingresso' }))).toEqual(['Applique'])
      expect(shown(await ann.cover({ position: 0, name: 'tapparella ingresso' }))).toEqual([
        'Persiana',
      ])
      expect(shown(await ann.temperature({ degrees: 20, name: 'termostato ingresso' }))).toEqual([
        'Radiatore',
      ])
      expect(shown(await ann.power({ on: true, name: 'ospiti' }))).toEqual(['Ospiti'])
    })

    it('not a lamp or a plug that says it is one', async () => {
      const reads = homeWith([
        device(46, 'Presa garage', DeviceType.Switch, 'a-garage', { role: DeviceRole.Outlet }),
        device(47, 'Luce porta', DeviceType.Light, 'a-garage'),
      ])
      const { ann } = world({}, reads)
      expect(shown(await ann.power({ on: true, name: 'presa garage' }))).toEqual(['Presa garage'])
      expect(shown(await ann.power({ on: true, name: 'luce porta' }))).toEqual(['Luce porta'])
    })

    it.each([
      ['cover.open', 40],
      ['cover.position', 43],
      ['switch.on', 44],
      ['switch.on', 51],
      ['switch.on', 53],
    ])('an Action with %s on it', async (actionId, id) => {
      const { ann } = world(
        { actions: async () => [actionOf('Prova', [command(actionId, id)])] },
        covers,
      )
      expect(why(await ann.run({ name: 'Prova' }))).toBe('by_hand')
    })

    it.each([
      'Tapparella porta finestra',
      'Tenda motore',
      'Ventilator',
      'Outdoor blind',
    ])('not a shutter called %s', async (name) => {
      const reads = homeWith([device(40, name, DeviceType.Cover, 'a-kitchen')], {
        40: { cover: { state: 'closed', position: 0, lastChangedAt: 1 } },
      })
      expect(shown(await world({}, reads).ann.cover({ position: 100, name }))).toEqual([name])
    })
  })

  it.each([
    DeviceRole.ClimateVehicle,
    DeviceRole.ClimateHeatPumpCircuit,
  ])('the temperature of a %s', async (role) => {
    const reads = homeWith([device(5, 'Clima', DeviceType.Climate, null, { role })])
    expect(why(await world({}, reads).ann.temperature({ degrees: 20, name: 'clima' }))).toBe(
      'cannot',
    )
    const set: ActionStep = {
      ...command('climate.targetHumidity', 5),
      args: { targetHumidity: 40 },
    }
    const run = world({ actions: async () => [actionOf('Prova', [set])] }, reads)
    expect(why(await run.ann.run({ name: 'Prova' }))).toBe('by_hand')
  })

  it('an Action that asks for values', async () => {
    const variables = [{ name: 'x', type: 'string' as const, required: true }]
    const { ann } = world({ actions: async () => [actionOf('Prova', [], { variables })] })
    expect(why(await ann.run({ name: 'Prova' }))).toBe('cannot')
  })

  it('what this person may not do', async () => {
    const { ann } = world({ may: ({ input }) => input['deviceId'] === 1 })
    expect(await ann.power({ on: false, name: 'lampada divano' })).toMatchObject({
      reason: 'not_allowed',
      about: 'Lampada divano',
    })
    const both = cardOf(await ann.power({ on: false, name: 'luci' }))
    expect(both.change.targets.map(({ name }) => name)).toEqual(['Luce tavolo'])
    expect(both.hint).toContain('Lampada divano')
    expect(why(await ann.run({ name: 'Buonanotte' }))).toBe('not_allowed')
  })
})

describe('the answer', () => {
  const GONE: HomeChangeResult = { end: 'gone', atMs: null, failed: [] }
  const proposed = async (w: ReturnType<typeof world>) =>
    cardOf(await w.ann.power({ on: false, name: 'luce tavolo' })).token

  it('makes what the card showed, once, and tells a second tap how it ended', async () => {
    const w = world()
    const token = await proposed(w)
    const taps = await Promise.all([
      w.ann.answer({ token, confirm: true }),
      w.ann.answer({ token, confirm: true }),
    ])
    expect(taps[0]).toEqual({ end: 'done', atMs: 1_000_000, failed: [] })
    expect(taps[1]).toEqual(taps[0])
    expect(await w.ann.answer({ token, confirm: false })).toEqual(taps[0])
    expect(w.ports.made).toHaveLength(1)
  })

  it('runs what was shown, not what the same words would mean now', async () => {
    const base = madeUpChanges()
    let swapped = false
    const w = world(
      {},
      {
        devices: async () =>
          (await base.reads.devices()).map((one) => {
            if (!swapped || (one.id !== 1 && one.id !== 2)) return one
            return { ...one, name: one.id === 1 ? 'Luce piano' : 'Luce tavolo' }
          }),
      },
    )
    const token = await proposed(w)
    swapped = true
    await w.ann.answer({ token, confirm: true })
    expect(w.ports.made.map(({ input }) => input)).toEqual([{ deviceId: 1, on: false }])
  })

  it('changes nothing without a token of this person that still stands', async () => {
    const w = world()
    const token = await proposed(w)
    const bob = w.as({ userId: 'u-bob', inPerson: true })
    expect(await w.ann.answer({ token: 'made-up', confirm: true })).toEqual(GONE)
    expect(await bob.answer({ token, confirm: true })).toEqual(GONE)
    w.pass(2 * 60_000)
    expect(await w.ann.answer({ token, confirm: true })).toEqual(GONE)
    expect(w.ports.made).toEqual([])
  })

  it('is only a person’s, from their own session', async () => {
    const w = world()
    const token = await proposed(w)
    for (const other of [null, { userId: 'u-ann', inPerson: false }]) {
      await expect(w.as(other).answer({ token, confirm: true })).rejects.toThrow(TRPCError)
    }
    await expect(w.as(null).power({ on: true, name: 'luce piano' })).rejects.toThrow(TRPCError)
    expect(w.ports.made).toEqual([])
  })

  it('a no makes nothing, for good', async () => {
    const w = world()
    const token = await proposed(w)
    expect(await w.ann.answer({ token, confirm: false })).toMatchObject({ end: 'declined' })
    expect(await w.ann.answer({ token, confirm: true })).toMatchObject({ end: 'declined' })
    expect(w.ports.made).toEqual([])
  })

  it('names what did not change: refused, silent, failed', async () => {
    const w = world({
      make: ({ input }) =>
        input['deviceId'] === 1
          ? Promise.reject(new TRPCError({ code: 'FORBIDDEN' }))
          : new Promise(() => undefined),
    })
    const { token } = cardOf(await w.ann.power({ on: false, name: 'luci' }))
    expect(await w.ann.answer({ token, confirm: true })).toMatchObject({
      end: 'failed',
      failed: [
        { name: 'Luce tavolo', reason: 'refused' },
        { name: 'Lampada divano', reason: 'no_answer' },
      ],
    })
    const some = world({
      make: ({ input }) =>
        input['deviceId'] === 1 ? Promise.resolve() : Promise.reject(new Error('x')),
    })
    const card = cardOf(await some.ann.power({ on: false, name: 'luci' }))
    expect(await some.ann.answer({ token: card.token, confirm: true })).toMatchObject({
      end: 'partly',
      failed: [{ name: 'Lampada divano', reason: 'failed' }],
    })
  })

  it('does not run an Action that was edited while its card waited', async () => {
    let steps = [command('switch.off', 1)]
    const w = world({ actions: async () => [actionOf('Prova', steps)] })
    const { token } = cardOf(await w.ann.run({ name: 'Prova' }))
    steps = [command('switch.off', 4)]
    expect(await w.ann.answer({ token, confirm: true })).toMatchObject({
      failed: [{ name: 'Prova', reason: 'changed' }],
    })
    expect(w.ports.made).toEqual([])
  })

  it.each([
    ['a lamp that is a siren by now', { role: DeviceRole.Siren, type: DeviceType.Switch }],
    ['a device of another type', { type: DeviceType.Lock }],
  ])('looks again at what it is: %s', async (_, now) => {
    let later = false
    const base = madeUpChanges()
    const w = world({
      facts: async (ids) => {
        const facts = await base.facts(ids)
        return new Map([...facts].map(([id, one]) => [id, later ? { ...one, ...now } : one]))
      },
    })
    const token = await proposed(w)
    later = true
    expect(await w.ann.answer({ token, confirm: true })).toMatchObject({
      end: 'failed',
      failed: [{ name: 'Luce tavolo', reason: 'changed' }],
    })
    expect(w.ports.made).toEqual([])
  })

  it('looks again at a shutter, a thermostat, a script and a switch that says it cannot be set', async () => {
    let later = false
    const base = madeUpChanges()
    const w = world({
      switchOptions: async () => ({ supportsSetState: !later }),
      facts: async (ids) => {
        const facts = await base.facts(ids)
        return new Map(
          [...facts].map(([id, one]) => [
            id,
            later && id !== 1 ? { ...one, type: DeviceType.Lock } : one,
          ]),
        )
      },
    })
    const cards = [
      await w.ann.power({ on: false, name: 'luce tavolo' }),
      await w.ann.cover({ position: 0, name: 'tapparella' }),
      await w.ann.temperature({ degrees: 19 }),
      await w.ann.run({ name: 'Buonanotte' }),
      await w.ann.run({ name: 'Luci al tramonto' }),
    ].map(cardOf)
    later = true
    for (const { token } of cards) {
      expect(await w.ann.answer({ token, confirm: true })).toMatchObject({
        failed: [{ reason: 'changed' }],
      })
    }
    expect(w.ports.made).toEqual([])
  })

  it('looks again at what the person may do', async () => {
    let allowed = true
    const w = world({ may: () => allowed })
    const token = await proposed(w)
    allowed = false
    expect(await w.ann.answer({ token, confirm: true })).toMatchObject({ end: 'refused' })
    expect(w.ports.made).toEqual([])
  })

  it('has the outcome of each device in the log, whatever they are called', async () => {
    const w = world(
      {
        make: ({ input }) =>
          input['deviceId'] === 41 ? Promise.reject(new Error('x')) : Promise.resolve(),
      },
      homeWith([
        device(40, 'Applique', DeviceType.Light, 'a-kitchen'),
        device(41, 'Applique', DeviceType.Light, 'a-kitchen'),
      ]),
    )
    const { token } = cardOf(await w.ann.power({ on: true, name: 'applique' }))
    await w.ann.answer({ token, confirm: true })
    expect(w.logged).toMatchObject([
      { extra: { tags: { deviceId: 40 }, meta: { outcome: 'done' } } },
      { extra: { tags: { deviceId: 41 }, meta: { outcome: 'failed' } } },
    ])
  })

  it('is in the log of each device, with who and what', async () => {
    const w = world()
    await w.ann.answer({ token: await proposed(w), confirm: true })
    expect(w.logged).toMatchObject([
      { extra: { tags: { deviceId: 1 }, meta: { userId: 'u-ann', outcome: 'done' } } },
    ])
    expect(JSON.stringify(w.logged)).not.toContain('Luce')
  })
})

describe('what became of the changes', () => {
  it('is told to the next question of that person, for a few minutes', async () => {
    const w = world()
    const no = cardOf(await w.ann.power({ on: false, name: 'luce tavolo' }))
    await w.ann.answer({ token: no.token, confirm: false })
    w.pass(60_000)
    cardOf(await w.ann.cover({ position: 0, name: 'tapparella' }))
    expect(w.pending.saidOf('u-ann')).toEqual([
      { action: 'turn_off', value: null, names: ['Luce tavolo'], became: 'declined', failed: [] },
      {
        action: 'close',
        value: null,
        names: ['Tapparella soggiorno'],
        became: 'waiting',
        failed: [],
      },
    ])
    expect(w.pending.saidOf('u-bob')).toEqual([])
    w.pass(2 * 60_000)
    expect(w.pending.saidOf('u-ann').map(({ became }) => became)).toEqual(['declined', 'expired'])
    w.pass(10 * 60_000)
    expect(w.pending.saidOf('u-ann')).toEqual([])
  })
})
