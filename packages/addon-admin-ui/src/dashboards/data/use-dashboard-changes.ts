/**
 * Reads the dashboards again when they may have changed: at once on the hint of the hub, and when the
 * hub is back, since what changed while it was away told nobody. A hint that got lost is covered by
 * the interval of the reads themselves.
 */
import { EventCategory } from '@dominevo/types'
import { useLiveEvent } from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useConnectionHealth } from '../../hooks/useConnectionHealth'
import { fieldOf } from './read-errors'
import { readAgain } from './use-dashboards'

export function useDashboardChanges(callerId: string): void {
  const queries = useQueryClient()
  // The revision says nothing here: sharing and unsharing do not raise it.
  useLiveEvent(EventCategory.DashboardsChanged, ({ data }) => {
    const id = fieldOf(data, 'id')
    readAgain(queries, callerId, typeof id === 'string' ? id : undefined)
  })

  const connected = useConnectionHealth().kind === 'connected'
  const wasConnected = useRef(connected)
  useEffect(() => {
    if (connected && !wasConnected.current) readAgain(queries, callerId)
    wasConnected.current = connected
  }, [connected, queries, callerId])
}
