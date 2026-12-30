/**
 * Reads the dashboards again when they may have changed: at once on the hint of the hub, and when the
 * hub is back, since what changed while it was away told nobody. A hint that got lost is covered by
 * the interval of the reads themselves.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useDashboardHost, useHubConnected } from './host'
import { readAgain } from './use-dashboards'

export function useDashboardChanges(callerId: string): void {
  const queries = useQueryClient()
  const { useDashboardsChanged } = useDashboardHost()
  // The revision says nothing here: sharing and unsharing do not raise it.
  useDashboardsChanged((id) => readAgain(queries, callerId, id))

  const connected = useHubConnected()
  const wasConnected = useRef(connected)
  useEffect(() => {
    if (connected && !wasConnected.current) readAgain(queries, callerId)
    wasConnected.current = connected
  }, [connected, queries, callerId])
}
