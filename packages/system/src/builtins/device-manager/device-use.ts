/**
 * device-manager's side of `describeDeviceUse`: "what refers to device D" before
 * a delete. Every `device-removal-hook` implementer is asked through the same
 * registry the delete fans out to, concurrently and bounded by a timeout. An
 * implementer that throws, times out or answers `failed` is reported `failed`
 * with its error; one without the method is `not-implemented`. Never absent,
 * never an empty list standing in for an unknown one (D315, D393).
 */
import {
  type DeviceReference,
  type DeviceUse,
  type DeviceUseProvider,
  errMsg,
  type IScopedLogger,
} from '@dominevo/types'
import { isCapMethodAbsent } from '@dominevo/types/addon'
import { DEVICE_REMOVAL_HOOK_CAP, type RemovalHookApi } from './device-removal-hooks.js'

/** How long one implementer has to answer. */
export const DEVICE_USE_TIMEOUT_MS = 5_000

export interface DeviceUseDeps {
  readonly api: RemovalHookApi | undefined
  readonly logger: IScopedLogger
  readonly timeoutMs?: number
}

interface ProviderAnswer {
  readonly provider: DeviceUseProvider
  readonly references: readonly DeviceReference[]
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms)
  })
  return Promise.race([work, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

async function ask(
  api: RemovalHookApi,
  addonId: string,
  deviceId: number,
  timeoutMs: number,
  logger: IScopedLogger,
): Promise<ProviderAnswer> {
  try {
    const result = await withTimeout(
      api.deviceRemovalHook.describeDeviceUse.query({ addonId, deviceId }),
      timeoutMs,
    )
    if (result.read === 'failed') {
      return {
        provider: { addonId, read: 'failed', error: result.error ?? 'the provider could not read' },
        references: [],
      }
    }
    return { provider: { addonId, read: 'ok', error: null }, references: result.references }
  } catch (err: unknown) {
    if (isCapMethodAbsent(err)) {
      return { provider: { addonId, read: 'not-implemented', error: null }, references: [] }
    }
    logger.warn('device use: an implementer did not answer', {
      tags: { deviceId },
      meta: { addonId, error: errMsg(err) },
    })
    return { provider: { addonId, read: 'failed', error: errMsg(err) }, references: [] }
  }
}

export async function getDeviceUse(deps: DeviceUseDeps, deviceId: number): Promise<DeviceUse> {
  const api = deps.api
  if (api === undefined) throw new Error('device use: no api on this context')
  // Failing to enumerate the implementers throws: an empty answer would read as "unused".
  const listed = await api.addons.listCapabilityProviders.query({
    capName: DEVICE_REMOVAL_HOOK_CAP,
  })
  const timeoutMs = deps.timeoutMs ?? DEVICE_USE_TIMEOUT_MS
  const answers = await Promise.all(
    listed.map((p) => ask(api, p.addonId, deviceId, timeoutMs, deps.logger)),
  )
  return {
    references: answers.flatMap((a) => a.references),
    providers: answers.map((a) => a.provider),
  }
}
