import {
  type IIntegrationInstancesProvider,
  type IntegrationInstance,
  type IScopedLogger,
  BUCKET_TARGET_KIND,
  type NotificationBucket,
  NOTIFICATION_OUTPUT_CAP,
  NOTIFICATION_AUDIENCES,
  NOTIFICATION_AUDIENCE_LABELS,
  type NotificationAudience,
  audienceOfTarget,
  audienceTargetId,
  bucketIdOfTarget,
  categoryOfSystemBucket,
  bucketManagedBy,
  bucketReaches,
  bucketTargetId,
  type BucketGlyph,
  type CapCaller,
  type ConfigUISchema,
  type INotificationBucketsProvider,
  BUCKET_DEFAULT_COLOR,
  BUCKET_GLYPHS,
  BucketColorSchema,
  BucketGlyphSchema,
  TARGET_OWNER_KEY,
  userError,
  scopeInstancesToCaller,
} from '@dominevo/types'
import { DOMINEVO_APP_KIND, appTargetId, deviceIdOfAppTarget, logoOf } from './app-target-kind.js'

/** The reason every write to a derived target is refused with. */
export const APP_TARGET_MANAGED_REASON =
  "this target is managed by the device's push registration: register or unregister the phone, or opt it out in the rule"

/** What the derived instance list reads. */
export interface AppTargetInstancePorts {
  readonly logger: IScopedLogger
  /** The device id of every push registration. */
  registrations(): Promise<readonly number[]>
  /** The device's name and owner; null when the device is gone. */
  device(deviceId: number): Promise<{
    readonly name: string
    readonly ownerUserId: string | null
  } | null>
  /** One test push to the device behind a target. */
  test(deviceId: number): Promise<{ readonly success: boolean; readonly error?: string }>
  /** Every bucket. Absent when the addon contributes no bucket targets. */
  buckets?(): Promise<readonly NotificationBucket[]>
  /**
   * Writes of a bucket target: the `notification-buckets` provider, which keeps the limit, the
   * reserved names and the system-bucket protections. Absent: bucket targets are read-only.
   */
  bucketWrites?: Pick<INotificationBucketsProvider, 'create' | 'update' | 'delete'>
}

/** The form of a bucket target: the name is the row's own, the rest is the bucket's look. */
export const BUCKET_FORM_SCHEMA: ConfigUISchema = {
  sections: [
    {
      id: 'bucket',
      title: 'Bucket',
      titleKey: 'server:personalDevicesAddon.bucket-form.title',
      columns: 1,
      fields: [
        {
          type: 'select',
          key: 'glyph',
          label: 'Icon',
          labelKey: 'server:personalDevicesAddon.bucket-form.glyph',
          options: BUCKET_GLYPHS.map((glyph) => ({ value: glyph, label: glyph })),
        },
        {
          type: 'color',
          key: 'color',
          label: 'Colour',
          labelKey: 'server:personalDevicesAddon.bucket-form.color',
        },
      ],
    },
  ],
}

/** A bucket field the form sent that is not a valid value. */
function invalidField(field: string): Error {
  return userError(
    'notification-bucket.invalid-field',
    { field },
    `The bucket ${field} is not valid`,
  )
}

/** The glyph and colour a bucket form sent; a field the form left out is absent. */
interface BucketLook {
  glyph?: BucketGlyph
  color?: string
}

/** The bucket service and the person a bucket-target write is made as. */
interface BucketWrite {
  readonly service: NonNullable<AppTargetInstancePorts['bucketWrites']>
  readonly caller: CapCaller
}

/** The look a form sent: a field left out stays out, a wrong one is refused by name. */
function lookOf(values: Readonly<Record<string, unknown>> | undefined): BucketLook {
  const out: BucketLook = {}
  const glyph = values?.['glyph']
  if (glyph !== undefined && glyph !== '') {
    const parsed = BucketGlyphSchema.safeParse(glyph)
    if (!parsed.success) throw invalidField('glyph')
    out.glyph = parsed.data
  }
  const color = values?.['color']
  if (color !== undefined && color !== '') {
    const parsed = BucketColorSchema.safeParse(color)
    if (!parsed.success) throw invalidField('color')
    out.color = parsed.data
  }
  return out
}

