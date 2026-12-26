/**
 * The defaults' watch for a spec that is not about it: it judges nothing and tells nobody
 * (`default-watch.spec.ts` drives the real one).
 */
import type { DefaultGuard } from '../../default-watch.js'

export const QUIET_WATCH: DefaultGuard = {
  statuses: async () => [],
  requireUsable: async () => {},
  unanswered: () => {},
  changed: () => {},
}
