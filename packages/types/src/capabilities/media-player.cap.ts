import { z } from 'zod'
import {
  method,
  type CapabilityDefinition,
  type InferProvider,
  optionalMethod,
} from './capability-definition.js'
import { DeviceType } from '../device/device-type.js'
import { RemoteRoleSchema } from '../remote/remote-roles.js'
import { MediaSourceKindSchema } from '../remote/remote-sources.js'
import { readingMeta } from '../units/quantity.js'
/**
 * Media-player cap. Models HA `media_player.*` (Sonos, Chromecast,
 * Apple TV, Spotify, Roku, generic OTT receivers, …) on
 * `DeviceType.MediaPlayer`. Disjoint from the camera streaming
 * surface — those use `DeviceType.Camera` + the broker pipeline.
 *
 * The cap declares a wide method surface; not every backend supports
 * every method. Drivers signal sub-capability via the
 * `DeviceFeature.MediaPlayerXxx` flags (paired one-to-one with the
 * corresponding method) so the UI gates buttons without a slice
 * fetch — same pattern as `PanTiltZoom` for cameras.
 */

export const MediaPlayerStateSchema = z.enum([
  'off',
  'on',
  'idle',
  'playing',
  'paused',
  'buffering',
  'standby',
])
export type MediaPlayerState = z.infer<typeof MediaPlayerStateSchema>

export const MEDIA_PLAYER_IDLE_REASONS = ['finished', 'stopped', 'error', 'interrupted'] as const
/**
 * The start of the message a media-player provider refuses a command with when its receiver is
 * not connected. The error crosses an addon boundary as text, so a caller that wants to tell this
 * refusal from a failure matches this prefix.
 */
export const MEDIA_PLAYER_NOT_CONNECTED_MESSAGE = 'receiver not connected'

/** `lastChangedAt` of the slice a player starts with, before its device was read. */
export const MEDIA_PLAYER_NOT_READ_AT = 0

export type MediaPlayerIdleReason = (typeof MEDIA_PLAYER_IDLE_REASONS)[number]

export const MediaPlayerRepeatSchema = z.enum(['off', 'all', 'one'])
export type MediaPlayerRepeat = z.infer<typeof MediaPlayerRepeatSchema>

const MediaInfoSchema = z.object({
  /** Free-form media kind (`music`, `tvshow`, `movie`, `app`, `channel`,
   *  `podcast`, …). */
  type: z.string(),
  /** Human-readable title. */
  title: z.string(),
  /** Optional artist / channel / station label. */
  artist: z.string().optional(),
  /** Optional album / season / show name. */
  album: z.string().optional(),
  /** Optional cover-art / thumbnail URL. */
  imageUrl: z.string().optional(),
})
export type MediaInfo = z.infer<typeof MediaInfoSchema>

/**
 * Where `state`, `volumeLevel`, `isMuted` and `source` come from. `reported`:
 * the device said so. `assumed`: the driver has no feedback (infrared) and
 * tracks what it last SENT; it moves only after a send was accepted, and a
 * human at the real remote makes it wrong. A UI shows an assumed value as a
 * guess, never as a reading.
 */
export const MediaPlayerStateSourceSchema = z.enum(['reported', 'assumed'])
export type MediaPlayerStateSource = z.infer<typeof MediaPlayerStateSourceSchema>

/** The fields of a media-player status a driver can only guess. */
export const MediaPlayerAssumedFieldSchema = z.enum(['state', 'volumeLevel', 'isMuted', 'source'])
export type MediaPlayerAssumedField = z.infer<typeof MediaPlayerAssumedFieldSchema>

/** A subtitle track a cast load carries. The player fetches `url`. */
export const MediaPlayerSubtitleTrackSchema = z.object({
  url: z.string().min(1),
  language: z.string().nullable(),
  label: z.string(),
  format: z.enum(['webvtt']),
})
export type MediaPlayerSubtitleTrack = z.infer<typeof MediaPlayerSubtitleTrackSchema>

