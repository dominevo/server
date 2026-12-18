/**
 * A method a cap gains in a release never takes a stored composition offline
 * (D967 amendment): the block plans, the wired methods forward, the unwired one
 * is refused by name (`not-composed`) and logged once, tagged with the device.
 */
import {
  type ComposerBlock,
  CompositionSchema,
  DeviceType,
  mediaPlayerExtensionCommands,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { ForwardCommands, MediaPlayerUnsupportedError } from '../forward-commands.js'
import { logUnwiredMethods, planNew } from '../composer-plan.js'
import { LOOKUP_CAP, recordingLogger } from './fixtures.js'

const COMPOSED_ID = 900
/** A stored TV block written before `sendKey` existed. */
const { sendKey: _added, ...BEFORE } = mediaPlayerExtensionCommands()

const BLOCK: ComposerBlock = {
  id: 'tv',
  name: 'TV',
  enabled: true,
  updatedAt: 1,
  composition: CompositionSchema.parse({
    target: { kind: 'new', type: DeviceType.MediaPlayer },
    features: [{ kind: 'fields', cap: 'media-player', fields: {}, commands: BEFORE }],
  }),
}

function planned() {
  const target = BLOCK.composition.target
  if (target.kind !== 'new') throw new Error('new target expected')
  return planNew(BLOCK, target, LOOKUP_CAP, new Set())
}

describe('a stored composition missing a command for a method', () => {
  it('plans, and names the unwired method', () => {
    const plan = planned()
    expect(plan.problems).toEqual([])
    expect(plan.declaration).not.toBeNull()
    expect(plan.unwired).toEqual([{ cap: 'media-player', methods: ['sendKey'] }])
  })

  it('serves the wired methods and refuses the unwired one by name', async () => {
    const { logger, lines } = recordingLogger()
    const forwards = new ForwardCommands({
      logger,
      resolve: async () => ({
        kind: 'found',
        deviceId: 77,
        type: DeviceType.Switch,
      }),
      callCapMethod: async () => {
        throw new Error('an extension never calls a source')
      },
      deviceIdOf: () => COMPOSED_ID,
    })
    forwards.sync([
      {
        id: 'tv',
        features: BLOCK.composition.features.flatMap((f) => (f.kind === 'fields' ? [f] : [])),
      },
    ])
    const call = (method: string) =>
      forwards
        .command({
          groupDeviceId: COMPOSED_ID,
          cap: 'media-player',
          method,
          args: {},
        })
        .then(
          () => null,
          (err: unknown) => err,
        )
    expect(await call('volumeUp')).toBeInstanceOf(MediaPlayerUnsupportedError)
    expect(await call('sendKey')).toMatchObject({ reason: 'not-composed' })
    expect(lines.filter((l) => l.extras?.tags?.deviceId === COMPOSED_ID).length).toBeGreaterThan(0)
  })

  it('logs one tagged line per method, and only when the set changed', () => {
    const { logger, lines } = recordingLogger()
    const plan = planned()
    logUnwiredMethods(logger, undefined, plan, { deviceId: COMPOSED_ID })
    logUnwiredMethods(logger, plan, plan, { deviceId: COMPOSED_ID })
    expect(lines).toHaveLength(1)
    expect(lines[0]?.extras).toMatchObject({
      tags: { deviceId: COMPOSED_ID },
      meta: { cap: 'media-player', method: 'sendKey', reason: 'not-composed' },
    })
  })
})