function refuse(): never {
  throw new Error(APP_TARGET_MANAGED_REASON)
}

/**
 * The `dominevo-app` targets as `integration-instances`: one per push registration, COMPUTED on
 * every read. Nothing is stored, so a registration that goes (unregister, removal hook) takes its
 * target with it and the two can never disagree.
 */
export function buildAppTargetInstances(
  ports: AppTargetInstancePorts,
): IIntegrationInstancesProvider {
  /** One instance of a registration; a lookup that throws skips that phone, never every phone. */
  async function instanceOf(deviceId: number): Promise<IntegrationInstance | null> {
    try {
      const device = await ports.device(deviceId)
      if (device === null) return null
      return {
        id: appTargetId(deviceId),
        name: device.name,
        configured: true,
        enabled: true,
        kind: DOMINEVO_APP_KIND,
        // Derived from the push registration: nothing to edit, and the registration owns its end.
        allows: { edit: false, delete: false },
        formValues: device.ownerUserId === null ? {} : { [TARGET_OWNER_KEY]: device.ownerUserId },
      }
    } catch (err: unknown) {
      ports.logger.warn('dominevo-app target skipped: the device could not be read', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return null
    }
  }

  /**
   * A bucket target has NO owner key, on purpose: an owner's personal snooze keys on the owner of
   * a target and would silence the bucket for everyone. Who may SEE it in a picker is decided in
   * `visibleBuckets`, never by an owner stamp.
   */
  function bucketInstance(bucket: NotificationBucket): IntegrationInstance {
    return {
      id: bucketTargetId(bucket.id),
      name: bucket.name,
      configured: true,
      enabled: true,
      kind: BUCKET_TARGET_KIND,
      // A system bucket can be restyled and renamed, never deleted (the service refuses it).
      allows: { edit: true, delete: !bucket.system },
      formValues: { glyph: bucket.glyph, color: bucket.color },
    }
  }

  /** An audience is derived, not stored: no owner key either, for the same reason as a bucket. */
  function audienceInstance(audience: NotificationAudience): IntegrationInstance {
    return {
      id: audienceTargetId(audience),
      name: NOTIFICATION_AUDIENCE_LABELS[audience],
      configured: true,
      enabled: true,
      kind: BUCKET_TARGET_KIND,
      allows: { edit: false, delete: false },
      formValues: {},
    }
  }

  /**
   * The bucket targets a caller sees. In-process (no session: the notification center resolving a
   * rule's targets) every bucket; an administrator the buckets that reach them, not another
   * person's private one; anyone else the buckets they manage, which is what they may address.
   */
  async function visibleBuckets(
    caller: CapCaller | undefined,
  ): Promise<readonly IntegrationInstance[]> {
    if (ports.buckets === undefined) return []
    const buckets = await ports.buckets()
    const audiences = NOTIFICATION_AUDIENCES.map(audienceInstance)
    // In-process every bucket (the system rows stay as aliases of an old rule) and every audience.
    if (caller === undefined) return [...audiences, ...buckets.map(bucketInstance)]
    const person = { userId: caller.userId, isAdmin: caller.isAdmin }
    const seen = caller.isAdmin ? bucketReaches : bucketManagedBy
    // A system row is an audience now: a picker offers the audience, never the row.
    const groups = buckets
      .filter((bucket) => categoryOfSystemBucket(bucket.id) === null && seen(bucket, person))
      .map(bucketInstance)
    return caller.isAdmin ? [...audiences, ...groups] : groups
  }

  async function all(): Promise<readonly IntegrationInstance[]> {
    const out: IntegrationInstance[] = []
    for (const deviceId of await ports.registrations()) {
      const instance = await instanceOf(deviceId)
      if (instance !== null) out.push(instance)
    }
    return out
  }

  const inner: IIntegrationInstancesProvider = {
    describe: async () => ({
      role: 'services',
      instanceMode: 'multiple',
      kind: DOMINEVO_APP_KIND,
      canTest: true,
      kinds: [
        {
          id: DOMINEVO_APP_KIND,
          label: 'Dominevo app',
          functionCap: NOTIFICATION_OUTPUT_CAP,
          role: 'services',
          canTest: true,
          creatable: false,
          ...logoOf(DOMINEVO_APP_KIND),
        },
        ...(ports.buckets === undefined
          ? []
          : [
              {
                id: BUCKET_TARGET_KIND,
                label: 'Notification bucket',
                functionCap: NOTIFICATION_OUTPUT_CAP,
                role: 'services' as const,
                canTest: false,
                creatable: ports.bucketWrites !== undefined,
                ...logoOf(BUCKET_TARGET_KIND),
              },
            ]),
      ],
    }),
    instanceFormSchema: async ({ id, kind }) =>
      kind === BUCKET_TARGET_KIND || (id !== null && bucketIdOfTarget(id) !== null)
        ? BUCKET_FORM_SCHEMA
        : { sections: [] },
    listInstances: async () => all(),
    getInstance: async ({ id }) => {
      if (bucketIdOfTarget(id) !== null || audienceOfTarget(id) !== null) return null
      const deviceId = deviceIdOfAppTarget(id)
      if (deviceId === null || !(await ports.registrations()).includes(deviceId)) return null
      return instanceOf(deviceId)
    },
    createInstance: async () => refuse(),
    updateInstance: async () => refuse(),
    setInstanceEnabled: async () => refuse(),
    deleteInstance: async () => refuse(),
    testInstance: async ({ id }) => {
      if (id !== null && (bucketIdOfTarget(id) !== null || audienceOfTarget(id) !== null)) {
        return { success: false, status: 'unsupported', error: 'a bucket target is not tested' }
      }
      const deviceId = id === null ? null : deviceIdOfAppTarget(id)
      if (deviceId === null) {
        return {
          success: false,
          status: 'unsupported',
          error: 'a draft app target cannot be tested',
        }
      }
      const result = await ports.test(deviceId)
      return result.success
        ? { success: true, status: 'validated' }
        : {
            success: false,
            status: 'inconclusive',
            error: result.error ?? 'the push was not sent',
          }
    },
  }
  const scoped = scopeInstancesToCaller(inner, ports.logger, { userScoped: true })
  /** The writes of a bucket target go to the bucket service as the CALLER: it decides who may. */
  function writes(caller: CapCaller | undefined): BucketWrite {
    const service = ports.bucketWrites
    if (service === undefined || caller === undefined) throw new Error(APP_TARGET_MANAGED_REASON)
    return { service, caller }
  }
  return {
    ...scoped,
    createInstance: async (input) => {
      if (input.kind !== BUCKET_TARGET_KIND) return scoped.createInstance(input)
      const { service, caller } = writes(input.caller)
      const look = lookOf(input.values)
      const view = await service.create({
        name: input.name,
        glyph: look.glyph ?? 'bell',
        color: look.color ?? BUCKET_DEFAULT_COLOR,
        caller,
      })
      return { id: bucketTargetId(view.id) }
    },
    updateInstance: async (input) => {
      const bucketId = bucketIdOfTarget(input.id)
      if (bucketId === null) return scoped.updateInstance(input)
      const { service, caller } = writes(input.caller)
      await service.update({
        id: bucketId,
        ...(input.name === undefined ? {} : { name: input.name }),
        ...lookOf(input.values),
        caller,
      })
      return { ok: true }
    },
    deleteInstance: async (input) => {
      const bucketId = bucketIdOfTarget(input.id)
      if (bucketId === null) return scoped.deleteInstance(input)
      const { service, caller } = writes(input.caller)
      await service.delete({ id: bucketId, caller })
      return { ok: true }
    },
    listInstances: async (input) => {
      const rows = await scoped.listInstances(input)
      // `mine` is the person's own notifiers screen: a bucket is shared, never theirs.
      if (input?.['mine'] === true) return rows
      return [...(await visibleBuckets(input?.caller)), ...rows]
    },
    getInstance: async (input) => {
      if (bucketIdOfTarget(input.id) === null && audienceOfTarget(input.id) === null) {
        return scoped.getInstance(input)
      }
      return (await visibleBuckets(input.caller)).find((i) => i.id === input.id) ?? null
    },
  }
}
