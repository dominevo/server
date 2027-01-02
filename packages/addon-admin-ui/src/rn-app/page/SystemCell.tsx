/**
 * What an administrator sees of the house (planning#1667): the summary of the system, the nodes of
 * the cluster, the recordings or the storage, as the home-screen widgets read them. A camera opens
 * its page. A person who is no administrator reads that it is not for them, and nothing else.
 */
import { type ReactElement, useCallback, useMemo } from 'react'
import { demoSummary, useDemo } from '../../dashboards/data/demo'
import { useSystem } from '../../dashboards/data/use-system'
import { systemBoard, systemFace, systemViewOf } from '../../dashboards/model/system'
import { useDateLocale, useKitOpenDevice } from '../kit-parts'
import { SystemTile } from '../tiles/SystemTile'
import { sayWith, useWords } from '../words'
import type { PageCellProps } from './PageCell'
import { useSeenMinute } from './use-seen-minute'

export function SystemCell({ widget, w, h }: PageCellProps): ReactElement {
  const openDevice = useKitOpenDevice()
  const onDevice = useCallback((deviceId: number) => void openDevice(deviceId), [openDevice])
  const text = useWords()
  const say = useMemo(() => sayWith(text), [text])
  const language = useDateLocale()
  const now = useSeenMinute()
  const demo = useDemo()
  // Offered, it is drawn at the view it starts with: the invented house of the phone has no other.
  const view = demo ? 'system' : systemViewOf(widget.config['view'])
  const { read: told, retry } = useSystem(view, !demo)
  const face = useMemo(() => {
    const clock = (at: number): string =>
      new Date(at).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })
    const read = demo ? { status: 'ok' as const, told: demoSummary() } : told
    return systemFace(systemBoard(read, view, { say, now, clock, language }), { w, h }, say)
  }, [demo, told, view, say, now, language, w, h])
  return (
    <SystemTile
      face={face}
      size={{ w, h }}
      onRetry={retry}
      retryLabel={say('dashboards.retry')}
      onDevice={onDevice}
    />
  )
}
