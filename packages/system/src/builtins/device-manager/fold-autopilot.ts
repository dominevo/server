/**
 * Runs the container fold and its way back without an operator (planning#1204, planning#1462): the
 * triggers, one pass at a time per device, and what is worth saying about each.
 */
import {
  type ContainerFoldDeclaration,
  type ContainerFoldRecord,
  type ContainerFoldReport,
  type DeviceForm,
  type DeviceFormReason,
  errMsg,
  type RepointReferenceKey,
} from '@dominevo/types'
import { BACK_RETRY_DELAYS_MS, type BackAttempt } from './change-retry.js'
import { resolveChild } from './container-child.js'
import { runContainerFold, type UndoneFold, undoWithdrawnFold } from './container-fold.js'
import { type ContainerFoldDeps, WAITS_FOR_OWNER } from './container-fold-refusals.js'
import { type BackPlan, type BackProgress, driveBack, planBack } from './container-unfold.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'
import { type LeftProgress, type NextForm, returnLeft } from './form-stays.js'

/** Why a pass was run: a register runs a parent that has not been applied, and reloads an applied one once; a boot reloads again. `owner`: an owner became ready. `retry`: a spaced try is due. `again`: a pass that could not judge is run again, which uses up no spaced try. */
export type FoldPassReason = 'register' | 'boot' | 'owner' | 'retry' | 'again'

/** How long after a pass that could not judge anybody the next comes. */
const BROKEN_RETRY_MS = 5 * 60_000
/** The longest wait a timer can hold. */
const MAX_TIMER_MS = 2 ** 31 - 1

/** The steps a change of form runs while it holds the device's slot. */
export interface FormChangeSteps {
  /** Advance the way back that was just committed. */
  back(): Promise<BackProgress>
  /** Apply the declaration stored on the device now. */
  fold(): Promise<ContainerFoldReport>
  /** Give back what a fold that is not wanted any more had moved. */
  undo(): Promise<UndoneFold>
  /** Try again to give back what earlier changes left on the device. */
  left(): Promise<LeftProgress>
}

export interface FoldAutopilot {
  /** A device registered: it may be a parent with a declaration, or the child one waits for. */
  onRegistered(deviceIds: readonly (number | null | undefined)[]): void
  /** A `device-removal-hook` provider became ready: re-judge the parents that waited for an owner, or for a spaced try. */
  onOwnerReady(): void
  /** The boot pass over every parent with a declaration; resolves when each has been judged. */
  reconcile(deviceIds: readonly number[]): Promise<void>
  /** What applying `fold` to a device would do, judged without storing it or changing anything. */
  preview(
    deviceId: number,
    fold: ContainerFoldDeclaration,
    /** What a way back that comes first takes off the device: the fold is judged without it. */
    leaving?: readonly RepointReferenceKey[],
  ): Promise<ContainerFoldReport>
  /** What going back from the applied fold would do; stores and changes nothing. */
  planBack(
    parent: PersistedDeviceMeta,
    fold: ContainerFoldRecord,
    form: DeviceForm,
    next: NextForm,
  ): Promise<BackPlan>
  /** A pass is running on the device, or waits to. */
  busy(deviceId: number): boolean
  /** Run `work` behind any pass already running on the device, and hold the next ones off until it ends. */
  exclusive<T>(deviceId: number, work: (steps: FormChangeSteps) => Promise<T>): Promise<T>
  /** The provider of a device that is going back registered it in its old form: build it again, once per process. */
  onStaleForm(deviceId: number): void
  /** Run a pass now: a change that failed gives back what it had moved. */
  settle(deviceId: number): Promise<void>
  /** Drop the timers of the spaced tries; the row keeps when each is due. */
  dispose(): void
}

