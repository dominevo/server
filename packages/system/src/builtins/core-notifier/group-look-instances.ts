/**
 * The look of a group on the instance door (planning#1259 S2.4). Three rules, all at the edge of the
 * generic save and read so the shared target builder stays kind-agnostic:
 *
 *  - `image` is written ONLY by the notification-groups image methods; a form value for it is dropped.
 *  - `hasAppMember` is derived on every read (never stored) from the kinds of the members: the look
 *    section of the form is shown only when a Dominevo-app phone is a member. A read that could not
 *    answer leaves it absent rather than false (D315, D393). The look itself is never deleted for an
 *    external-only group: it is just not shown or sent.
 *  - `color` is stored upper-case, so one colour has one spelling.
 */
import {
  DOMINEVO_APP_TARGET_KIND,
  GroupImageSchema,
  GroupMemberSchema,
  type IIntegrationInstancesProvider,
  type IntegrationInstance,
  type IScopedLogger,
  NOTIFIER_GROUP_KIND,
} from '@dominevo/types'

const DERIVED_KEY = 'hasAppMember'

export interface MemberKindRead {
  readonly kinds: ReadonlyMap<string, string>
  readonly complete: boolean
}

export interface GroupLookDeps {
  /**
   * Target id to target kind (`dominevo-app`, `ntfy`, …) of the targets that answered; `complete` is
   * false when some holder could not be read. Throws when nothing could be read.
   */
  readonly readMemberKinds: () => Promise<MemberKindRead>
  readonly logger: IScopedLogger
}

type Values = Readonly<Record<string, unknown>>

function onWrite(values: Values | undefined): Record<string, unknown> | undefined {
  if (values === undefined) return undefined
  const { image: _image, [DERIVED_KEY]: _derived, ...rest } = values
  const color = rest['color']
  return typeof color === 'string' ? { ...rest, color: color.toUpperCase() } : rest
}

/** A stored image that is not an artifact reference (the retired `{hash,mime}` shape) reads as no image. */
function withoutLegacyImage(instance: IntegrationInstance): IntegrationInstance {
  const image = instance.formValues['image']
  if (image === undefined || image === null || GroupImageSchema.safeParse(image).success) {
    return instance
  }
  const { image: _legacy, ...rest } = instance.formValues
  return { ...instance, formValues: rest }
}

function memberIds(values: Values): readonly string[] {
  const rows = values['members']
  if (!Array.isArray(rows)) return []
  return rows.flatMap((row) => {
    const parsed = GroupMemberSchema.safeParse(row)
    return parsed.success ? [parsed.data.targetId] : []
  })
}

export function withGroupLook(
  provider: IIntegrationInstancesProvider,
  deps: GroupLookDeps,
): IIntegrationInstancesProvider {
  async function kindsOrNull(): Promise<MemberKindRead> {
    try {
      return await deps.readMemberKinds()
    } catch (err) {
      deps.logger.warn('group look: member kinds not readable, hasAppMember left out', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return { kinds: new Map(), complete: false }
    }
  }
  function derived(instance: IntegrationInstance, read: MemberKindRead): IntegrationInstance {
    if (
      instance.kind !== `notify-${NOTIFIER_GROUP_KIND}` &&
      instance.kind !== NOTIFIER_GROUP_KIND
    ) {
      return instance
    }
    const hasAppMember = memberIds(instance.formValues).some(
      (id) => read.kinds.get(id) === DOMINEVO_APP_TARGET_KIND,
    )
    // A member already known to be an app keeps the look shown; "no app" is only claimed from a full read.
    if (!hasAppMember && !read.complete) return withoutLegacyImage(instance)
    return withoutLegacyImage({
      ...instance,
      formValues: { ...instance.formValues, [DERIVED_KEY]: hasAppMember },
    })
  }
  return {
    ...provider,
    getInstance: async (input, ...rest) => {
      const instance = await provider.getInstance(input, ...rest)
      return instance === null ? null : derived(instance, await kindsOrNull())
    },
    listInstances: async (input, ...rest) => {
      const instances = await provider.listInstances(input, ...rest)
      const kinds = await kindsOrNull()
      return instances.map((instance) => derived(instance, kinds))
    },
    createInstance: async (input, ...rest) =>
      provider.createInstance({ ...input, values: onWrite(input.values) }, ...rest),
    updateInstance: async (input, ...rest) =>
      provider.updateInstance({ ...input, values: onWrite(input.values) ?? {} }, ...rest),
  }
}
