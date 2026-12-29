/**
 * Runs the container fold and its way back without an operator (planning#1204, planning#1462): the
 * triggers, one pass at a time per device, and what is worth saying about each.
 */
import {
  type ContainerFoldDeclaration,
  type ContainerFoldRecord,
  type ContainerFoldReport,
  type DeviceForm,
  errMsg,
} from '@dominevo/types'
import { resolveChild } from './container-child.js'
import { runContainerFold, undoWithdrawnFold } from './container-fold.js'
import { type ContainerFoldDeps, OWNER_FAILED, OWNER_NOT_READY } from './container-fold-refusals.js'
import { type BackPlan, type BackProgress, driveBack, planBack } from './container-unfold.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import type { ProviderContext } from './device-provider-context.js'

/** Why a pass was run: a register runs a parent that has not been applied, and reloads an applied one once; a boot reloads again. */
export type FoldPassReason = 'register' | 'boot'

/** The steps a change of form runs while it holds the device's slot. */
export interface FormChangeSteps {
  /** Advance the way back that was just committed. */
  back(): Promise<BackProgress>
  /** Apply the declaration stored on the device now. */
  fold(): Promise<ContainerFoldReport>
}

export interface FoldAutopilot {
  /** A device registered: it may be a parent with a declaration, or the child one waits for. */
  onRegistered(deviceIds: readonly (number | null | undefined)[]): void
  /** A `device-removal-hook` provider became ready: re-judge the parents that waited for an owner. */
  onOwnerReady(): void
  /** The boot pass over every parent with a declaration; resolves when each has been judged. */
  reconcile(deviceIds: readonly number[]): Promise<void>
  /** What applying `fold` to a device would do, judged without storing it or changing anything. */
  preview(deviceId: number, fold: ContainerFoldDeclaration): Promise<ContainerFoldReport>
  /** What going back from the applied fold would do; stores and changes nothing. */
  planBack(
    parent: PersistedDeviceMeta,
    fold: ContainerFoldRecord,
    form: DeviceForm,
  ): Promise<BackPlan>
  /** Run `work` behind any pass already running on the device, and hold the next ones off until it ends. */
  exclusive<T>(deviceId: number, work: (steps: FormChangeSteps) => Promise<T>): Promise<T>
  /** The provider of a device that is going back registered it in its old form: build it again, once per process. */
  onStaleForm(deviceId: number): void
  /** Run a pass now: a change that failed gives back what it had moved. */
  settle(deviceId: number): Promise<void>
}

/**
 * Applies a declared fold without an operator (planning#1204, amended). A clean
 * run is applied; a run that is not clean applies nothing and warns ONCE for that
 * set of blockers (the next pass with the same blockers stays quiet, a changed
 * set warns again). No timer: the triggers are the declaration arriving through a
 * register, the child's own register, and the boot pass. An applied fold is
 * frozen and never run again by a register.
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
  /** Devices going back whose old form was already rebuilt once in this process. */
  const staleTried = new Set<number>()

  /** Say a refusal once per set of reasons, and remember who has to answer. */
  const blocked = (
    deviceId: number,
    line: string,
    reasons: readonly string[],
    meta: Record<string, unknown>,
  ): void => {
    if (reasons.some((r) => r.startsWith(OWNER_NOT_READY) || r.startsWith(OWNER_FAILED)))
      waitingForOwner.add(deviceId)
    else waitingForOwner.delete(deviceId)
    const signature = [...reasons].sort().join('\n')
    if (warned.get(deviceId) === signature) return
    warned.set(deviceId, signature)
    logger.warn(line, { tags: { deviceId }, meta: { ...meta, blockedBy: reasons } })
  }

  /** The operation the journal names comes before anything else. `false`: it is not finished yet. */
  const resume = async (deviceId: number, reason: FoldPassReason): Promise<boolean> => {
    // A register is the provider at work: it creates the child itself. The boot pass asks for it.
    const back = await driveBack(pctx, deps, deviceId, reason === 'boot')
    if (back.kind === 'pending') {
      blocked(deviceId, 'container fold: the way back is not finished yet', back.reasons, {
        childDeviceId: back.childDeviceId,
      })
      return false
    }
    if (back.kind === 'done') warned.delete(deviceId)
    const standing = await undoWithdrawnFold(pctx, deps, deviceId)
    if (standing.length === 0) return true
    blocked(deviceId, 'container fold: a withdrawn fold is not undone yet', standing, {})
    return false
  }

  const judge = async (deviceId: number, reason: FoldPassReason): Promise<void> => {
    const first = await pctx.metaStore.rows.get(deviceId)
    if (first?.meta.formChange !== undefined && !(await resume(deviceId, reason))) return
    const row = await pctx.metaStore.rows.get(deviceId)
    const fold = row?.meta.fold
    if (row === null || row === undefined || fold === undefined) {
      warned.delete(deviceId)
      waitingForOwner.delete(deviceId)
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
      if (reason === 'register' && !childLeft && reloadTried.has(deviceId)) return
    }
    const result = await runContainerFold(pctx, deps, { deviceId, dryRun: false })
    if (result.status === 'child-missing') {
      // Nothing left to fold: stop waiting for an owner on its behalf.
      waitingForOwner.delete(deviceId)
      return
    }
    if (result.status === 'refused') {
      blocked(
        deviceId,
        'container fold not applied: it is blocked, nothing changed',
        result.refusals,
        { childDeviceId: result.childDeviceId, declaredType: result.declaredType },
      )
      return
    }
    warned.delete(deviceId)
    waitingForOwner.delete(deviceId)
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

  const schedule = (deviceId: number, reason: FoldPassReason): Promise<void> => {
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
      for (const id of [...waitingForOwner]) void schedule(id, 'register')
    },
    async reconcile(deviceIds) {
      await Promise.all(deviceIds.map((id) => schedule(id, 'boot')))
    },
    preview(deviceId, fold) {
      return runContainerFold(pctx, deps, { deviceId, dryRun: true, foldOverride: fold })
    },
    planBack: (parent, fold, form) => planBack(pctx, deps, parent, fold, form),
    exclusive(deviceId, work) {
      const prior = chain.get(deviceId) ?? Promise.resolve()
      const steps: FormChangeSteps = {
        back: () => driveBack(pctx, deps, deviceId, true),
        fold: async () => {
          const report = await runContainerFold(pctx, deps, { deviceId, dryRun: false })
          reloadTried.add(deviceId)
          warned.delete(deviceId)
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
  }
}
