/**
 * `media-player` → `Service.Television` (+ `InputSource`s, `TelevisionSpeaker`).
 *
 * The exporter talks to the MEDIA PLAYER and nowhere else: a key goes through
 * `mediaPlayer.sendKey`, the keys it may press come from `mediaPlayer.listKeys`,
 * and whether the keys are infrared or native is the core's business, never
 * this file's (it does not call `remote.*`).
 *
 * What is offered follows what the player really has, never what a TV could do:
 *  - POWER (`Active`) only when the player has power control AND its power state
 *    is a reading. An assumed state would make the tile claim a state nobody
 *    read, so the write is refused and logged instead.
 *  - the SPEAKER only with volume steps or mute; VolumeSelector only with
 *    steps (relative volume has no absolute level to promise), mute is read back
 *    only when the status says it is a reading (`muteReadback`).
 *  - INPUTS from `sources`, each with an identifier that never moves
 *    and the operator's own name and visibility, persisted in the export entry.
 *  - PowerModeSelection (the settings menu) only when `menu` is a listed key.
 *
 * A key the player does not list is a HAP error AND a log line carrying the
 * device: the controller shows the failure, the operator can find the reason.
 */
import {
  DeviceFeature,
  type DeviceProxy,
  type MediaPlayerStatus,
  MediaPlayerStatusSchema,
} from '@dominevo/types'
import {
  Characteristic,
  type CharacteristicValue,
  encode as tlvEncode,
  HAPStatus,
  HapStatusError,
  Perms,
  Service,
} from '@homebridge/hap-nodejs'

import type { BuilderContext, BuilderHandle, TelevisionPersistence } from '../../types.js'
import { hapOrigin } from '../hap-origin.js'
import { applyServiceLabel } from '../service-label.js'
import { hapServiceName } from '../service-names.js'
import { roleForRemoteKey } from './remote-key-map.js'
import {
  inputDeviceTypeOf,
  inputSourcesOf,
  inputTypesOf,
  type PlannedInput,
  planInputs,
  type TelevisionInputType,
  type TelevisionSettings,
  withInputChoice,
} from './television-inputs.js'

const TV_SUBTYPE = 'television'

/** The TLV type of one identifier inside the Television `DisplayOrder` list. */
const DISPLAY_ORDER_IDENTIFIER_TYPE = 0x01

/** The states that mean powered down, and the ones that mean on; any other word holds the last value. */
const OFF_STATES: ReadonlySet<string> = new Set(['off', 'standby'])
const ON_STATES: ReadonlySet<string> = new Set(['on', 'idle', 'playing', 'paused', 'buffering'])

export interface TelevisionBuild {
  readonly handle: BuilderHandle
  /** The inputs the accessory published, with their identifiers. */
  readonly inputs: readonly PlannedInput[]
}

const POWER_KEYS: ReadonlySet<string> = new Set(['power', 'power_on', 'power_off'])
const isPowerKey = (key: string): boolean => POWER_KEYS.has(key)
/** The resolved key set as one comparable value: order does not matter. */
const keySignature = (keys: readonly string[]): string => [...keys].sort().join('|')
/** The part of the key set that decides the power offer: other keys never rebuild the accessory. */
const powerKeySignature = (keys: readonly string[]): string => keySignature(keys.filter(isPowerKey))
/** The least time between two `listKeys` reads made to watch the key set of one television. */
const KEY_RECHECK_MIN_MS = 60_000

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function featuresOf(proxy: DeviceProxy): Promise<ReadonlySet<string>> {
  try {
    return new Set((await proxy.deviceManager?.getDevice({}))?.features ?? [])
  } catch {
    return new Set()
  }
}

