/**
 * The forms of a device (planning#1459): what a provider listed, the one in force,
 * and the operator's pick. The pick is stored on the device row (`formChoice`) and a
 * register never changes it. A form that folds a child is judged by the same dry run
 * and applied by the same pass as the automatic fold; nothing here applies anything of
 * its own.
 *
 * A device that is folded changes form as ONE operation (planning#1462): back to a
 * container (`container-unfold.ts`), then the next fold if one was asked for. That plan is
 * made again behind every other pass on the device, and a different one is refused with the
 * new preview. An apply that folds, or goes back, needs the stamp of the preview it confirms;
 * a plain fold compares it once, when it is asked, and not again after waiting for a pass.
 */
import { createHash } from 'node:crypto'
import {
  CONTAINER_FORM_KEY,
  type ContainerFoldDeclaration,
  type ContainerFoldReport,
  type DeviceForm,
  type DeviceFormBack,
  type DeviceFormReason,
  type DeviceForms,
  type DeviceFormsDeclaration,
  foldForChoice,
  type SetDeviceFormResult,
  withContainerForm,
} from '@dominevo/types'
import { typeWords } from './container-child.js'
import { CHANGE_UNDER_WAY, commitBack, underWay, undoWait } from './container-unfold.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'
import type { FoldAutopilot, FormChangeSteps } from './fold-autopilot.js'
import type { LeftReference } from './form-change.js'
import { leftStays, reasonOf } from './form-stays.js'

const APPLIED_STATUSES: ReadonlySet<ContainerFoldReport['status']> = new Set([
  'applied',
  'reload-pending',
  'already-applied',
])

const CONFIRM_FIRST: DeviceFormReason = { code: 'confirm-first' }
/**
 * An apply that carries no stamp at all, not even `null`: an addon that knows stamps always sends one
 * or says it has none. The confirmation may well have been given and lost on the way.
 */
const updateFirst = (owner: string): DeviceFormReason => ({ code: 'confirm-lost', owner })
const GIVING_BACK: DeviceFormReason = { code: 'giving-back' }
const DEVICE_MISSING: DeviceFormReason = { code: 'device-missing' }
const stayedReasons = (refs: readonly LeftReference[]): DeviceFormReason[] =>
  refs.map((ref) => reasonOf('thing-stays', ref))
const STATE_CHANGED: DeviceFormReason = { code: 'state-changed' }