/**
 * Applies a declared fold without an operator (planning#1204, amended). A clean
 * run is applied; a run that is not clean applies nothing and warns ONCE for that
 * set of blockers (the next pass with the same blockers stays quiet, a changed
 * set warns again). The triggers are the declaration arriving through a register,
 * the child's own register, an owner becoming ready, and the boot pass. An applied
 * fold is frozen and never run again by a register. A way back an owner refused has a
 * timer: its tries are spaced over about a day, and the row says when the next is. A fold
 * that stopped half way has one too, at the same distances: until it ends, what moved names
 * a device that is not in its form yet.
 */
export function createFoldAutopilot(pctx: ProviderContext, deps: ContainerFoldDeps): FoldAutopilot {
  const logger = pctx.host.ctx.logger
  /** The blockers last warned about, per parent. */
  const warned = new Map<number, string>()
  /** One pass at a time per parent: a trigger during a pass queues behind it. */
  const chain = new Map<number, Promise<void>>()
  /** Parents a register already reloaded once in this process. */
  const reloadTried = new Set<number>()
  /** Parents whose last refusal was an owner that was not ready: that owner's readiness retries them. */
  const waitingForOwner = new Set<number>()
  /** Parents whose last refusal was settings of another form, with the form that was refused. */
  const heldBySettings = new Map<number, string>()
  /** Parents whose fold stopped half way, with the spaced tries it used up. */
  const halfDone = new Map<number, number>()
  /** Devices going back whose old form was already rebuilt once in this process. */
  const staleTried = new Set<number>()
  /** The next spaced try of a device, kept until its pass set another or finished. */
  const timers = new Map<number, ReturnType<typeof setTimeout>>()

  const disarm = (deviceId: number): void => {
    clearTimeout(timers.get(deviceId))
    timers.delete(deviceId)
  }
  const arm = (deviceId: number, at: number, reason: 'retry' | 'again' = 'retry'): void => {
    disarm(deviceId)
    const wait = Math.min(Math.max(at - Date.now(), 0), MAX_TIMER_MS)
    const timer = setTimeout(() => void schedule(deviceId, reason), wait)
    timer.unref()
    timers.set(deviceId, timer)
  }

  /** Nobody was judged (the owners could not even be listed): the next pass must still come. */
  const notJudged = (deviceId: number, err: unknown): never => {
    arm(deviceId, Date.now() + BROKEN_RETRY_MS, 'again')
    throw err
  }

  /** One step of the way back, with the timer of its next try. */
  const advance = async (
    deviceId: number,
    attempt: BackAttempt,
    mayReload: boolean,
  ): Promise<BackProgress> => {
    const back = await driveBack(pctx, deps, deviceId, { attempt, mayReload }).catch(
      (err: unknown): never => notJudged(deviceId, err),
    )
    if (back.kind === 'pending' && back.retryAt !== null) arm(deviceId, back.retryAt)
    else if (back.kind !== 'not-due') disarm(deviceId)
    return back
  }
  /** A register asks nobody while a try is set; the first one after a start or a change does. */
  const attemptOf = (deviceId: number, reason: FoldPassReason): BackAttempt => {
    if (reason === 'retry') return 'due'
    return reason === 'register' && timers.has(deviceId) ? 'register' : 'now'
  }

  /** Say a refusal once per set of reasons, and remember who has to answer. */
  const blocked = (
    deviceId: number,
    line: string,
    reasons: readonly DeviceFormReason[],
    meta: Record<string, unknown>,
  ): void => {
    if (reasons.some((r) => WAITS_FOR_OWNER.has(r.code))) waitingForOwner.add(deviceId)
    else waitingForOwner.delete(deviceId)
    const signature = reasons
      .map((r) => JSON.stringify(r))
      .toSorted()
      .join('\n')
    if (warned.get(deviceId) === signature) return
    warned.set(deviceId, signature)
    logger.warn(line, { tags: { deviceId }, meta: { ...meta, blockedBy: reasons } })
  }

  /** Remember a fold that settings of another form refused, and forget one that was judged otherwise. */
  const noteHeld = (deviceId: number, key: string, result: ContainerFoldReport): void => {
    if (result.refusals.some((reason) => reason.code === 'settings-held'))
      heldBySettings.set(deviceId, key)
    else heldBySettings.delete(deviceId)
  }

  /** A fold that moved something and was then refused is tried again by itself. `true`: it is one. */
  const armHalfDone = (
    deviceId: number,
    reason: FoldPassReason,
    result: ContainerFoldReport,
  ): boolean => {
    if (!result.refusals.some((one) => one.code === 'fold-incomplete')) {
      halfDone.delete(deviceId)
      return false
    }
    // Only a try that was due counts: a burst of registers must not use them up.
    const tries = (halfDone.get(deviceId) ?? 0) + (reason === 'retry' ? 1 : 0)
    halfDone.set(deviceId, tries)
    const delay = BACK_RETRY_DELAYS_MS[tries]
    if (delay !== undefined) arm(deviceId, Date.now() + delay)
    return true
  }

  const undo = async (deviceId: number, attempt: BackAttempt): Promise<UndoneFold> => {
    const undone = await undoWithdrawnFold(pctx, deps, deviceId, attempt).catch(
      (err: unknown): never => notJudged(deviceId, err),
    )
    if (undone.retryAt === null) return undone
    arm(deviceId, undone.retryAt)
    blocked(deviceId, 'container fold: a withdrawn fold is not undone yet', undone.waiting, {})
    return undone
  }

  /** A fold withdrawn while it ran gives back at its own end: its next try needs a timer too. */
  const armUndo = async (deviceId: number): Promise<void> => {
    const change = (await pctx.metaStore.rows.get(deviceId))?.meta.formChange
    const retryAt = change?.step === 'fold' ? change.undo?.retryAt : undefined
    if (retryAt !== undefined) arm(deviceId, retryAt)
  }

  /** The operation the journal names comes before anything else. `false`: it is not finished yet. */
  const resume = async (deviceId: number, reason: FoldPassReason): Promise<boolean> => {
    // A register is the provider at work: it creates the child itself. The boot pass asks for it.
    const attempt = attemptOf(deviceId, reason)
    const back = await advance(deviceId, attempt, reason === 'boot')
    if (back.kind === 'not-due') return false
    if (back.kind === 'pending') {
      blocked(deviceId, 'container fold: the way back is not finished yet', back.reasons, {
        childDeviceId: back.childDeviceId,
      })
      return false
    }
    if (back.kind === 'done') warned.delete(deviceId)
    return (await undo(deviceId, attempt)).retryAt === null
  }

  const judge = async (deviceId: number, reason: FoldPassReason): Promise<void> => {
    const first = await pctx.metaStore.rows.get(deviceId)
    if (first?.meta.formChange !== undefined && !(await resume(deviceId, reason))) return
    const row = await pctx.metaStore.rows.get(deviceId)
    const fold = row?.meta.fold
    if (row === null || row === undefined || fold === undefined) {
      warned.delete(deviceId)
      waitingForOwner.delete(deviceId)
      heldBySettings.delete(deviceId)
      halfDone.delete(deviceId)
      return
    }
    // A register does not give settings back: an owner that is ready, a boot or a pick may.
    if (
      reason === 'register' &&
      fold.appliedAt === undefined &&
      heldBySettings.get(deviceId) === fold.primaryChildKey
    ) {
      return
    }
    // Applied is frozen. What is left to do is a child a crash left behind, or a reload
    // that did not land (a fold stamped at the first register, an older provider): a
    // register reloads once per process and the boot pass again, because the reload
    // itself registers the parent and a provider that keeps building the old type would
    // otherwise loop.
    if (fold.appliedAt !== undefined) {
      // The right type is not the end: a hub killed between the stamp and the removal comes back
      // with the parent already in its form AND the child still there.
      const childLeft = (await resolveChild(pctx, row.meta, fold.primaryChildKey)) !== null
      if (row.meta.type === fold.type && !childLeft) {
        warned.delete(deviceId)
        return
      }
      if (reason !== 'boot' && !childLeft && reloadTried.has(deviceId)) return
    }
    const result = await runContainerFold(pctx, deps, { deviceId, dryRun: false })
    noteHeld(deviceId, fold.primaryChildKey, result)
    if (result.status === 'child-missing') {
      // Nothing left to fold: stop waiting for an owner on its behalf.
      waitingForOwner.delete(deviceId)
      return
    }
    if (result.status === 'refused') {
      const half = armHalfDone(deviceId, reason, result)
      blocked(
        deviceId,
        half
          ? 'container fold not applied: it stopped half way, part of it has moved, it is tried again'
          : 'container fold not applied: it is blocked, nothing changed',
        result.refusals,
        { childDeviceId: result.childDeviceId, declaredType: result.declaredType },
      )
      await armUndo(deviceId)
      return
    }
    warned.delete(deviceId)
    waitingForOwner.delete(deviceId)
    if (halfDone.delete(deviceId)) disarm(deviceId)
    reloadTried.add(deviceId)
    if (result.status === 'already-applied') return
    logger.info('container fold applied', {
      tags: { deviceId },
      meta: {
        status: result.status,
        childDeviceId: result.childDeviceId,
        settingsLost: result.repoint?.settingsLost ?? [],
        externalIdentityChange: result.repoint?.externalIdentityChange ?? [],
      },
    })
  }

  function schedule(deviceId: number, reason: FoldPassReason): Promise<void> {
    const prior = chain.get(deviceId) ?? Promise.resolve()
    const next = prior
      .then(() => judge(deviceId, reason))
      .catch((err: unknown) => {
        logger.error('container fold: the pass failed, the next register retries it', {
          tags: { deviceId },
          meta: { error: errMsg(err) },
        })
      })
    chain.set(deviceId, next)
    void next.then(() => {
      if (chain.get(deviceId) === next) chain.delete(deviceId)
    })
    return next
  }

  return {
    onRegistered(deviceIds) {
      for (const id of new Set(deviceIds)) {
        if (typeof id === 'number') void schedule(id, 'register')
      }
    },
    onOwnerReady() {
      for (const id of new Set([...waitingForOwner, ...timers.keys()])) void schedule(id, 'owner')
    },
    async reconcile(deviceIds) {
      await Promise.all(deviceIds.map((id) => schedule(id, 'boot')))
    },
    preview(deviceId, fold, leaving) {
      return runContainerFold(pctx, deps, {
        deviceId,
        dryRun: true,
        foldOverride: fold,
        ...(leaving === undefined ? {} : { leaving }),
      })
    },
    planBack: (parent, fold, form, next) => planBack(pctx, deps, parent, fold, form, next),
    busy: (deviceId) => chain.has(deviceId),
    exclusive(deviceId, work) {
      const prior = chain.get(deviceId) ?? Promise.resolve()
      const steps: FormChangeSteps = {
        back: () => advance(deviceId, 'now', true),
        undo: () => undo(deviceId, 'now'),
        left: () => returnLeft(pctx, deps, deviceId),
        fold: async () => {
          const report = await runContainerFold(pctx, deps, { deviceId, dryRun: false })
          const picked = (await pctx.metaStore.rows.get(deviceId))?.meta.fold?.primaryChildKey
          if (picked === undefined) heldBySettings.delete(deviceId)
          else noteHeld(deviceId, picked, report)
          reloadTried.add(deviceId)
          warned.delete(deviceId)
          if (report.status === 'refused') await armUndo(deviceId)
          return report
        },
      }
      const run = prior.then(() => work(steps))
      const settled = run.then(
        () => undefined,
        () => undefined,
      )
      chain.set(deviceId, settled)
      void settled.then(() => {
        if (chain.get(deviceId) === settled) chain.delete(deviceId)
      })
      return run
    },
    onStaleForm(deviceId) {
      if (staleTried.has(deviceId)) return
      staleTried.add(deviceId)
      void schedule(deviceId, 'boot')
    },
    settle: (deviceId) => schedule(deviceId, 'register'),
    dispose() {
      for (const deviceId of [...timers.keys()]) disarm(deviceId)
    },
  }
}
