import { useCallback, useState } from 'react'

function readStored(storageKey: string): ReadonlySet<string> {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (raw === null) return new Set()
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? new Set(parsed.filter((k): k is string => typeof k === 'string'))
      : new Set()
  } catch {
    return new Set()
  }
}

function writeStored(storageKey: string, ids: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify([...ids]))
  } catch {
    /* storage blocked: the choice lasts for this page view only */
  }
}

export interface CollapsedSections {
  isCollapsed: (id: string) => boolean
  toggle: (id: string) => void
}

/** Which sections the operator folded, remembered per browser. Absent = open. */
export function useCollapsedSections(storageKey: string): CollapsedSections {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => readStored(storageKey))
  const isCollapsed = useCallback((id: string) => collapsed.has(id), [collapsed])
  const toggle = useCallback(
    (id: string) => {
      setCollapsed((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        writeStored(storageKey, next)
        return next
      })
    },
    [storageKey],
  )
  return { isCollapsed, toggle }
}
