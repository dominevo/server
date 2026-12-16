/**
 * nc-api — the app's one way to the hub: the addon's custom actions (`addons.custom`, the SAME `nc.*`
 * actions the viewer's screens call, each gated and owner-checked server side), the session, the camera
 * list and the person's own notifier instances. Answers are parsed by the cap's own schemas; a malformed
 * answer is an error, never a silent empty. Every write goes through `runConfirmedWrite`.
 */
import {
  NcBucketListSchema,
  loadBucketNames,
  reportBucketReadFailure,
} from './nc-bucket-targets.js'
import type { PhoneGroupChoice } from './phone-model.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCapClient, useConfirm, useNotice, type KitCapClient } from '@dominevo/viewer-kit'
import { z } from 'zod'
import {
  errorText,
  NcCameraListSchema,
  NcMeSchema,
  NcTargetInstanceListSchema,
  NOTIFIERS_ADDON_ID,
  type NcCamera,
  type NcMe,
  type NcTargetInstance,
} from './nc-model.js'
import {
  NcDiscoveredAnswerSchema,
  NcTargetKindsAnswerSchema,
  type NcDiscoveredCandidate,
  type NcTargetKind,
} from './nc-target-form.js'
import {
  instanceOptionsFrom,
  NcInstanceDescriptionSchema,
  NcInstanceRowsSchema,
  NcProviderRowsSchema,
  type NcInstanceOption,
} from './nc-instance-options.js'
import { makeNcTargetWrites, type NcTargetWrites } from './nc-target-writes.js'
import { runConfirmedWrite, type NcWriteRequest } from './nc-write.js'
import { useNcT } from './use-nc-t.js'

/** The addon that owns the `notification-rules` cap; the bridge dispatches custom actions to it. */
export const NC_ADDON_ID = 'pipeline-analytics'

export type NcActionInput = Readonly<Record<string, unknown>>

/** One `nc.*` custom action, its answer parsed by `schema`. */
export async function callNcAction<S extends z.ZodType>(
  client: KitCapClient,
  action: string,
  input: NcActionInput,
  schema: S,
): Promise<z.infer<S>> {
  return callAddonAction(client, NC_ADDON_ID, action, input, schema)
}

/** One custom action of any addon (the target kinds belong to the notifiers addon), the answer parsed. */
export async function callAddonAction<S extends z.ZodType>(
  client: KitCapClient,
  addonId: string,
  action: string,
  input: NcActionInput,
  schema: S,
): Promise<z.infer<S>> {
  const raw = await client.mutate('addons', 'custom', {
    addonId,
    action,
    input,
  })
  return schema.parse(raw)
}

export interface NcData<T> {
  /** `undefined` until the first answer: not-yet-known is never "empty". */
  readonly data: T | undefined
  readonly error: string | null
  readonly loading: boolean
  readonly reload: () => void
}

/**
 * One read as state. `key === null` means "not ready to ask": nothing is fetched. An answer that
 * arrives after the key changed is dropped.
 */
export function useNcRead<T>(key: string | null, load: () => Promise<T>): NcData<T> {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(key !== null)
  const [nonce, setNonce] = useState(0)
  const latest = useRef(0)
  const loader = useRef(load)
  loader.current = load

  useEffect(() => {
    if (key === null) {
      setData(undefined)
      setLoading(false)
      return
    }
    const ticket = ++latest.current
    setLoading(true)
    loader.current().then(
      (answer) => {
        if (latest.current !== ticket) return
        setData(answer)
        setError(null)
        setLoading(false)
      },
      (err: unknown) => {
        if (latest.current !== ticket) return
        setError(errorText(err))
        setLoading(false)
      },
    )
    return () => {
      latest.current++
    }
  }, [key, nonce])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  return { data, error, loading, reload }
}

/** The signed-in person; the role comes from the hub's own answer, never from a local flag. */
export function useNcMe(): NcData<NcMe> {
  const client = useCapClient()
  return useNcRead('me', async () => NcMeSchema.parse(await client.query('auth', 'me')))
}

/** An `nc.*` read as state. */
export function useNcAction<S extends z.ZodType>(
  action: string,
  input: NcActionInput,
  schema: S,
): NcData<z.infer<S>> {
  const client = useCapClient()
  const key = `${action}:${JSON.stringify(input)}`
  return useNcRead(key, () => callNcAction(client, action, input, schema))
}

export function useNcCameras(): NcData<readonly NcCamera[]> {
  const client = useCapClient()
  return useNcRead('cameras', async () =>
    NcCameraListSchema.parse(
      await client.query('deviceManager', 'listAll', {
        isCamera: true,
        projection: 'slim',
      }),
    ),
  )
}

/** The person's own notifier instances (`mine: true`; the owner key is re-checked by `ownTargets`). */
export function useNcNotifiers(): NcData<readonly NcTargetInstance[]> {
  const client = useCapClient()
  return useNcRead('notifiers', async () =>
    NcTargetInstanceListSchema.parse(
      await client.query('integrationInstances', 'listInstances', {
        addonId: NOTIFIERS_ADDON_ID,
        mine: true,
      }),
    ),
  )
}

const NO_BUCKET_NAMES: ReadonlyMap<string, string> = new Map()

