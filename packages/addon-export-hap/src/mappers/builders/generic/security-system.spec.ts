import type { IScopedLogger } from '@dominevo/types'
import { userError } from '@dominevo/types'
import { Accessory, Characteristic, HAPStatus, Service } from '@homebridge/hap-nodejs'
import { describe, expect, it, vi } from 'vitest'
import { boundaryFake } from '../../../__tests__/boundary-fake.js'
import type { BuilderContext } from '../../types.js'
import {
  buildSecuritySystem,
  homeKitRefusesForCode,
  securityUpdatesFor,
} from './security-system.js'

const C = Characteristic.SecuritySystemCurrentState
const T = Characteristic.SecuritySystemTargetState

const status = (state: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  state,
  availableModes: ['home', 'away', 'night'],
  codeRequired: false,
  lastChangedAt: 1,
  ...extra,
})

describe('securityUpdatesFor — a cap status becomes characteristic writes', () => {
  it('writes both characteristics for a settled arm, and remembers the mode', () => {
    const out = securityUpdatesFor(status('armed_away'), null)
    expect(out.updates).toEqual([
      { characteristic: Characteristic.SecuritySystemCurrentState, value: C.AWAY_ARM },
      { characteristic: Characteristic.SecuritySystemTargetState, value: T.AWAY_ARM },
    ])
    expect(out.memo).toBe('armed_away')
  })

  it('keeps the remembered mode through a transition that does not carry one', () => {
    // `triggered` says nothing about what the panel was armed to; the memo is
    // the only thing that does, and dropping it here would blank the target.
    const out = securityUpdatesFor(status('triggered'), 'armed_night')
    expect(out.memo).toBe('armed_night')
    expect(out.updates).toEqual([
      { characteristic: Characteristic.SecuritySystemCurrentState, value: C.ALARM_TRIGGERED },
      { characteristic: Characteristic.SecuritySystemTargetState, value: T.NIGHT_ARM },
    ])
  })

  it('FORGETS the mode once the panel is disarmed', () => {
    // A memo that outlives the disarm makes the next `arming` claim a target
    // the operator never asked for.
    expect(securityUpdatesFor(status('disarmed'), 'armed_away').memo).toBeNull()
  })

  it('omits the target characteristic entirely when there is nothing true to write', () => {
    // `null` from `securityStateFor` means DO NOT WRITE — never a fallback to
    // DISARM, which would tell iOS somebody disarmed a sounding alarm.
    const out = securityUpdatesFor(status('triggered'), null)
    expect(out.updates).toEqual([
      { characteristic: Characteristic.SecuritySystemCurrentState, value: C.ALARM_TRIGGERED },
    ])
  })

  it('yields NO updates and keeps the memo when the payload is not a panel status', () => {
    // The cap's own schema is the only source of truth about the shape. A
    // payload that fails it must not move a characteristic, and must not
    // destroy what we knew either.
    expect(securityUpdatesFor({ state: 'nonsense' }, 'armed_home')).toEqual({
      updates: [],
      memo: 'armed_home',
      panel: null,
    })
    expect(securityUpdatesFor(null, 'armed_home').updates).toEqual([])
  })

  it('reports the panel’s own facts, and `null` when it could not be read', () => {
    // The `onSet` handler translates against these. A default of "no modes,
    // no PIN" on an unreadable status would arm a panel that asked for a code.
    expect(securityUpdatesFor(status('disarmed', { codeRequired: true }), null).panel).toEqual({
      availableModes: ['home', 'away', 'night'],
      codeRequired: true,
    })
    expect(securityUpdatesFor(status('disarmed', { codeRequired: null }), null).panel).toEqual({
      availableModes: ['home', 'away', 'night'],
      codeRequired: null,
    })
    expect(securityUpdatesFor({ state: 'nonsense' }, null).panel).toBeNull()
  })

  it('reads a status that carries only the fields it needs', () => {
    // `.pick()` discipline: a provider omitting the clock must not silence the
    // panel.
    const out = securityUpdatesFor(
      { state: 'armed_home', availableModes: [], codeRequired: false },
      null,
    )
    expect(out.updates[0]).toEqual({
      characteristic: Characteristic.SecuritySystemCurrentState,
      value: C.STAY_ARM,
    })
  })

  it('PENDING uses status.targetMode when the in-process memo is empty', () => {
    // Missed the settled armed_night slice — without targetMode, HomeKit used
    // to show DISARMED during an entry delay.
    const out = securityUpdatesFor(status('pending', { targetMode: 'night' }), null)
    expect(out.memo).toBe('armed_night')
    expect(out.updates).toEqual([
      { characteristic: Characteristic.SecuritySystemCurrentState, value: C.NIGHT_ARM },
      { characteristic: Characteristic.SecuritySystemTargetState, value: T.NIGHT_ARM },
    ])
  })
})

