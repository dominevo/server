import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import type { CapabilityCustomizeSpec } from './customize-spec.js'
import { DeviceType } from '../device/device-type.js'
import { MediaCommandMapSchema, MediaCommandsDescriptionSchema } from '../remote/media-commands.js'

/**
 * media-player-commands — the COMMAND MAP of a media player (planning#1340):
 * the operator's overrides of what a role does on this device (a cap method
 * called on a device: an infrared code, a vendor cap, a macro), the sources it
 * offers and how its power is pressed.
 *
 * A role resolves in ONE order for every caller (`media-player.sendKey`,
 * `listKeys`, `remote.sendCommand`, `turnOn` / `turnOff`): an override stored
 * here, else a key the native driver lists, else a method the player has of its
 * own, else absent. `describe` answers that resolution per role. The remote is
 * layout only; it keeps no commands.
 */

export const MEDIA_COMMANDS_REFUSALS = ['not-a-media-player', 'unresolved-step'] as const
export const MediaCommandsSetResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved') }),
  z.object({
    status: z.literal('refused'),
    reason: z.enum(MEDIA_COMMANDS_REFUSALS),
    detail: z.string(),
  }),
])
export type MediaCommandsSetResult = z.infer<typeof MediaCommandsSetResultSchema>

const deviceInput = z.object({ deviceId: z.number().int().nonnegative() })

const mediaCommandsCustomize = {
  version: 1,
  targets: [
    {
      id: 'commands',
      cardinality: 'config',
      vocabulary: { cap: 'media-player-commands' },
      deviceTypes: [DeviceType.MediaPlayer],
      apply: 'add',
      readMethod: 'getCommands',
      writeMethod: 'setCommands',
    },
  ],
} as const satisfies CapabilityCustomizeSpec

export const mediaPlayerCommandsCapability = {
  name: 'media-player-commands',
  // `describe` is what the remote screens read: the 'device.remote' feature the `remote` cap declares.
  // The map itself stays admin.
  role: { feature: 'device.remote' },
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** The command map of a media player: its overrides, sources and power style. */
    getCommands: method(deviceInput, MediaCommandMapSchema, { auth: 'admin', role: 'admin' }),
    /** Save the command map of a media player. */
    setCommands: method(
      deviceInput.extend({ commands: MediaCommandMapSchema }),
      MediaCommandsSetResultSchema,
      { kind: 'mutation', auth: 'admin', role: 'admin' },
    ),
    /** Where each role of a media player comes from (override, native, own method, absent) and its power style. */
    describe: method(deviceInput, MediaCommandsDescriptionSchema, { auth: 'protected' }),
  },
  customize: mediaCommandsCustomize,
  vocabulary: {
    notOperatorFacing:
      'the per-device command map — authored in the Customize commands editor, pressed through the media player',
  },
} as const satisfies CapabilityDefinition

export type IMediaPlayerCommandsProvider = InferProvider<typeof mediaPlayerCommandsCapability>
