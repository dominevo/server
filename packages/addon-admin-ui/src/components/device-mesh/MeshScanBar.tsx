/**
 * The explicit "Scan network" action of one mesh: a provider only walks its links when asked
 * (`deviceMesh.refresh`), so a map without links means "never scanned", not "no links". Shows
 * when the mesh was last read (`readAt`) and, while a scan runs, that it can take minutes.
 */
import {
  Button,
  ErrorBox,
  formatLastSeen,
  useDeviceMeshRefresh,
  useUiText,
} from '@dominevo/ui-library'
import { Radar } from 'lucide-react'

export interface MeshScanBarProps {
  /** The device the network was read through. */
  readonly deviceId: number
  /** Ms epoch of the newest read; `null` = never scanned. */
  readonly readAt: number | null
  /** Called after a scan settled, to re-read the topology. */
  readonly onScanned: () => void
}

export function MeshScanBar({ deviceId, readAt, onScanned }: MeshScanBarProps) {
  const t = useUiText()
  const scan = useDeviceMeshRefresh({ onSettled: onScanned })
  const lastScan =
    formatLastSeen(readAt, t) ?? t('uiLibrary.deviceMesh.neverScanned', 'Never scanned')
  const result = scan.data
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-foreground-muted">
          {readAt === null
            ? lastScan
            : t('uiLibrary.deviceMesh.lastScan', 'Last scan: {{when}}', {
                when: lastScan,
              })}
        </span>
        <Button
          size="sm"
          variant={readAt === null ? 'primary' : 'outline'}
          disabled={scan.isPending}
          onClick={() => scan.mutate({ deviceId })}
        >
          <Radar className="h-3.5 w-3.5" aria-hidden />
          {scan.isPending
            ? t('uiLibrary.deviceMesh.scanning', 'Scanning…')
            : t('uiLibrary.deviceMesh.scanNetwork', 'Scan network')}
        </Button>
      </div>
      <p className="text-[11px] text-foreground-subtle">
        {scan.isPending
          ? t(
              'uiLibrary.deviceMesh.scanRunning',
              'Scanning: this can take up to 3 minutes, every router is asked for its neighbours.',
            )
          : t(
              'uiLibrary.deviceMesh.scanHint',
              'A scan can take up to 3 minutes and asks every router for its neighbours; links and LQI appear once it finishes.',
            )}
      </p>
      {result !== undefined && !scan.isPending && (
        <p className="text-[11px] text-foreground-subtle">
          {t(
            'uiLibrary.deviceMesh.scanResult',
            '{{read}} read, {{failed}} failed, {{skipped}} skipped.',
            {
              read: result.readNodes,
              failed: result.failedNodes,
              skipped: result.skippedNodes,
            },
          )}
        </p>
      )}
      {scan.isError && (
        <ErrorBox
          message={t('uiLibrary.deviceMesh.scanFailed', 'The scan failed: {{reason}}', {
            reason: scan.error.message,
          })}
        />
      )}
    </div>
  )
}