/** What a player can decode, in the probe's names (`mp4`, `mkv`, `h264`, `hevc`, `aac`, `ac3`, `eac3`, `opus`). */
export const MediaPlayerAcceptedFormatsSchema = z.object({
  containers: z.array(z.string()),
  videoCodecs: z.array(z.string()),
  audioCodecs: z.array(z.string()),
  subtitleFormats: z.array(z.enum(['webvtt'])),
  /** Tallest picture the player shows. Null when unknown. */
  maxHeight: z.number().int().positive().nullable(),
  hdr: z.boolean(),
})
export type MediaPlayerAcceptedFormats = z.infer<typeof MediaPlayerAcceptedFormatsSchema>

/** One source a player offers: its name and what it IS, never how it is reached. */
export const MediaSourceInfoSchema = z.object({
  name: z.string(),
  kind: MediaSourceKindSchema,
})
export type MediaSourceInfo = z.infer<typeof MediaSourceInfoSchema>

export const MediaPlayerStatusSchema = z.object({
  /** Playback lifecycle state. */
  state: MediaPlayerStateSchema,
  /**
   * Whether the state fields are readings or the driver's own bookkeeping.
   * A slice written before this field existed parses as `reported`.
   */
  stateSource: MediaPlayerStateSourceSchema.default('reported'),
  /**
   * Which fields are the driver's own guess. `stateSource` is `assumed` when
   * this is not empty; a field not listed here is a reading even then (power
   * from a running-state source, mute guessed from the last send).
   */
  assumedFields: z.array(MediaPlayerAssumedFieldSchema).default([]),
  /** Volume as 0..100 inclusive. Null when the device has no volume
   *  surface. Pair with `DeviceFeature.MediaPlayerVolume`. */
  volumeLevel: z.number().min(0).max(100).nullable().meta(readingMeta('percentage')),
  /** Mute toggle distinct from volume=0. Null when no mute surface.
   *  Pair with `DeviceFeature.MediaPlayerMute`. */
  isMuted: z.boolean().nullable(),
  /**
   * True only when the provider READS the mute state back from the device.
   * Absent or false: mute is a momentary key. A non-null `isMuted` is not a
   * reading on its own — an infrared send can leave a value without this flag.
   */
  muteReadback: z.boolean().optional(),
  /** Active source / input. Empty when no source surface. */
  source: z.string(),
  /** Selectable sources. Empty when no source surface.
   *  Pair with `DeviceFeature.MediaPlayerSelectSource`. */
  availableSources: z.array(z.string()),
  /**
   * The player's sources as ONE set, each with what it IS (`channel`, `app`,
   * `input`) and nothing of how it is reached: that stays the provider's own
   * (a native select, a bound action, a typed number). A player whose driver
   * knows no better reports its own sources as `input`. `availableSources`
   * names the same entries.
   */
  sources: z.array(MediaSourceInfoSchema).default([]),
  /**
   * The keys (remote roles) a NATIVE driver really accepts through `sendKey`. A
   * remote's bound keys are not listed here: `listKeys` answers the union.
   * Pair with `DeviceFeature.MediaPlayerKeys`.
   */
  keys: z.array(RemoteRoleSchema).default([]),
  /** Currently-playing media info. Null when nothing is playing. */
  currentMedia: MediaInfoSchema.nullable(),
  /** Current playback position in ms. Null when not seekable or
   *  nothing is playing. Pair with `DeviceFeature.MediaPlayerSeek`. */
  position: z.number().int().nonnegative().nullable().meta(readingMeta('duration-ms')),
  /** Total duration of the current media in ms. Null when unknown
   *  (live stream) or nothing is playing. */
  duration: z.number().int().nonnegative().nullable().meta(readingMeta('duration-ms')),
  /** Shuffle toggle. Null when no shuffle surface.
   *  Pair with `DeviceFeature.MediaPlayerShuffle`. */
  shuffle: z.boolean().nullable(),
  /** Repeat mode. Null when no repeat surface.
   *  Pair with `DeviceFeature.MediaPlayerRepeat`. */
  repeat: MediaPlayerRepeatSchema.nullable(),
  /** Ms epoch when `position` was read from the device. Null when the driver
   *  does not say; a UI that advances the position while playing counts from it. */
  positionUpdatedAt: z.number().nullable().default(null),
  /**
   * What the receiver says it is playing: the `mediaId` of the load, a web address without its query
   * and login (`addressWithoutSecrets`), because everybody who sees the device reads this. Null when
   * it does not say.
   */
  contentId: z.string().nullable().default(null),
  /** Why an idle receiver went idle, as the receiver says. Null while it is not idle, or when it does not say. */
  idleReason: z.enum(MEDIA_PLAYER_IDLE_REASONS).nullable().default(null),
  /**
   * Ms epoch when the slice was last updated. {@link MEDIA_PLAYER_NOT_READ_AT} = the device was not
   * read yet and every other field is a placeholder.
   */
  lastChangedAt: z.number(),
})