export async function buildTelevision(
  bctx: BuilderContext,
  persistence: TelevisionPersistence | undefined,
): Promise<TelevisionBuild> {
  const { ctx, accessory, proxy, numericDeviceId, displayName } = bctx
  const log = ctx.logger.withTags({ deviceId: numericDeviceId })
  const player = proxy.mediaPlayer
  const features = await featuresOf(proxy)

  const readStatus = async (): Promise<MediaPlayerStatus | null> => {
    try {
      const parsed = MediaPlayerStatusSchema.safeParse(await player?.getStatus({}))
      return parsed.success ? parsed.data : null
    } catch (err) {
      log.debug('export-hap: television getStatus failed (non-fatal)', {
        meta: { error: errMsg(err) },
      })
      return null
    }
  }
  const listKeys = async (): Promise<readonly string[]> => {
    try {
      return (await player?.listKeys?.({})) ?? []
    } catch (err) {
      log.warn('export-hap: television listKeys failed', { meta: { error: errMsg(err) } })
      return []
    }
  }

  let status = await readStatus()
  const keysAtBuild = await listKeys()

  const label = hapServiceName([displayName], `TV ${numericDeviceId}`)
  const tv = accessory.addService(Service.Television, label, TV_SUBTYPE)
  applyServiceLabel(tv, label)
  // The primary service decides which service Home's control view opens on: without it
  // the view shows power only, with no input picker wheel.
  tv.setPrimaryService(true)
  tv.setCharacteristic(
    Characteristic.SleepDiscoveryMode,
    Characteristic.SleepDiscoveryMode.ALWAYS_DISCOVERABLE,
  )

  // ── inputs ────────────────────────────────────────────────────────────
  const plan = planInputs(status === null ? [] : inputSourcesOf(status), persistence?.settings)
  let settings: TelevisionSettings = plan.settings
  /** The inputs on the accessory: grows when a source appears after the build. */
  const published: PlannedInput[] = []
  let saving: Promise<void> = Promise.resolve()
  const persist = (next: TelevisionSettings): void => {
    settings = next
    saving = saving
      .then(() => persistence?.save(next))
      .catch((err: unknown) => {
        log.warn('export-hap: television input choice could not be saved', {
          meta: { error: errMsg(err) },
        })
      })
  }
  if (plan.changed) {
    persist(plan.settings)
    // Landed before the build returns: the entry's owner reads it right after.
    await saving
  }

  /** The Home app orders the input list by this TLV: every identifier, in published order. */
  const publishDisplayOrder = (): void => {
    const order = tlvEncode(
      DISPLAY_ORDER_IDENTIFIER_TYPE,
      published.map((input) => {
        const id = Buffer.alloc(4)
        id.writeUInt32LE(input.identifier)
        return id
      }),
    )
    tv.updateCharacteristic(Characteristic.DisplayOrder, order.toString('base64'))
  }

  const addInput = (input: PlannedInput, type: TelevisionInputType): void => {
    published.push(input)
    const service = accessory.addService(
      Service.InputSource,
      hapServiceName([input.name], `Input ${input.identifier}`),
      `input-${input.identifier}`,
    )
    const visibility = input.hidden
      ? Characteristic.CurrentVisibilityState.HIDDEN
      : Characteristic.CurrentVisibilityState.SHOWN
    service
      .setCharacteristic(Characteristic.Identifier, input.identifier)
      .setCharacteristic(Characteristic.ConfiguredName, input.configuredName)
      .setCharacteristic(Characteristic.IsConfigured, Characteristic.IsConfigured.CONFIGURED)
      .setCharacteristic(Characteristic.InputSourceType, Characteristic.InputSourceType[type])
      .setCharacteristic(
        Characteristic.InputDeviceType,
        Characteristic.InputDeviceType[inputDeviceTypeOf(type)],
      )
      .setCharacteristic(Characteristic.CurrentVisibilityState, visibility)
      .setCharacteristic(Characteristic.TargetVisibilityState, visibility)
    // After the initial values: a handler registered before them would persist the build itself.
    service.getCharacteristic(Characteristic.ConfiguredName).onSet((value: CharacteristicValue) => {
      if (typeof value === 'string')
        persist(withInputChoice(settings, input.name, { configuredName: value }))
    })
    service
      .getCharacteristic(Characteristic.TargetVisibilityState)
      .onSet((value: CharacteristicValue) => {
        const hidden = value === Characteristic.TargetVisibilityState.HIDDEN
        service.updateCharacteristic(
          Characteristic.CurrentVisibilityState,
          hidden
            ? Characteristic.CurrentVisibilityState.HIDDEN
            : Characteristic.CurrentVisibilityState.SHOWN,
        )
        persist(withInputChoice(settings, input.name, { hidden }))
      })
    tv.addLinkedService(service)
    publishDisplayOrder()
  }
  const initialTypes =
    status === null ? new Map<string, TelevisionInputType>() : inputTypesOf(status)
  for (const input of plan.inputs) addInput(input, initialTypes.get(input.name) ?? 'HDMI')

  /**
   * A source the player gains (or one first read after a failed first status) becomes an input in
   * place: HAP accepts a service added to a live accessory. A source that goes away keeps its
   * service until the next rebuild, and its identifier is never handed to another.
   */
  const syncInputs = (next: MediaPlayerStatus): void => {
    const fresh = planInputs(inputSourcesOf(next), settings)
    const known = new Set(published.map((input) => input.name))
    const added = fresh.inputs.filter((input) => !known.has(input.name))
    if (added.length === 0) return
    const types = inputTypesOf(next)
    for (const input of added) addInput(input, types.get(input.name) ?? 'HDMI')
    persist(fresh.settings)
    log.info('export-hap: television gained inputs', {
      meta: { added: added.map((input) => input.name) },
    })
  }

  const identifierOf = (source: string): number | null =>
    published.find((input) => input.name === source)?.identifier ?? null
  const first = published[0]
  tv.setCharacteristic(
    Characteristic.ActiveIdentifier,
    (status === null ? null : identifierOf(status.source)) ?? first?.identifier ?? 0,
  )
  tv.getCharacteristic(Characteristic.ActiveIdentifier).onSet(
    async (value: CharacteristicValue, _context, connection) => {
      const target = published.find((input) => input.identifier === value)
      if (target === undefined || player?.selectSource === undefined) {
        log.warn('export-hap: television input not selectable — REFUSED', {
          meta: { identifier: value },
        })
        throw new HapStatusError(HAPStatus.INVALID_VALUE_IN_REQUEST)
      }
      try {
        await player.selectSource({ source: target.name }, hapOrigin(connection))
      } catch (err) {
        log.warn('export-hap: television selectSource failed', {
          meta: { source: target.name, error: errMsg(err) },
        })
        throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
      }
    },
  )

  // ── power ─────────────────────────────────────────────────────────────
  /** Power is the player's when it declares the feature or resolves a power role. */
  const hasPower = features.has(DeviceFeature.MediaPlayerPower) || keysAtBuild.some(isPowerKey)
  /** Power is offered while its state is a reading; unknown (no status yet) is not one. */
  const powerIsReading = (): boolean =>
    hasPower && status !== null && !status.assumedFields.includes('state')
  // Never ON without a reading: the first value is INACTIVE, and `apply` moves it only when a
  // state arrives (reported, or the remote's own assumption — a failed read is not a state, D393).
  tv.setCharacteristic(Characteristic.Active, Characteristic.Active.INACTIVE)
  /**
   * The power control is OFFERED only while the power state is a reading: without write permission
   * the Home app shows no power switch at all. What is offered is fixed at build — a controller
   * caches it, so a power state that becomes (or stops being) a reading, or a key set that moves,
   * REBUILDS the accessory (`requestRebuild`) instead of editing the characteristic in place. The
   * refusal in the handler below is the fallback.
   */
  const powerOfferedAtBuild = powerIsReading()
  tv.getCharacteristic(Characteristic.Active).setProps({
    perms: powerOfferedAtBuild
      ? [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.NOTIFY]
      : [Perms.PAIRED_READ, Perms.NOTIFY],
  })
  const keysAtBuildSignature = powerKeySignature(keysAtBuild)
  let keysCheckedAt = Date.now()
  let rebuildAsked = false
  const askRebuild = (reason: string): void => {
    if (rebuildAsked) return
    rebuildAsked = true
    log.info('export-hap: television offer changed — asking for a rebuild', {
      meta: { reason },
    })
    persistence?.requestRebuild(reason)
  }
  let keysCheck: Promise<void> | null = null
  /** The resolved key set the accessory was built from still is the player's, or it is rebuilt. */
  const checkKeys = (): void => {
    // Power already offered stays offered: a key set that stops carrying power never rebuilds.
    if (rebuildAsked || keysCheck !== null || powerOfferedAtBuild) return
    const now = Date.now()
    if (now - keysCheckedAt < KEY_RECHECK_MIN_MS) return
    keysCheckedAt = now
    keysCheck = listKeys()
      .then((keys) => {
        if (powerKeySignature(keys) !== keysAtBuildSignature) {
          askRebuild('the resolved key set changed')
        }
      })
      .finally(() => {
        keysCheck = null
      })
  }
  tv.getCharacteristic(Characteristic.Active).onSet(
    async (value: CharacteristicValue, _context, connection) => {
      if (!powerIsReading()) {
        log.warn('export-hap: television power refused — its power state is not a reading', {
          meta: { hasPower, assumed: status?.assumedFields ?? null },
        })
        throw new HapStatusError(HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE)
      }
      const on = value === Characteristic.Active.ACTIVE
      try {
        if (on) await player?.turnOn({}, hapOrigin(connection))
        else await player?.turnOff({}, hapOrigin(connection))
      } catch (err) {
        log.warn('export-hap: television power command failed', {
          meta: { on, error: errMsg(err) },
        })
        throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
      }
    },
  )

  // ── keys ──────────────────────────────────────────────────────────────
  const press = async (
    role: string | null,
    why: string,
    connection: Parameters<typeof hapOrigin>[0],
  ): Promise<void> => {
    if (role === null || player?.sendKey === undefined) {
      log.warn('export-hap: television key not supported by the player — REFUSED', {
        meta: { why },
      })
      throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
    }
    let result: Awaited<ReturnType<NonNullable<typeof player.sendKey>>>
    try {
      result = await player.sendKey({ key: role, repeat: 1 }, hapOrigin(connection))
    } catch (err) {
      log.warn('export-hap: television sendKey failed', { meta: { key: role, error: errMsg(err) } })
      throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
    }
    if (result.status === 'refused') {
      log.warn('export-hap: television key refused by the player', {
        meta: { key: role, reason: result.reason, detail: result.detail },
      })
      throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
    }
  }

  tv.getCharacteristic(Characteristic.RemoteKey).onSet(
    async (value: CharacteristicValue, _context, connection) => {
      const key = typeof value === 'number' ? value : Number(value)
      const role = roleForRemoteKey(key, await listKeys(), status?.state ?? null)
      await press(role, `HomeKit RemoteKey ${key}`, connection)
    },
  )

  if (keysAtBuild.includes('menu')) {
    tv.addOptionalCharacteristic(Characteristic.PowerModeSelection)
    tv.getCharacteristic(Characteristic.PowerModeSelection).onSet(
      async (_value: CharacteristicValue, _context, connection) => {
        await press(
          (await listKeys()).includes('menu') ? 'menu' : null,
          'PowerModeSelection',
          connection,
        )
      },
    )
  }

  // ── speaker ───────────────────────────────────────────────────────────
  const hasSteps =
    features.has(DeviceFeature.MediaPlayerVolumeStep) &&
    player?.volumeUp !== undefined &&
    player.volumeDown !== undefined
  const hasMute = features.has(DeviceFeature.MediaPlayerMute) && player?.setMute !== undefined
  const speaker =
    hasSteps || hasMute
      ? accessory.addService(Service.TelevisionSpeaker, `${label} speaker`.slice(0, 64), 'speaker')
      : null
  if (speaker !== null) {
    speaker
      .setCharacteristic(Characteristic.Mute, false)
      .setCharacteristic(Characteristic.Active, Characteristic.Active.ACTIVE)
      .setCharacteristic(
        Characteristic.VolumeControlType,
        hasSteps
          ? Characteristic.VolumeControlType.RELATIVE
          : Characteristic.VolumeControlType.NONE,
      )
    speaker
      .getCharacteristic(Characteristic.Mute)
      .onSet(async (value: CharacteristicValue, _context, connection) => {
        if (!hasMute || player?.setMute === undefined) {
          log.warn('export-hap: television mute refused — the player has no mute', {})
          throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
        }
        try {
          await player.setMute({ muted: value === true || value === 1 }, hapOrigin(connection))
        } catch (err) {
          log.warn('export-hap: television mute failed', { meta: { error: errMsg(err) } })
          throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
        }
      })
    if (hasSteps) {
      speaker
        .getCharacteristic(Characteristic.VolumeSelector)
        .onSet(async (value: CharacteristicValue, _context, connection) => {
          const up = value === Characteristic.VolumeSelector.INCREMENT
          try {
            if (up) await player?.volumeUp({ steps: 1 }, hapOrigin(connection))
            else await player?.volumeDown({ steps: 1 }, hapOrigin(connection))
          } catch (err) {
            log.warn('export-hap: television volume step failed', {
              meta: { up, error: errMsg(err) },
            })
            throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
          }
        })
    }
    tv.addLinkedService(speaker)
  }

  // ── state ─────────────────────────────────────────────────────────────
  const apply = (next: MediaPlayerStatus): void => {
    status = next
    syncInputs(next)
    // Only the edge "not offered at build -> offerable now" rebuilds: a player that flips between
    // assumed and reported keeps the offered switch, and a controller never sees it vanish.
    if (!powerOfferedAtBuild && powerIsReading()) askRebuild('the power state changed its reading')
    // What the Home app SHOWS follows any state the player answers, assumed included (the remote's
    // power truth); only the power SWITCH is gated on a real reading (`powerOfferedAtBuild`).
    if (OFF_STATES.has(next.state)) {
      tv.updateCharacteristic(Characteristic.Active, Characteristic.Active.INACTIVE)
    } else if (ON_STATES.has(next.state)) {
      tv.updateCharacteristic(Characteristic.Active, Characteristic.Active.ACTIVE)
    }
    const active = identifierOf(next.source)
    if (active !== null) tv.updateCharacteristic(Characteristic.ActiveIdentifier, active)
    if (speaker !== null && next.muteReadback === true && next.isMuted !== null) {
      speaker.updateCharacteristic(Characteristic.Mute, next.isMuted)
    }
  }
  if (status !== null) apply(status)

  const unsubscribe =
    proxy.state.mediaPlayer?.subscribe((value) => {
      const parsed = MediaPlayerStatusSchema.safeParse(value)
      if (parsed.success) {
        apply(parsed.data)
        checkKeys()
      }
    }) ?? null

  log.info('export-hap: built television', {
    meta: {
      inputs: published.length,
      power: powerIsReading(),
      speaker: speaker !== null,
      menu: keysAtBuild.includes('menu'),
      keys: keysAtBuild.length,
    },
  })

  return {
    inputs: published,
    handle: {
      async dispose(): Promise<void> {
        try {
          unsubscribe?.()
        } catch {
          /* already gone */
        }
        await saving
      },
    },
  }
}
