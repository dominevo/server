/**
 * How React Query treats a COMMAND (a mutation) while the hub is unreachable.
 *
 * By default (`networkMode: 'online'`) React Query PAUSES a mutation started
 * while it believes it is offline and runs it when it is back online, with no
 * time limit. In the admin UI "offline" is "the hub socket is down"
 * (`query-socket-online.ts`), so "unlock" pressed in an outage ran when the hub
 * returned, however much later. `'always'` hands every command straight to the
 * SDK, which sends it within its limit or rejects it for good (D1248).
 *
 * Every `QueryClient` a hub command goes through takes these as
 * `defaultOptions.mutations`. Queries keep waiting: that is what they want.
 */
export interface CommandMutationDefaults {
  readonly networkMode: 'always'
  /** A command whose outcome is unknown must not be repeated by the library. */
  readonly retry: false
}

export const COMMAND_MUTATION_DEFAULTS: CommandMutationDefaults = {
  networkMode: 'always',
  retry: false,
}
