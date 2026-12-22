/**
 * The forms of a device (planning#1459): what a provider listed, the one in force,
 * and the operator's pick. The pick is stored on the device row (`formChoice`) and a
 * register never changes it. A form that folds a child is judged by the same dry run
 * and applied by the same pass as the automatic fold; nothing here applies anything of
 * its own.
 */
import {
  CONTAINER_FORM_KEY,
  type ContainerFoldDeclaration,
  type ContainerFoldReport,
  type DeviceForms,
  type DeviceFormsDeclaration,
  foldForChoice,
  type SetDeviceFormResult,
  withContainerForm,
} from '@dominevo/types'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'

const APPLIED_STATUSES: ReadonlySet<ContainerFoldReport['status']> = new Set([
  'applied',
  'reload-pending',
  'already-applied',
])

const MOVE_BACK = 'it already is that form; moving it back is a separate step (planning#1462)'

function refused(
  choice: string | null,
  refusals: readonly string[],
  report: ContainerFoldReport | null = null,
): SetDeviceFormResult {
  return { status: 'refused', choice, refusals: [...refusals], report }
}

/** The unlisted choices already warned about, per provider context: a probe's every register says it once. */
const warnedUnlisted = new WeakMap<ProviderContext, Set<string>>()

/**
 * The fold a register stores for a device that lists forms. The provider sends its OWN rule
 * (`rule`) and the list; which of them takes effect is the operator's choice, which only the
 * core holds. It is resolved here, from the row the register is writing under the device
 * lock, so a register built before a pick cannot beat it. A rule the pick overrides is
 * dropped and said (D49: a stale statement is not the operator's).
 */
export function resolveDeclaredFold(
  pctx: ProviderContext,
  deviceId: number,
  declaration: DeviceFormsDeclaration,
  rule: ContainerFoldDeclaration | undefined,
  choice: string | null | undefined,
): ContainerFoldDeclaration | undefined {
  const logger = pctx.host.ctx.logger
  const resolved = foldForChoice(declaration.forms, choice)
  switch (resolved.kind) {
    case 'automatic':
      return rule
    case 'container':
    case 'fold': {
      const fold = resolved.kind === 'fold' ? resolved.fold : undefined
      if (
        rule !== undefined &&
        (fold === undefined || rule.primaryChildKey !== fold.primaryChildKey)
      ) {
        logger.warn("declared fold dropped: it disagrees with the operator's choice of form", {
          tags: { deviceId },
          meta: { choice, declared: rule.primaryChildKey },
        })
      }
      return fold
    }
    case 'unlisted': {
      const seen = warnedUnlisted.get(pctx) ?? new Set<string>()
      warnedUnlisted.set(pctx, seen)
      const once = `${deviceId}:${resolved.key}`
      if (!seen.has(once)) {
        seen.add(once)
        logger.warn(
          'declared fold dropped: the form choice is not listed by the provider any more',
          {
            tags: { deviceId },
            meta: { choice: resolved.key, listed: declaration.forms.map((form) => form.key) },
          },
        )
      }
      return undefined
    }
  }
}

export async function getDeviceForms(
  pctx: ProviderContext,
  input: { readonly deviceId: number },
): Promise<DeviceForms | null> {
  const row = await pctx.metaStore.rows.get(input.deviceId)
  const options = row?.meta.formOptions
  if (row === null || row === undefined || options === undefined) return null
  const applied = row.meta.fold?.appliedAt !== undefined
  return {
    forms: withContainerForm(options.forms),
    automatic: options.automatic,
    current: applied ? (row.meta.fold?.primaryChildKey ?? CONTAINER_FORM_KEY) : CONTAINER_FORM_KEY,
    choice: row.meta.formChoice ?? null,
    changeable: !applied,
    reason: applied ? MOVE_BACK : null,
  }
}

/** What a pick replaced, so a failed apply can put back exactly that and no more. */
interface PriorPick {
  readonly fold: PersistedDeviceMeta['fold']
  readonly formChoice: string | null
}

type Committed =
  | { readonly ok: true; readonly prior: PriorPick }
  | { readonly ok: false; readonly reasons: readonly string[]; readonly choice: string | null }

/**
 * Store a pick and the declaration that goes with it. The row is read, checked and patched in ONE
 * lock section: an apply that stamped `appliedAt` an instant earlier is seen here and refused, never
 * overwritten with an unapplied declaration.
 */