function refused(
  choice: string | null,
  refusals: readonly DeviceFormReason[],
  seen: Partial<Pick<SetDeviceFormResult, 'report' | 'back' | 'stamp'>> = {},
): SetDeviceFormResult {
  return {
    status: 'refused',
    choice,
    refusals: [...refusals],
    report: null,
    back: null,
    stamp: null,
    ...seen,
  }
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

/** A form read off a declared fold: named after the device type it becomes. */
function formOfFold(fold: ContainerFoldDeclaration): DeviceForm {
  return { key: fold.primaryChildKey, type: fold.type, label: typeWords(fold.type) }
}

/**
 * The forms of a device whose provider lists none but declares a fold (planning#1462): that one
 * fold, which is also its automatic form. Forms already known that hold it are kept.
 */
export function formsOfDeclaredFold(
  known: DeviceFormsDeclaration | undefined,
  fold: ContainerFoldDeclaration | undefined,
): DeviceFormsDeclaration | undefined {
  if (fold === undefined) return undefined
  if (known?.forms.some((form) => form.key === fold.primaryChildKey) === true) return known
  return { forms: [formOfFold(fold)], automatic: fold.primaryChildKey }
}

/** The forms known for a device; one folded before they were stored has the form it is in. */
function formOptionsOf(meta: PersistedDeviceMeta): DeviceFormsDeclaration | undefined {
  const applied = meta.fold?.appliedAt === undefined ? undefined : meta.fold
  if (applied === undefined) return meta.formOptions
  const known = meta.formOptions
  if (known === undefined) return formsOfDeclaredFold(undefined, applied)
  // The form in force is always one of its forms, also when the provider stopped listing it.
  return known.forms.some((form) => form.key === applied.primaryChildKey)
    ? known
    : { ...known, forms: [formOfFold(applied), ...known.forms] }
}

export async function getDeviceForms(
  pctx: ProviderContext,
  input: { readonly deviceId: number },
): Promise<DeviceForms | null> {
  const row = await pctx.metaStore.rows.get(input.deviceId)
  if (row === null) return null
  const options = formOptionsOf(row.meta)
  if (options === undefined) return null
  const reasons = await underWay(pctx, row.meta)
  const forms = withContainerForm(options.forms)
  const current =
    row.meta.fold?.appliedAt === undefined ? CONTAINER_FORM_KEY : row.meta.fold.primaryChildKey
  const inForce = forms.find((form) => form.key === current && form.key !== CONTAINER_FORM_KEY)
  return {
    forms,
    automatic: options.automatic,
    current,
    choice: row.meta.formChoice ?? null,
    changeable: reasons.length === 0,
    reasons,
    waiting: undoWait(row.meta),
    left: leftStays(row.meta, inForce ?? null),
  }
}

/** What a pick replaced, so a failed apply can put back exactly that and no more. */
interface PriorPick {
  readonly fold: PersistedDeviceMeta['fold']
  readonly formChoice: string | null
}

type Committed =
  | {
      readonly ok: true
      readonly prior: PriorPick
      /** An earlier fold had started to move references when this pick was stored. */
      readonly halfDone: boolean
    }
  | {
      readonly ok: false
      readonly reasons: readonly DeviceFormReason[]
      readonly choice: string | null
    }

/**
 * Store a pick and the declaration that goes with it, on a device that is not folded. The row is
 * read, checked and patched in ONE lock section: an apply that stamped `appliedAt` an instant
 * earlier is seen here and refused, never overwritten with an unapplied declaration.
 */
async function commitPick(
  pctx: ProviderContext,
  deviceId: number,
  next: { readonly fold: ContainerFoldDeclaration | null; readonly formChoice: string },
): Promise<Committed> {
  return await pctx.metaStore.withMetaWriteLock(async (): Promise<Committed> => {
    const row = await pctx.metaStore.rows.get(deviceId)
    if (row === null || row === undefined) {
      return { ok: false, reasons: [DEVICE_MISSING], choice: null }
    }
    const choice = row.meta.formChoice ?? null
    if (row.meta.fold?.appliedAt !== undefined) {
      return { ok: false, reasons: [STATE_CHANGED], choice }
    }
    if (row.meta.formChange?.step === 'back') {
      return { ok: false, reasons: [CHANGE_UNDER_WAY], choice }
    }
    await pctx.metaStore.rows.patch(deviceId, { fold: next.fold, formChoice: next.formChoice })
    return {
      ok: true,
      prior: { fold: row.meta.fold, formChoice: choice },
      halfDone: row.meta.formChange?.step === 'fold',
    }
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

/** What a change would do, as judged now: the answer of a dry run, and what an apply is held to. */
interface FormPlan {
  readonly meta: PersistedDeviceMeta
  readonly options: DeviceFormsDeclaration
  /** The fold the target asks for; `null` for the container form. */
  readonly fold: ContainerFoldDeclaration | null
  /** The device already is in the form asked for: what earlier changes left on it is tried again. */
  readonly again: boolean
  readonly back: DeviceFormBack | null
  readonly report: ContainerFoldReport | null
  readonly refusals: readonly DeviceFormReason[]
  readonly stamp: string
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Names a plan by everything it would do, and by the state it starts from. */
function stampOf(target: string, plan: Omit<FormPlan, 'stamp'>): string {
  const { meta, back, report } = plan
  const refs = (
    list: readonly { owner: string; kind: string; refId: string }[],
    word: (ref: number) => string,
  ): string[] =>
    list.map((ref, i) => JSON.stringify([ref.owner, ref.kind, ref.refId, word(i)])).toSorted(byText)
  const body = {
    target,
    choice: meta.formChoice ?? null,
    appliedAt: meta.fold?.appliedAt ?? null,
    from: back?.from ?? null,
    creates: back?.creates.stableId ?? null,
    moves: refs(back?.moves ?? [], () => ''),
    stays: refs(back?.stays ?? [], (i) => back?.stays[i]?.reason ?? ''),
    lost: [...(back?.lost ?? [])].toSorted(byText),
    unread: [...(back?.unread ?? [])].toSorted(byText),
    child: report?.childDeviceId ?? null,
    folds: refs(report?.repoint?.references ?? [], (i) => {
      return report?.repoint?.references[i]?.outcome ?? ''
    }),
    goes: refs(report?.lost ?? [], () => ''),
    unreadOfChild: [...(report?.unread ?? [])].toSorted(byText),
    foldLoses: [...(report?.repoint?.settingsLost ?? [])].toSorted(byText),
    refusals: plan.refusals.map((r) => JSON.stringify(r)).toSorted(byText),
  }
  return createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 32)
}

type Planned =
  | { readonly ok: true; readonly plan: FormPlan }
  | {
      readonly ok: false
      readonly choice: string | null
      readonly reasons: readonly DeviceFormReason[]
    }

/** Judge a change on the row as it is now. Reads only. */
async function planChange(
  pctx: ProviderContext,
  autopilot: FoldAutopilot | undefined,
  deviceId: number,
  key: string,
): Promise<Planned> {
  const row = await pctx.metaStore.rows.get(deviceId)
  if (row === null || row === undefined) {
    return { ok: false, choice: null, reasons: [DEVICE_MISSING] }
  }
  const meta = row.meta
  const choice = meta.formChoice ?? null
  const options = formOptionsOf(meta)
  if (options === undefined) {
    return { ok: false, choice, reasons: [{ code: 'no-forms' }] }
  }
  if (meta.formChange?.step === 'back') {
    return { ok: false, choice, reasons: await underWay(pctx, meta) }
  }
  const forms = withContainerForm(options.forms)
  const form = forms.find((candidate) => candidate.key === key)
  if (form === undefined) {
    return { ok: false, choice, reasons: [{ code: 'form-unknown' }] }
  }
  const applied = meta.fold?.appliedAt === undefined ? null : meta.fold
  const again = applied?.primaryChildKey === key
  if (again && meta.formLeft === undefined) {
    return { ok: false, choice, reasons: [{ code: 'same-form' }] }
  }
  const fold =
    again || key === CONTAINER_FORM_KEY ? null : { type: form.type, primaryChildKey: key }
  if ((applied !== null || fold !== null) && autopilot === undefined) {
    return { ok: false, choice, reasons: [{ code: 'fold-unavailable' }] }
  }
  const current = forms.find((candidate) => candidate.key === applied?.primaryChildKey)
  const back =
    applied === null || again || current === undefined || autopilot === undefined
      ? null
      : await autopilot.planBack(meta, applied, current, fold === null ? null : form)
  const report =
    fold === null || autopilot === undefined
      ? null
      : // Judged as the device will be after the way back, not as it is now.
        await autopilot.preview(deviceId, fold, back?.back.moves)
  const plan = {
    meta,
    options,
    fold,
    again,
    back: back?.back ?? null,
    report,
    refusals: [...(back?.refusals ?? []), ...(report?.refusals ?? [])],
  }
  return { ok: true, plan: { ...plan, stamp: stampOf(key, plan) } }
}

const seenOf = (plan: FormPlan): Pick<SetDeviceFormResult, 'report' | 'back' | 'stamp'> => ({
  report: plan.report,
  back: plan.back,
  stamp: plan.stamp,
})

export interface SetFormInput {
  readonly deviceId: number
  readonly key: string
  readonly dryRun: boolean
  readonly stamp?: string | null | undefined
}

export async function setDeviceForm(
  pctx: ProviderContext,
  input: SetFormInput,
): Promise<SetDeviceFormResult> {
  const { deviceId, key, dryRun, stamp } = input
  const autopilot = pctx.foldAutopilot
  // This read only shapes the refusals and the preview; every write re-reads under the lock.
  const planned = await planChange(pctx, autopilot, deviceId, key)
  if (!planned.ok) return refused(planned.choice, planned.reasons)
  const { plan } = planned
  const choice = plan.meta.formChoice ?? null
  if (!dryRun && (stamp ?? plan.stamp) !== plan.stamp) {
    return refused(choice, [STATE_CHANGED, ...plan.refusals], seenOf(plan))
  }
  if (plan.refusals.length > 0) return refused(choice, plan.refusals, seenOf(plan))
  if (dryRun) return { status: 'dry-run', choice: key, refusals: [], ...seenOf(plan) }
  // A fold removes a device and going back creates one: never without a preview that was read.
  if ((plan.back !== null || plan.fold !== null) && typeof stamp !== 'string') {
    const why = stamp === undefined ? updateFirst(plan.meta.addonId) : CONFIRM_FIRST
    return refused(choice, [why], seenOf(plan))
  }
  if (plan.back !== null && autopilot !== undefined && typeof stamp === 'string') {
    return await autopilot.exclusive(deviceId, (steps) =>
      changeFolded(pctx, autopilot, { deviceId, key, stamp }, steps),
    )
  }
  if (plan.again && autopilot !== undefined) return await tryLeftAgain(autopilot, plan, key)
  return await foldOrKeep(pctx, plan, key)
}

/** The form in force, picked again: what earlier changes left on the device is tried again. */
async function tryLeftAgain(
  autopilot: FoldAutopilot,
  plan: FormPlan,
  key: string,
): Promise<SetDeviceFormResult> {
  const { moves, stayed } = await autopilot.exclusive(plan.meta.id, (steps) => steps.left())
  const left = stayedReasons(stayed)
  if (moves.length === 0 && left.length > 0) return refused(plan.meta.formChoice ?? null, left)
  const choice = plan.meta.formChoice ?? key
  return { status: 'applied', choice, refusals: left, report: null, back: null, stamp: null }
}

/**
 * The container was picked. What a fold cut short had moved goes back to the child it kept, and so
 * does what earlier changes left here; `pending` when that is not finished.
 */
async function settleContainer(
  autopilot: FoldAutopilot,
  deviceId: number,
  halfDone: boolean,
): Promise<Pick<SetDeviceFormResult, 'status' | 'refusals'>> {
  if (halfDone && autopilot.busy(deviceId)) {
    // The pass that is moving them sees the pick and gives them back at its end.
    void autopilot.settle(deviceId)
    return { status: 'pending', refusals: [GIVING_BACK] }
  }
  return await autopilot.exclusive(deviceId, async (steps) => {
    const undone = await steps.undo()
    if (undone.waiting.length > 0) {
      return { status: 'pending', refusals: [GIVING_BACK, ...undone.waiting] }
    }
    const { stayed } = await steps.left()
    return { status: 'applied', refusals: stayedReasons(stayed) }
  })
}

/** A device that is not folded: keep the container, or fold the child of the form. */
async function foldOrKeep(
  pctx: ProviderContext,
  plan: FormPlan,
  key: string,
): Promise<SetDeviceFormResult> {
  const deviceId = plan.meta.id
  const autopilot = pctx.foldAutopilot
  const committed = await commitPick(pctx, deviceId, { fold: plan.fold, formChoice: key })
  if (!committed.ok) return refused(committed.choice, committed.reasons)
  const applied = { status: 'applied', choice: key, refusals: [], back: null, stamp: null } as const
  if (plan.fold === null || autopilot === undefined) {
    const unsettled = committed.halfDone || plan.meta.formLeft !== undefined
    if (!unsettled || autopilot === undefined) return { ...applied, refusals: [], report: null }
    const settled = await settleContainer(autopilot, deviceId, committed.halfDone)
    return { ...applied, ...settled, report: null }
  }
  let report: ContainerFoldReport
  try {
    report = await autopilot.exclusive(deviceId, (steps) => steps.fold())
  } catch (err: unknown) {
    await undoPick(pctx, deviceId, plan.fold, key, committed.prior)
    await autopilot.settle(deviceId)
    throw err
  }
  if (APPLIED_STATUSES.has(report.status)) return { ...applied, refusals: [], report }
  const inForce = await undoPick(pctx, deviceId, plan.fold, key, committed.prior)
  // What the failed run had already moved goes back to the child it kept.
  await autopilot.settle(deviceId)
  return refused(inForce, report.refusals, { report })
}

/** A folded device: back to a container and then, for another form, the next fold. Runs alone on the device. */
async function changeFolded(
  pctx: ProviderContext,
  autopilot: FoldAutopilot,
  input: { readonly deviceId: number; readonly key: string; readonly stamp: string },
  steps: FormChangeSteps,
): Promise<SetDeviceFormResult> {
  const { deviceId, key, stamp } = input
  // Judged again now that nothing else runs on the device: what is applied is what was confirmed.
  const planned = await planChange(pctx, autopilot, deviceId, key)
  if (!planned.ok) return refused(planned.choice, [STATE_CHANGED, ...planned.reasons])
  const { plan } = planned
  const choice = plan.meta.formChoice ?? null
  if (plan.stamp !== stamp) {
    return refused(choice, [STATE_CHANGED, ...plan.refusals], seenOf(plan))
  }
  const committed = await commitBack(pctx, {
    judged: plan.meta,
    target: key,
    formOptions: plan.options,
    stays: plan.back?.stays ?? [],
  })
  if (!committed) return refused(choice, [STATE_CHANGED], seenOf(plan))
  const back = await steps.back()
  const childDeviceId = 'childDeviceId' in back ? back.childDeviceId : null
  const seen = {
    choice: key,
    stamp: null,
    back: plan.back === null ? null : { ...plan.back, childDeviceId },
  }
  if (back.kind === 'pending') {
    return { status: 'pending', refusals: [...back.reasons], report: null, ...seen }
  }
  const stayed = back.kind === 'done' ? stayedReasons(back.stayed) : []
  if (plan.fold === null) return { status: 'applied', refusals: stayed, report: null, ...seen }
  const report = await steps.fold()
  // The way back is done and the next fold is declared: refused now, it is retried by itself, as
  // soon as this change lets the device go.
  const status = APPLIED_STATUSES.has(report.status) ? 'applied' : 'pending'
  if (status === 'pending') void autopilot.settle(deviceId)
  return { status, refusals: [...stayed, ...report.refusals], report, ...seen }
}