describe('homeKitRefusesForCode — HomeKit carries no PIN', () => {
  it('refuses a panel that requires one', () => {
    expect(homeKitRefusesForCode(true)).toBe(true)
  })
  it('refuses a panel whose requirement is unknown (null, D393): a code-less attempt can lock a real panel out', () => {
    expect(homeKitRefusesForCode(null)).toBe(true)
  })
  it('lets a panel that said "no PIN" through', () => {
    expect(homeKitRefusesForCode(false)).toBe(false)
  })
})

describe('an arm that armed nothing', () => {
  const SENTENCE = 'Nothing was armed: this mode is outside its schedule.'

  /** The real service on a real accessory; the panel is disarmed and its `arm` answers with `error`. */
  async function built(error: Error | null) {
    const warns: { msg: string; meta: unknown }[] = []
    const noop = (): void => {}
    const logger: IScopedLogger = {
      debug: noop,
      info: noop,
      warn: (msg, extras) => {
        warns.push({ msg, meta: extras?.meta })
      },
      error: noop,
      child: () => logger,
      withTags: () => logger,
    }
    let push: (value: unknown) => void = noop
    const arm = vi.fn(async () => {
      if (error !== null) throw error
    })
    const accessory = new Accessory('Alarm', 'a3c9c3c0-0000-4000-8000-000000000102')
    await buildSecuritySystem(
      boundaryFake<BuilderContext>({
        accessory,
        numericDeviceId: 102,
        displayName: 'Alarm',
        ctx: { logger },
        proxy: {
          alarmPanel: { getStatus: async () => status('disarmed'), arm },
          state: {
            alarmPanel: {
              subscribe: (listener: (value: unknown) => void) => {
                push = listener
                return noop
              },
            },
          },
        },
      }),
    )
    const target = accessory
      .getServiceById(Service.SecuritySystem, 'alarm-panel')
      ?.getCharacteristic(Characteristic.SecuritySystemTargetState)
    if (target === undefined) throw new Error('no target characteristic')
    return { target, warns, arm, push: (value: unknown) => push(value) }
  }

  it('refuses the write for a mode outside its schedule, and says why in the log (planning#1622)', async () => {
    const h = await built(userError('alarm.outside-schedule', { mode: 'away' }, SENTENCE))
    await expect(h.target.handleSetRequest(T.AWAY_ARM)).rejects.toBe(
      HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE,
    )
    expect(h.warns).toEqual([
      {
        msg: 'export-hap: alarm panel command failed',
        meta: { subtype: 'alarm-panel', command: 'arm', mode: 'away', error: SENTENCE },
      },
    ])
  })

  it('reads disarmed again right after: the refused write does not leave the target in error', async () => {
    // The panel publishes nothing when nothing moved, so no slice push would ever clear it.
    const h = await built(userError('alarm.outside-schedule', { mode: 'away' }, SENTENCE))
    await expect(h.target.handleSetRequest(T.AWAY_ARM)).rejects.toBeDefined()
    await new Promise((resolve) => setImmediate(resolve))
    await expect(h.target.handleGetRequest()).resolves.toBe(T.DISARM)
  })

  it.each([
    ['outside its schedule', userError('alarm.outside-schedule', { mode: 'away' }, SENTENCE)],
    ['changed meanwhile', userError('alarm.changed-meanwhile', { mode: 'away' }, 'Changed.')],
    ['open devices', new Error('arm refused — open: Porch.')],
  ])('after a refused arm (%s) the target is the last one the PANEL pushed', async (_why, error) => {
    const h = await built(error)
    h.push(status('armed_home'))
    await h.target.handleSetRequest(T.AWAY_ARM).catch(() => undefined)
    await new Promise((resolve) => setImmediate(resolve))
    expect(h.target.value).toBe(T.STAY_ARM)
    await expect(h.target.handleGetRequest()).resolves.toBe(T.STAY_ARM)
  })

  it('a push of the panel during the refused arm wins over the older target', async () => {
    const h = await built(userError('alarm.changed-meanwhile', { mode: 'away' }, 'Changed.'))
    h.arm.mockImplementationOnce(async () => {
      h.push(status('armed_night'))
      throw userError('alarm.changed-meanwhile', { mode: 'away' }, 'Changed.')
    })
    await h.target.handleSetRequest(T.AWAY_ARM).catch(() => undefined)
    await new Promise((resolve) => setImmediate(resolve))
    expect(h.target.value).toBe(T.NIGHT_ARM)
  })

  it('an arm that went through is accepted, and a refusal for an open device still is', async () => {
    const armed = await built(null)
    await expect(armed.target.handleSetRequest(T.AWAY_ARM)).resolves.toBeUndefined()
    expect(armed.arm).toHaveBeenCalledTimes(1)
    const refused = await built(new Error('arm refused — open: Porch.'))
    await expect(refused.target.handleSetRequest(T.AWAY_ARM)).resolves.toBeUndefined()
    expect(refused.warns).toHaveLength(1)
  })
})
