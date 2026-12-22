/**
 * Which of the devices a rule names the registry no longer has. A device is
 * missing only when the fleet list ANSWERED and lacks it: a list still loading
 * or one that failed names nothing, because not-yet-known must never look like
 * deleted (D315).
 */
import { useMemo } from 'react'
import { useDeviceManagerListAll } from '../../generated/system-hooks'

/** `named` without the ids `fleet` holds; none while `fleet` is `null` (not answered). Each id once. */
export function missingDeviceIds(
  fleet: ReadonlySet<number> | null,
  named: readonly number[],
): readonly number[] {
  if (fleet === null) return []
  return [...new Set(named)].filter((id) => !fleet.has(id))
}

/** The ids in `named` the shared slim fleet answered without. Same query as the device names: no second fetch. */
export function useMissingDeviceIds(named: readonly number[]): readonly number[] {
  const fleet = useDeviceManagerListAll({ projection: 'slim' })
  const answered = fleet.data !== undefined && !fleet.isError
  const ids = useMemo(
    () => (answered && fleet.data !== undefined ? new Set(fleet.data.map((d) => d.id)) : null),
    [answered, fleet.data],
  )
  const key = named.join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the contents of `named`
  return useMemo(() => missingDeviceIds(ids, named), [ids, key])
}
