/**
 * One block's swap: the old runtime stops and the new one is built, with no
 * await between, so there is one writer at a time and the old one's memory is
 * final when the new one takes it.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { ComposerGrafts } from './composer-grafts.js'
import type { PlannedBlock } from './composer-plan.js'
import {
  newCompositionRuntime,
  type RuntimeFactoryDeps,
  writerFor,
} from './composer-runtime-factory.js'
import type { LiveComposition } from './composer-verdict.js'
import type { CompositionRuntime } from './composition-runtime.js'
import type { ExistingTargetSeedRead } from './existing-target.js'
import type { PulseFieldSeed } from './pulse-seed.js'
import { rebuildReasons, sameWriteTarget } from './rebuild-reason.js'

export interface SwapDeps {
  readonly factory: RuntimeFactoryDeps
  readonly onClaimEvent: Parameters<typeof writerFor>[3]
  readonly grafts: Pick<ComposerGrafts, 'plan'>
  readonly logger: IScopedLogger
  readonly tagsOf: (blockId: string) => { readonly deviceId?: number }
  readonly halt: (runtime: CompositionRuntime | null) => void
}

export interface SwapInput {
  readonly planned: PlannedBlock
  readonly previous: LiveComposition | undefined
  readonly device: LiveComposition['device']
  readonly restarted: boolean
  readonly targetSeed: ExistingTargetSeedRead | undefined
  readonly pulseSeeds: ReadonlyMap<string, PulseFieldSeed> | undefined
}

/** The new runtime of the block, or null when it runs none. */
export function swapRuntime(deps: SwapDeps, input: SwapInput): CompositionRuntime | null {
  const { planned: p, previous, device } = input
  // A placeholder plans no field, so it never runs a runtime.
  const writer = writerFor(deps.factory, p, device, deps.onClaimEvent)
  deps.halt(previous?.runtime ?? null)
  const inherited =
    previous?.runtime != null && sameWriteTarget(previous, p, device)
      ? previous.runtime.memory()
      : undefined
  const runtime =
    writer === null || p.fields.length === 0
      ? null
      : newCompositionRuntime(
          deps.factory,
          p,
          writer,
          input.targetSeed,
          input.pulseSeeds,
          inherited,
        )
  const targetId = p.target.kind === 'existing' ? p.target.deviceId : null
  if (writer !== null && p.target.kind === 'existing' && p.target.deviceId !== null)
    deps.grafts.plan({
      deviceId: p.target.deviceId,
      ref: p.target.ref,
      features: p.target.features,
      nativeCaps: p.target.nativeCaps,
      enabled: p.block.enabled,
      settled: p.problems.length === 0,
    })
  if (previous !== undefined && (previous.runtime !== null || runtime !== null)) {
    deps.logger.info('composition rebuilt', {
      tags: targetId === null ? deps.tagsOf(p.block.id) : { deviceId: targetId },
      meta: { blockId: p.block.id, reasons: rebuildReasons(previous, p, input.restarted) },
    })
  }
  return runtime
}
