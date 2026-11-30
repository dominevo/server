/**
 * The Addons page filters, kept in the URL so they survive a reload and a node
 * switch (`useNodeUrlSelection` preserves every param except `node`):
 * `?updatable=1`, `?error=1`, `?source=npm|dev`, `?kind=integration` and the
 * `?capability=<name>` an integration's install pill links with. Replaced, not
 * pushed.
 */
import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ADDON_KIND_PARAM, parseAddonKindFilter } from '../lib/addon-kind-filter'
import { type AddonSourceFilter, parseAddonSourceFilter } from '../lib/addon-roster'

export interface AddonsFilters {
  readonly capability: string | null
  readonly updatableOnly: boolean
  readonly errorOnly: boolean
  readonly integrationsOnly: boolean
  readonly source: AddonSourceFilter | null
  /** True when any chip of the toolbar is on. */
  readonly anyChip: boolean
  readonly setUpdatableOnly: (next: boolean) => void
  readonly setErrorOnly: (next: boolean) => void
  readonly setIntegrationsOnly: (next: boolean) => void
  readonly setSource: (next: AddonSourceFilter | null) => void
  readonly clearChips: () => void
  readonly clearCapability: () => void
}

export function useAddonsFilters(): AddonsFilters {
  const [searchParams, setSearchParams] = useSearchParams()
  const capability = searchParams.get('capability')
  const updatableOnly = searchParams.get('updatable') === '1'
  const errorOnly = searchParams.get('error') === '1'
  const source = parseAddonSourceFilter(searchParams.get('source'))
  const integrationsOnly =
    parseAddonKindFilter(searchParams.get(ADDON_KIND_PARAM)) === 'integration'

  const patch = useCallback(
    (change: (params: URLSearchParams) => void): void => {
      const params = new URLSearchParams(searchParams)
      change(params)
      setSearchParams(params, { replace: true })
    },
    [searchParams, setSearchParams],
  )
  const flag = useCallback(
    (key: string, value: string) =>
      (next: boolean): void =>
        patch((p) => (next ? p.set(key, value) : p.delete(key))),
    [patch],
  )

  return {
    capability,
    updatableOnly,
    errorOnly,
    integrationsOnly,
    source,
    anyChip: updatableOnly || errorOnly || integrationsOnly || source !== null,
    setUpdatableOnly: flag('updatable', '1'),
    setErrorOnly: flag('error', '1'),
    setIntegrationsOnly: flag(ADDON_KIND_PARAM, 'integration'),
    setSource: (next) => patch((p) => (next === null ? p.delete('source') : p.set('source', next))),
    clearChips: () =>
      patch((p) => {
        for (const key of ['updatable', 'error', 'source', ADDON_KIND_PARAM]) p.delete(key)
      }),
    clearCapability: () => patch((p) => p.delete('capability')),
  }
}