/** Names of the notification buckets the person can see, for resolving a rule's target ids; empty until answered or when the read fails. */
export function useNcBucketNames(): ReadonlyMap<string, string> {
  const client = useCapClient()
  const read = useNcRead('bucket-names', () => loadBucketNames(client))
  useEffect(() => {
    if (read.error !== null) reportBucketReadFailure('bucket names', read.error)
  }, [read.error])
  return read.data ?? NO_BUCKET_NAMES
}

/**
 * The groups this person receives or manages, for the test panel's group picker (`notificationBuckets.list`: the system
 * groups plus their own). `enabled: false` reads nothing (a viewer without the picker).
 */
/** No key, no query: a viewer without the group picker reads nothing. */
export function groupsReadKey(enabled: boolean): string | null {
  return enabled ? 'phone-groups' : null
}

export function useNcGroups(enabled: boolean): NcData<readonly PhoneGroupChoice[]> {
  const client = useCapClient()
  return useNcRead(groupsReadKey(enabled), async () =>
    NcBucketListSchema.parse(await client.query('notificationBuckets', 'list', {})).buckets.map(
      (bucket) => ({
        id: bucket.id,
        name: bucket.customName ?? bucket.name,
      }),
    ),
  )
}

/** The notifier kinds the person can create (descriptors + their config schema), from the notifiers addon. */
export function useNcTargetKinds(): NcData<readonly NcTargetKind[]> {
  const client = useCapClient()
  return useNcRead('target-kinds', async () => {
    const answer = await callAddonAction(
      client,
      NOTIFIERS_ADDON_ID,
      'nc.listTargetKinds',
      {},
      NcTargetKindsAnswerSchema,
    )
    return answer.kinds
  })
}

/** The own-target writes, bound to the signed-in person's id; each re-checks ownership first. */
export function useNcTargetWrites(userId: string): NcTargetWrites {
  const client = useCapClient()
  return useMemo(
    () =>
      makeNcTargetWrites(
        {
          call: (method, input) =>
            method === 'getInstance'
              ? client.query('integrationInstances', method, input)
              : client.mutate('integrationInstances', method, input),
        },
        userId,
      ),
    [client, userId],
  )
}

/** A write that needs no confirmation (a draft saved with Save, one explicit tap): reports its failure. */
export function useNcSend() {
  const client = useCapClient()
  const notice = useNotice()
  const t = useNcT()
  return useCallback(
    async <S extends z.ZodType>(
      action: string,
      input: NcActionInput,
      schema: S,
    ): Promise<z.infer<S> | null> => {
      try {
        return await callNcAction(client, action, input, schema)
      } catch (err) {
        notice({ title: t('app.write.failedTitle'), message: errorText(err) })
        return null
      }
    },
    [client, notice, t],
  )
}

/** A destructive write: the person confirms first (`runConfirmedWrite`), a decline sends nothing. */
export function useNcConfirmedWrite() {
  const client = useCapClient()
  const confirm = useConfirm()
  const notice = useNotice()
  const t = useNcT()
  return useMemo(
    () =>
      <S extends z.ZodType>(request: NcWriteRequest<S>): Promise<z.infer<S> | null> =>
        runConfirmedWrite(
          {
            confirm,
            call: (action, input) => callNcAction(client, action, input, z.unknown()),
            onFailure: (message) => notice({ title: t('app.write.failedTitle'), message }),
          },
          request,
        ),
    [client, confirm, notice, t],
  )
}

/**
 * The instances an `instance-select` lists: every provider of `functionCap` that also holds
 * `integration-instances`, then its instances whose kind serves the cap (the same read the admin picker makes).
 */
export function useNcInstanceOptions(
  functionCap: string,
  kind: string | undefined,
): NcData<readonly NcInstanceOption[]> {
  const client = useCapClient()
  return useNcRead(
    functionCap === '' ? null : `instances:${functionCap}:${kind ?? ''}`,
    async () => {
      const providers = NcProviderRowsSchema.parse(
        await client.query('addons', 'listCapabilityProviders', { capName: functionCap }),
      )
      const holders = NcProviderRowsSchema.parse(
        await client.query('addons', 'listCapabilityProviders', {
          capName: 'integration-instances',
        }),
      )
      const holding = new Set(holders.map((p) => p.addonId))
      const out: NcInstanceOption[] = []
      for (const { addonId } of providers) {
        if (!holding.has(addonId)) continue
        const [description, rows] = await Promise.all([
          client.query('integrationInstances', 'describe', { addonId }),
          client.query('integrationInstances', 'listInstances', { addonId }),
        ])
        out.push(
          ...instanceOptionsFrom(
            NcInstanceDescriptionSchema.parse(description),
            NcInstanceRowsSchema.parse(rows),
            functionCap,
            kind,
          ),
        )
      }
      return out
    },
  )
}

/**
 * The candidates `discoverTargets` answers for the form's values; `key` null = not asked yet. The hub
 * refuses it to a non-admin: that shows as the error state and the field stays a free-text input.
 */
export function useNcDiscovered(
  key: string | null,
  request: {
    readonly kind: string
    readonly config: Readonly<Record<string, string | number | boolean>>
    readonly targetId: string | undefined
  },
): NcData<readonly NcDiscoveredCandidate[]> {
  const client = useCapClient()
  return useNcRead(key === null ? null : `discover:${key}`, async () =>
    NcDiscoveredAnswerSchema.parse(
      await client.query('notificationOutput', 'discoverTargets', {
        kind: request.kind,
        config: request.config,
        ...(request.targetId !== undefined ? { targetId: request.targetId } : {}),
      }),
    ),
  )
}