async function commitPick(
  pctx: ProviderContext,
  deviceId: number,
  next: { readonly fold: ContainerFoldDeclaration | null; readonly formChoice: string },
): Promise<Committed> {
  return await pctx.metaStore.withMetaWriteLock(async (): Promise<Committed> => {
    const row = await pctx.metaStore.rows.get(deviceId)
    if (row === null || row === undefined) {
      return { ok: false, reasons: [`device ${deviceId} does not exist`], choice: null }
    }
    const choice = row.meta.formChoice ?? null
    if (row.meta.fold?.appliedAt !== undefined) return { ok: false, reasons: [MOVE_BACK], choice }
    await pctx.metaStore.rows.patch(deviceId, { fold: next.fold, formChoice: next.formChoice })
    return { ok: true, prior: { fold: row.meta.fold, formChoice: choice } }
  })
}

/**
 * Put back what a pick replaced, if and only if the row still holds that pick's own write: an apply
 * that landed, or a later pick, owns the row now and is left alone. Answers the choice in force.
 */
async function undoPick(
  pctx: ProviderContext,
  deviceId: number,
  wrote: ContainerFoldDeclaration | null,
  key: string,
  prior: PriorPick,
): Promise<string | null> {
  return await pctx.metaStore.withMetaWriteLock(async () => {
    const row = await pctx.metaStore.rows.get(deviceId)
    if (row === null || row === undefined) return null
    const meta = row.meta
    const stillOurs =
      meta.fold?.appliedAt === undefined &&
      meta.formChoice === key &&
      meta.fold?.type === wrote?.type &&
      meta.fold?.primaryChildKey === wrote?.primaryChildKey
    if (!stillOurs) return meta.formChoice ?? null
    await pctx.metaStore.rows.patch(deviceId, {
      fold: prior.fold ?? null,
      formChoice: prior.formChoice,
    })
    return prior.formChoice
  })
}

export async function setDeviceForm(
  pctx: ProviderContext,
  input: { readonly deviceId: number; readonly key: string; readonly dryRun: boolean },
): Promise<SetDeviceFormResult> {
  const { deviceId, key, dryRun } = input
  // This read only shapes the refusals and the preview; every write re-reads under the lock.
  const row = await pctx.metaStore.rows.get(deviceId)
  if (row === null || row === undefined) return refused(null, [`device ${deviceId} does not exist`])
  const meta = row.meta
  const previous = meta.formChoice ?? null
  if (meta.formOptions === undefined) {
    return refused(previous, ['its provider lists no forms for this device'])
  }
  if (meta.fold?.appliedAt !== undefined) return refused(previous, [MOVE_BACK])
  const forms = withContainerForm(meta.formOptions.forms)
  const form = forms.find((candidate) => candidate.key === key)
  if (form === undefined) {
    return refused(previous, [
      `"${key}" is not a form of this device (${forms.map((f) => f.key).join(', ')})`,
    ])
  }

  if (key === CONTAINER_FORM_KEY) {
    if (dryRun) return { status: 'dry-run', choice: key, refusals: [], report: null }
    const committed = await commitPick(pctx, deviceId, { fold: null, formChoice: key })
    if (!committed.ok) return refused(committed.choice, committed.reasons)
    return { status: 'applied', choice: key, refusals: [], report: null }
  }

  const autopilot = pctx.foldAutopilot
  if (autopilot === undefined) return refused(previous, ['folding is not available on this hub'])
  const declaration: ContainerFoldDeclaration = { type: form.type, primaryChildKey: key }
  const preview = await autopilot.preview(deviceId, declaration)
  const blocked =
    preview.refusals.length > 0 ||
    preview.status === 'child-missing' ||
    preview.status === 'refused'
  if (blocked) return refused(previous, preview.refusals, preview)
  if (dryRun) return { status: 'dry-run', choice: key, refusals: [], report: preview }

  const committed = await commitPick(pctx, deviceId, { fold: declaration, formChoice: key })
  if (!committed.ok) return refused(committed.choice, committed.reasons)
  let report: ContainerFoldReport
  try {
    report = await autopilot.apply(deviceId)
  } catch (err: unknown) {
    await undoPick(pctx, deviceId, declaration, key, committed.prior)
    throw err
  }
  if (APPLIED_STATUSES.has(report.status)) {
    return { status: 'applied', choice: key, refusals: [], report }
  }
  const inForce = await undoPick(pctx, deviceId, declaration, key, committed.prior)
  return refused(inForce, report.refusals, report)
}