export type MediaPlayerStatus = z.infer<typeof MediaPlayerStatusSchema>

/** What `sendKey` answers: an expected refusal is a value, never a throw. */
export const MediaPlayerKeyResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('sent'), sends: z.number().int().min(1) }),
  z.object({
    status: z.literal('refused'),
    reason: z.enum(['unsupported-key', 'action-failed']),
    detail: z.string().optional(),
  }),
])
export type MediaPlayerKeyResult = z.infer<typeof MediaPlayerKeyResultSchema>

/** The most steps one volume / channel step call takes (the remote's repeat bound, D964). */
export const MEDIA_PLAYER_MAX_STEPS = 50

const stepInput = z.object({
  deviceId: z.number().int().nonnegative(),
  /** How many presses: the caller's count (Alexa `volumeSteps`, `channelCount`). */
  steps: z.number().int().min(1).max(MEDIA_PLAYER_MAX_STEPS).default(1),
})

const deviceOnly = z.object({ deviceId: z.number().int().nonnegative() })

export const mediaPlayerCapability = {
  name: 'media-player',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.MediaPlayer],
  power: {
    kind: 'methods',
    field: 'state',
    offValues: ['off', 'standby'],
    on: 'turnOn',
    off: 'turnOff',
  },
  methods: {
    /** Power the media player on. */
    turnOn: optionalMethod(deviceOnly, z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.turnOn',
          label: 'Turn on',
          phrase: 'Turn on {device}',
          icon: 'power',
        },
      ],
    }),
    /** Power the media player off. */
    turnOff: optionalMethod(deviceOnly, z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.turnOff',
          label: 'Turn off',
          phrase: 'Turn off {device}',
          icon: 'power',
        },
      ],
    }),
    /** Raise the volume by one step or the given number of steps. */
    volumeUp: optionalMethod(stepInput, z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.volumeUp',
          label: 'Volume up',
          phrase: 'Raise the volume of {device}',
          icon: 'volume-2',
        },
      ],
    }),
    /** Lower the volume by one step or the given number of steps. */
    volumeDown: optionalMethod(stepInput, z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.volumeDown',
          label: 'Volume down',
          phrase: 'Lower the volume of {device}',
          icon: 'volume-2',
        },
      ],
    }),
    /** Switch to the next channel, or move up by the given number of steps. */
    channelUp: optionalMethod(stepInput, z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.channelUp',
          label: 'Channel up',
          phrase: 'Go to the next channel on {device}',
          icon: 'skip-forward',
        },
      ],
    }),
    /** Switch to the previous channel, or move down by the given number of steps. */
    channelDown: optionalMethod(stepInput, z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.channelDown',
          label: 'Channel down',
          phrase: 'Go to the previous channel on {device}',
          icon: 'skip-back',
        },
      ],
    }),
    /** Start or resume playback. */
    play: method(z.object({ deviceId: z.number().int().nonnegative() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.play',
          effect: { field: 'state', value: 'playing' },
          label: 'Play',
          phrase: 'Play on {device}',
          icon: 'play',
        },
      ],
    }),
    /** Pause playback. */
    pause: method(z.object({ deviceId: z.number().int().nonnegative() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.pause',
          effect: { field: 'state', value: 'paused' },
          label: 'Pause media',
          phrase: 'Pause {device}',
          icon: 'pause',
        },
      ],
    }),
    /** Stop playback. */
    stop: optionalMethod(z.object({ deviceId: z.number().int().nonnegative() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.stop',
          label: 'Stop media',
          phrase: 'Stop {device}',
          icon: 'square',
        },
      ],
    }),
    /** Skip to the next track. */
    next: optionalMethod(z.object({ deviceId: z.number().int().nonnegative() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.next',
          label: 'Next track',
          phrase: 'Skip to the next track on {device}',
          icon: 'skip-forward',
        },
      ],
    }),
    /** Go back to the previous track. */
    previous: optionalMethod(z.object({ deviceId: z.number().int().nonnegative() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'media.previous',
          label: 'Previous track',
          phrase: 'Go back to the previous track on {device}',
          icon: 'skip-back',
        },
      ],
    }),
    /** Set the volume to a level from 0 to 100. */
    setVolume: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        volumeLevel: z.number().min(0).max(100),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'media.volume',
            effect: { field: 'volumeLevel', fromArg: 'volumeLevel' },
            label: 'Set volume',
            phrase: 'Set the volume of {device} to {volumeLevel}',
            icon: 'volume-2',
            openArgs: [
              {
                key: 'volumeLevel',
                label: 'Volume',
                offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
              },
            ],
          },
        ],
      },
    ),
    /** Mute or unmute the player. */
    setMute: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        muted: z.boolean(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'media.mute',
            effect: { field: 'isMuted', value: true },
            label: 'Mute',
            phrase: 'Mute {device}',
            icon: 'volume-x',
            args: { muted: true },
          },
          {
            id: 'media.unmute',
            effect: { field: 'isMuted', value: false },
            label: 'Unmute',
            phrase: 'Unmute {device}',
            icon: 'volume-2',
            args: { muted: false },
          },
        ],
      },
    ),
    /** Turn shuffle on or off. */
    setShuffle: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        shuffle: z.boolean(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'media.shuffleOn',
            effect: { field: 'shuffle', value: true },
            label: 'Shuffle on',
            phrase: 'Turn on shuffle on {device}',
            icon: 'shuffle',
            args: { shuffle: true },
          },
          {
            id: 'media.shuffleOff',
            effect: { field: 'shuffle', value: false },
            label: 'Shuffle off',
            phrase: 'Turn off shuffle on {device}',
            icon: 'shuffle',
            args: { shuffle: false },
          },
        ],
      },
    ),
    /** Set the repeat mode (off, one or all). */
    setRepeat: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        repeat: MediaPlayerRepeatSchema,
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'media.repeat',
            effect: { field: 'repeat', fromArg: 'repeat' },
            label: 'Set repeat',
            phrase: 'Set repeat on {device} to {repeat}',
            icon: 'repeat',
            openArgs: [
              {
                key: 'repeat',
                label: 'Repeat',
                offer: {
                  kind: 'enum',
                  values: [
                    { value: 'off', label: 'Off' },
                    { value: 'all', label: 'All' },
                    { value: 'one', label: 'One track' },
                  ],
                },
              },
            ],
          },
        ],
      },
    ),
    /** Switch the player to the named input source. */
    selectSource: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        source: z.string().min(1),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'media.source',
            effect: { field: 'source', fromArg: 'source' },
            label: 'Select source',
            phrase: 'Switch {device} to {source}',
            icon: 'cast',
            openArgs: [
              {
                key: 'source',
                label: 'Source',
                offer: {
                  kind: 'dynamic',
                  from: 'status',
                  field: 'availableSources',
                },
              },
            ],
          },
        ],
      },
    ),
    /**
     * Press a key by its remote role (arrows, ok, back, a digit, a colour, a `custom:<key>` button).
     * An unsupported key is `refused`, never a throw.
     */
    sendKey: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        key: RemoteRoleSchema,
        repeat: z.number().int().min(1).max(MEDIA_PLAYER_MAX_STEPS).default(1),
      }),
      MediaPlayerKeyResultSchema,
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'media.key',
            label: 'Press key',
            phrase: 'Press {key} on {device}',
            icon: 'tv',
            openArgs: [
              {
                key: 'key',
                label: 'Key',
                offer: { kind: 'dynamic', from: 'method', method: 'listKeys' },
              },
            ],
          },
        ],
      },
    ),
    /** The keys `sendKey` accepts for this device now (bound remote keys and native keys). */
    listKeys: optionalMethod(deviceOnly, z.array(RemoteRoleSchema), {
      auth: 'protected',
    }),
    /** Jump to a position in the current media, in milliseconds. */
    seek: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        position: z.number().int().nonnegative(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'media.seek',
            label: 'Seek',
            phrase: 'Move {device} to {position}',
            icon: 'fast-forward',
            openArgs: [
              {
                key: 'position',
                label: 'Position',
                offer: { kind: 'number', min: 0, step: 1000, unit: 'ms' },
              },
            ],
          },
        ],
      },
    ),
    /** Play the given media (by identifier or URL and kind) on the player. */
    playMedia: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        /** Media identifier / URL. */
        mediaId: z.string().min(1),
        /** Media kind (`music`, `tvshow`, `movie`, `app`, …) — provider
         *  passes it through to the upstream service. */
        mediaType: z.string().min(1),
        /** Where playback starts, in ms. */
        startPositionMs: z.number().int().nonnegative().optional(),
        /** MIME type of the stream the URL serves. */
        contentType: z.string().min(1).optional(),
        title: z.string().optional(),
        imageUrl: z.string().optional(),
        subtitles: z.array(MediaPlayerSubtitleTrackSchema).max(16).optional(),
        /** Index into `subtitles` shown at start; null for none. */
        activeSubtitleIndex: z.number().int().nonnegative().nullable().optional(),
        /**
         * The ordinal among the file's audio streams (0 = the first audio stream), NOT the
         * container's stream index.
         */
        audioTrackIndex: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe(
            "Ordinal among the file's audio streams (0 = the first audio stream), not the container stream index",
          ),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'media.playMedia',
            label: 'Play media',
            phrase: 'Play {mediaId} on {device}',
            icon: 'music',
            openArgs: [
              {
                key: 'mediaId',
                label: 'Media',
                offer: { kind: 'text' },
              },
              {
                key: 'mediaType',
                label: 'Media type',
                offer: { kind: 'text' },
              },
            ],
          },
        ],
      },
    ),
    /** The formats the player decodes, so a sender picks a stream it can play. */
    getAcceptedFormats: optionalMethod(
      z.object({ deviceId: z.number().int().nonnegative() }),
      MediaPlayerAcceptedFormatsSchema,
      { kind: 'query', auth: 'protected' },
    ),
  },
  status: {
    schema: MediaPlayerStatusSchema,
    kind: 'push',
  },
  /**
   * Runtime-state slice — mirrored by the kernel. UI players read the
   * full slice for live now-playing, volume, and progress updates
   * without polling.
   */
  runtimeState: MediaPlayerStatusSchema,

  /**
   * Runtime-state durability: **session** — a restored transport position describes a playback that stopped when the hub did.
   *
   * See `RuntimeStateDurability`. Enforced by
   * `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'session',
  /**
   * History (D850): volume (a level an operator or an automation sets; the
   * default 10 s floor folds a slider drag into its end value) and mute.
   * `position` is not recorded: it moves continuously while playing.
   */
  history: {
    fields: {
      state: { kind: 'enum' },
      volumeLevel: { kind: 'gauge', unit: '%', deadband: 1 },
      isMuted: { kind: 'boolean' },
    },
  },
  vocabulary: {
    noun: 'Media player',
    order: 2060,
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: 'Playback',
        values: [
          {
            value: 'off',
            label: 'Off',
            phrase: 'When {device} turns off',
          },
          {
            value: 'on',
            label: 'On',
            phrase: 'When {device} turns on',
          },
          { value: 'idle', label: 'Idle' },
          {
            value: 'playing',
            label: 'Playing',
            phrase: 'When {device} starts playing',
          },
          {
            value: 'paused',
            label: 'Paused',
            phrase: 'When {device} is paused',
          },
          { value: 'buffering', label: 'Buffering' },
          { value: 'standby', label: 'Standby' },
        ],
        icon: 'music',
      },
      {
        kind: 'numeric',
        field: 'volumeLevel',
        quantity: 'the volume',
        label: 'Volume',
        unit: '%',
        icon: 'volume-2',
      },
      {
        kind: 'boolean',
        field: 'isMuted',
        label: 'Muted',
        whenTrue: 'When {device} is muted',
        whenFalse: 'When {device} is unmuted',
        icon: 'volume-x',
      },
      {
        kind: 'value',
        field: 'source',
        label: 'Source',
        offer: { kind: 'dynamic', from: 'status', field: 'availableSources' },
        icon: 'cast',
      },
    ],
  },
} as const satisfies CapabilityDefinition

export type IMediaPlayerProvider = InferProvider<typeof mediaPlayerCapability>
