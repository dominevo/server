/**
 * Discarded tracks on the Detection page (planning#1377): the report per camera, the labelling
 * queue and one camera's proposed bar. The address carries which of the three is open:
 * `?view=discarded`, `&camera=<id>` (proposal) or `&label=<id>|all` (queue).
 */
import { Button, EmptyState, ErrorBox, Skeleton, useSystem } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Footprints } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useDeviceList } from '../../hooks/useDevice'
import { DiscardLabelQueue } from './DiscardLabelQueue'
import { DiscardProposal } from './DiscardProposal'
import { DiscardReportTable } from './DiscardReportTable'

function parseId(raw: string | null): number | null {
  const id = raw === null ? Number.NaN : Number(raw)
  return Number.isInteger(id) && id > 0 ? id : null
}

interface DiscardReportViewProps {
  /** The page's Refresh counter: each press reads again what is on screen. */
  readonly refreshToken: number
}

/** For administrators: every method it calls is theirs, and so is the tab that opens it. */
export function DiscardReportView({ refreshToken }: DiscardReportViewProps) {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const system = useSystem()
  const devices = useDeviceList().data ?? []
  const report = useQuery({
    queryKey: ['discard-report'],
    queryFn: () => system.trpcClient.pipelineAnalytics.getDiscardReport.query({}),
    retry: false,
  })
  const { refetch } = report
  useEffect(() => {
    if (refreshToken > 0) void refetch()
  }, [refreshToken, refetch])

  const camera = parseId(params.get('camera'))
  const label = params.get('label')
  const queueOpen = label === 'all' || parseId(label) !== null
  const openReport = () => setParams({ view: 'discarded' })
  const openCamera = (deviceId: number) =>
    setParams({ view: 'discarded', camera: String(deviceId) })
  const openQueue = (deviceId: number | null) =>
    setParams({ view: 'discarded', label: deviceId === null ? 'all' : String(deviceId) })

  const row = report.data?.find((r) => r.deviceId === camera)

  const body = () => {
    if (queueOpen) {
      return (
        <DiscardLabelQueue
          key={label}
          deviceId={parseId(label)}
          devices={devices}
          refreshToken={refreshToken}
          onLabelled={() => void refetch()}
        />
      )
    }
    if (report.isPending) return <Skeleton className="h-40 w-full" />
    if (report.data === undefined) return null
    if (camera !== null && row) {
      return (
        <DiscardProposal
          key={camera}
          row={row}
          devices={devices}
          rereading={report.isFetching}
          onApplied={() => void refetch()}
          onLeave={openReport}
          onLabel={() => openQueue(camera)}
        />
      )
    }
    if (report.data.length === 0) {
      return <EmptyState icon={Footprints} title={t('pipeline.discarded.empty')} />
    }
    return (
      <DiscardReportTable
        rows={report.data}
        devices={devices}
        onOpen={openCamera}
        onLabel={openQueue}
      />
    )
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 p-2 sm:p-4">
        {(queueOpen || camera !== null) && (
          <Button size="sm" variant="ghost" className="self-start" onClick={openReport}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {t('pipeline.discarded.back')}
          </Button>
        )}
        {report.isError && <ErrorBox message={t('pipeline.discarded.reportFailed')} />}
        {body()}
      </div>
    </div>
  )
}
