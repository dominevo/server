/** The hub half of a film taken offline (D1346): the methods, the plane and the hourly clean-up. */
import type { PlaneHandler } from '../plane-access.js'
import { createOfflineCopies, type OfflineCopies } from './copies.js'
import type { OfflineContext, OfflineDeps } from './context.js'
import { answered } from './errors.js'
import { sweepCopies } from './lifecycle.js'
import { createOfflineOpener } from './open.js'
import { createOfflinePlaneHandler, type OfflinePlaneDeps } from './plane.js'
import { OfflineRepo } from './repo.js'

export { OFFLINE_PLANE_PREFIX } from './open.js'
export type { OfflineDeps } from './context.js'

export interface MediaOffline {
  readonly provider: OfflineCopies & ReturnType<typeof createOfflineOpener>
  readonly plane: (deps: Omit<OfflinePlaneDeps, 'ctx'>) => PlaneHandler
  readonly sweep: () => Promise<void>
}

export function createMediaOffline(deps: OfflineDeps): MediaOffline {
  const ctx: OfflineContext = {
    ...deps,
    repo: new OfflineRepo(deps.db, deps.logger),
    sending: new Map(),
  }
  const copies = createOfflineCopies(ctx)
  const opener = createOfflineOpener(ctx)
  return {
    provider: {
      ...copies,
      prepareOfflineCopy: (input) => answered(ctx, () => copies.prepareOfflineCopy(input)),
      dropOfflineCopy: (input) => answered(ctx, () => copies.dropOfflineCopy(input)),
      openOfflineCopy: (input) => answered(ctx, () => opener.openOfflineCopy(input)),
    },
    plane: (plane) => createOfflinePlaneHandler({ ...plane, ctx }),
    sweep: () => sweepCopies(ctx),
  }
}
