import { useCallback, useEffect, useState } from 'react'

function read(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name)
}

/**
 * One URL search parameter as state, so a selection survives a reload. `push`
 * is for navigation (opening a host: Back returns to the list); everything
 * else replaces.
 */
export function useQueryParam(
  name: string,
): readonly [string | null, (next: string | null, mode?: 'push' | 'replace') => void] {
  const [value, setValue] = useState<string | null>(() => read(name))

  useEffect(() => {
    const sync = (): void => setValue(read(name))
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [name])

  const set = useCallback(
    (next: string | null, mode: 'push' | 'replace' = 'replace'): void => {
      const url = new URL(window.location.href)
      if (next === null) url.searchParams.delete(name)
      else url.searchParams.set(name, next)
      if (mode === 'push') window.history.pushState(window.history.state, '', url)
      else window.history.replaceState(window.history.state, '', url)
      setValue(next)
    },
    [name],
  )

  return [value, set]
}
