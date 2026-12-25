/**
 * Live events router — fixed core API (not a capability).
 *
 * Higher-level live-subscription API consumed by the admin UI dashboard.
 * Wraps `EventBusService` with per-device permission enforcement.
 */
import { z } from 'zod'
import type { SystemEvent } from '@dominevo/types'
import type { EventBusService } from '../../core/events/event-bus.service.js'
import type { AddonRegistryService } from '../../core/addon/addon-registry.service.js'
import { trpcRouter, protectedProcedure, iterableSubscription } from '../trpc/trpc.middleware.js'
import { liveEventInShareScope } from '@dominevo/server/system'
import { deviceAccessOf } from '../trpc/device-access.js'
import { scopedEventVisibility } from '../trpc/principal-visibility.js'
import { eventAs, isPublicEvent, publicRecent } from './public-event-filter.js'
import { shareViewGrantOf, userError } from '@dominevo/types'

// The pushed wire shape is `SystemEvent` from @dominevo/types — the exact
// type `EventBusService.subscribe` hands its handlers. It MUST be a type
// exported from @dominevo/types (not a local interface): the AppRouter
// type expansion (`scripts/generate-api-types.ts`) prints subscription
// output types by name, and a router-local name is unresolvable from the
// generated `packages/types/src/generated/addon-api.ts`.

export function createLiveEventsRouter(eb: EventBusService, ar: AddonRegistryService) {
  return trpcRouter({
    recentSystemEvents: protectedProcedure
      .input(
        z
          .object({
            category: z.string().optional(),
            limit: z.number().optional(),
          })
          .optional(),
      )
      .query(({ input, ctx }) => {
        // SECURITY (F0.5): a device-restricted scoped token must not read the
        // whole deployment's event history. `scopedEventVisibility` returns null
        // for admins (no filtering), or a per-event predicate that keeps only
        // what the caller may see: events of their devices, hints of their
        // dashboards. (Share-view tokens cannot reach this method — not allowlisted.)
        // An owner-only category (D224) is not history anyone may read. Both
        // projections run BEFORE the limit (`publicRecent`).
        const keep = scopedEventVisibility(ctx.user, ctx.deviceScopeLookup)
        return publicRecent(
          eb,
          input?.category ? { category: input.category } : {},
          input?.limit ?? 50,
          keep,
        ).map((event) => eventAs(ctx.user, event))
      }),

    onEvent: protectedProcedure
      .input(z.object({ category: z.string().optional() }))
      .subscription(({ input, ctx }) => {
        // Share-view principals get a device-filtered stream: only events
        // attributable to an in-scope device are pushed (fail closed —
        // unattributable events are dropped).
        const shareScope = shareViewGrantOf(ctx.user.scopes ?? [])
        // Non-share scoped tokens get the SAME projection keyed to what they may
        // view (F0.5); admins are unfiltered.
        const scopedKeep = shareScope
          ? null
          : scopedEventVisibility(ctx.user, ctx.deviceScopeLookup)
        return iterableSubscription<SystemEvent>((push) => {
          const filter: Record<string, unknown> = {}
          if (input.category) filter.category = input.category
          // Every branch refuses an owner-only category first (D224): a
          // subscriber that names no category gets every PUBLIC one.
          if (shareScope) {
            const allowedDeviceIds: ReadonlySet<number> = new Set(shareScope.deviceIds)
            return eb.subscribe(filter, (evt) => {
              if (isPublicEvent(evt) && liveEventInShareScope(evt, allowedDeviceIds))
                push(eventAs(ctx.user, evt))
            })
          }
          if (scopedKeep) {
            return eb.subscribe(filter, (evt) => {
              if (isPublicEvent(evt) && scopedKeep(evt)) push(eventAs(ctx.user, evt))
            })
          }
          return eb.subscribe(filter, (evt) => {
            if (isPublicEvent(evt)) push(eventAs(ctx.user, evt))
          })
        })
      }),

    onDeviceEvent: protectedProcedure
      .input(z.object({ deviceId: z.number() }))
      .subscription(({ input, ctx }) => {
        return iterableSubscription<unknown>((push) => {
          const deviceRegistry = ar.getDeviceRegistry()
          const device = deviceRegistry.getById(input.deviceId)
          if (!device)
            throw userError(
              'device.not-found',
              { id: input.deviceId },
              `Device id=${input.deviceId} not found`,
            )
          // The viewer row / token scopes decide, through the one matcher
          // (`deviceAccessOf`), with the device's ancestors: a camera granted
          // to the caller admits its accessories.
          if (!deviceAccessOf(ctx.user, input.deviceId, ctx.deviceScopeLookup).view) {
            throw userError('auth.access-denied', undefined, 'Access denied')
          }
          return eb.subscribe({ source: { type: 'device', id: input.deviceId } }, (evt) => {
            if (isPublicEvent(evt)) push(evt)
          })
        })
      }),
  })
}
