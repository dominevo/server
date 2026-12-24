/** The still of a camera, taken again while the page is seen; pressing it opens the live view. */
import {
  Button,
  cn,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Skeleton,
  useDeviceSnapshotImage,
} from '@dominevo/ui-library'
import { CameraOff } from 'lucide-react'
import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTile } from '../data/page-tiles'
import { MissingTile } from './TileCard'
import { type CoreWidgetProps, textSetting } from './widget-props'

const STILL_EVERY_MS = 10_000
const STILL_WIDTH = 960

const LivePanel = lazy(() =>
  import('../../components/device/PanelContent').then((m) => ({ default: m.StreamPanelContent })),
)

/** Counts up while the page is seen, and once as soon as it is seen again. */
function useStillTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const next = (): void => {
      if (document.visibilityState !== 'hidden') setTick((n) => n + 1)
    }
    const timer = setInterval(next, STILL_EVERY_MS)
    document.addEventListener('visibilitychange', next)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', next)
    }
  }, [])
  return tick
}

type StillPhase = 'pending' | 'ok' | 'failed'

interface StillProps {
  readonly deviceId: number
  readonly contain: boolean
  readonly name: string
}

function Still({ deviceId, contain, name }: StillProps): ReactNode {
  const { t } = useTranslation()
  const { src } = useDeviceSnapshotImage(deviceId, { width: STILL_WIDTH })
  const [opened] = useState(() => Date.now())
  const tick = useStillTick()
  const [phase, setPhase] = useState<StillPhase>('pending')
  return (
    <>
      {phase === 'pending' && <Skeleton className="absolute inset-0 rounded-none" />}
      {phase === 'failed' && (
        <span className="absolute inset-0 grid place-content-center justify-items-center gap-1.5 text-xs text-foreground-muted">
          <CameraOff className="size-5" aria-hidden />
          {t('dashboards.camera.noStill')}
        </span>
      )}
      {src !== null && (
        <img
          src={`${src}&t=${opened + tick}`}
          alt={t('dashboards.camera.still', { name })}
          draggable={false}
          onLoad={() => setPhase('ok')}
          onError={() => setPhase('failed')}
          className={cn(
            'absolute inset-0 size-full',
            contain ? 'object-contain' : 'object-cover',
            phase !== 'ok' && 'invisible',
          )}
        />
      )}
    </>
  )
}

interface LiveDialogProps {
  readonly deviceId: number
  readonly name: string
  readonly onClose: () => void
}

function LiveDialog({ deviceId, name, onClose }: LiveDialogProps): ReactNode {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="wide" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <Suspense fallback={<Skeleton className="aspect-video w-full" />}>
            <LivePanel deviceId={deviceId} />
          </Suspense>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

/** Green only when the hub says the camera is there; a state nobody knows has a hollow dot. */
function dotLook(state: string | undefined): string {
  if (state === undefined || state === 'unknown') return 'border border-neutral-on'
  return state === 'offline' ? 'bg-danger' : 'bg-success'
}

export function CameraWidget({ widget }: CoreWidgetProps): ReactNode {
  const { t } = useTranslation()
  const [live, setLive] = useState(false)
  const deviceId = widget.devices[0]
  const read = useTile(deviceId)
  const title = textSetting(widget, 'title')
  if (deviceId === undefined || read.status === 'gone') {
    return (
      <MissingTile
        icon={CameraOff}
        name={title ?? t('dashboards.widget.camera')}
        line={t('dashboards.tile.unavailable')}
      />
    )
  }
  const tile = read.status === 'ok' ? read.tile : undefined
  const name = title ?? tile?.name ?? t('dashboards.widget.camera')
  return (
    <div className="relative h-full bg-surface">
      <Button
        type="button"
        variant="unstyled"
        aria-label={t('dashboards.camera.openLive', { name })}
        onClick={() => setLive(true)}
        className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <Still deviceId={deviceId} contain={widget.config['fit'] === 'contain'} name={name} />
        <span className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-scrim to-transparent px-3 pb-3 pt-8 text-neutral-on">
          <span
            data-camera-state={tile?.state ?? 'unknown'}
            className={cn(
              'size-2 shrink-0 rounded-full ring-1 ring-neutral-on/40',
              dotLook(tile?.state),
            )}
          />
          <span className="truncate text-sm font-semibold">{name}</span>
          {tile?.state === 'offline' && (
            <span className="shrink-0 text-xs">{t('dashboards.tile.offline')}</span>
          )}
        </span>
      </Button>
      {live && <LiveDialog deviceId={deviceId} name={name} onClose={() => setLive(false)} />}
    </div>
  )
}
