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
} from '@dominevo/ui-library'
import { CameraOff } from 'lucide-react'
import { lazy, type ReactNode, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext, useTile } from '../data/page-tiles'
import { MissingTile } from './TileCard'
import { useElementSize } from './use-element-size'
import { useOnScreen } from './use-on-screen'
import { useStill } from './use-still'
import { type CoreWidgetProps, textSetting } from './widget-props'

const CameraLive = lazy(() => import('./CameraLive').then((m) => ({ default: m.CameraLive })))

interface CameraStillProps {
  readonly deviceId: number
  readonly contain: boolean
  readonly name: string
  /** Its live view is open, over the still. */
  readonly covered: boolean
  readonly offline: boolean
  readonly connected: boolean
}

function CameraStill(props: CameraStillProps): ReactNode {
  const { deviceId, contain, name, covered, offline, connected } = props
  const { t } = useTranslation()
  const { ref: seenRef, onScreen } = useOnScreen<HTMLDivElement>()
  const { ref: sizeRef, size } = useElementSize<HTMLDivElement>()
  // A camera that is away has no new picture, at most the last one the hub kept.
  const wanted = covered || !onScreen ? 'no' : offline ? 'once' : 'often'
  const { status, src } = useStill(deviceId, size, wanted, connected)
  return (
    <div ref={seenRef} className="absolute inset-0">
      <div ref={sizeRef} className="absolute inset-0">
        {status === 'pending' && <Skeleton className="absolute inset-0 rounded-none" />}
        {status === 'failed' && (
          <span className="absolute inset-0 grid place-content-center justify-items-center gap-1.5 text-xs text-foreground-muted">
            <CameraOff className="size-5" aria-hidden />
            {t('dashboards.camera.noStill')}
          </span>
        )}
        {status === 'ok' && src !== null && (
          <img
            src={src}
            alt={t('dashboards.camera.still', { name })}
            draggable={false}
            className={cn(
              'absolute inset-0 size-full',
              contain ? 'object-contain' : 'object-cover',
            )}
          />
        )}
      </div>
    </div>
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
            <CameraLive deviceId={deviceId} />
          </Suspense>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

/** Green only while the hub says the camera is there; a state nobody knows has a hollow dot. */
function dotLook(state: string | undefined): string {
  if (state === undefined || state === 'unknown') return 'border border-neutral-on'
  return state === 'offline' ? 'bg-danger' : 'bg-success'
}

/** `undefined` = nobody knows how it is now. */
export const CameraDot = ({ state }: { readonly state: string | undefined }): ReactNode => (
  <span
    data-camera-state={state ?? 'unknown'}
    className={cn('size-2 shrink-0 rounded-full ring-1 ring-neutral-on/40', dotLook(state))}
  />
)

export interface CameraPictureProps {
  readonly deviceId: number
  readonly name: string
  readonly nameHidden?: boolean
  /** As the hub last said it. */
  readonly state: string | undefined
  /** The hub is there: what it said is how the camera is now. */
  readonly connected: boolean
  readonly contain?: boolean
  /** Something else answers a press on it: it does not open the live view. */
  readonly still?: boolean
}

/** Fills what holds it: the still with its state, and the live view behind a press. */
export function CameraPicture(props: CameraPictureProps): ReactNode {
  const { deviceId, name, nameHidden = false, contain = false, still = false } = props
  const { state: last, connected } = props
  // Without the hub nobody knows how the camera is now.
  const state = connected ? last : undefined
  const { t } = useTranslation()
  const [live, setLive] = useState(false)
  const picture = (
    <>
      <CameraStill
        deviceId={deviceId}
        contain={contain}
        name={name}
        covered={live}
        // One that was away when the hub left is not asked again and again either.
        offline={last === 'offline'}
        connected={connected}
      />
      <span className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-scrim to-transparent px-3 pb-3 pt-8 text-neutral-on">
        <CameraDot state={state} />
        {!nameHidden && <span className="truncate text-sm font-semibold">{name}</span>}
        {state === 'offline' && (
          <span className="shrink-0 text-xs">{t('dashboards.tile.offline')}</span>
        )}
      </span>
    </>
  )
  if (still) return <div className="relative h-full bg-surface">{picture}</div>
  return (
    <div className="relative h-full bg-surface">
      <Button
        type="button"
        variant="unstyled"
        aria-label={t('dashboards.camera.openLive', { name })}
        onClick={() => setLive(true)}
        className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        {picture}
      </Button>
      {live && <LiveDialog deviceId={deviceId} name={name} onClose={() => setLive(false)} />}
    </div>
  )
}

export function CameraWidget({ widget }: CoreWidgetProps): ReactNode {
  const { t } = useTranslation()
  const deviceId = widget.devices[0]
  const read = useTile(deviceId)
  const { connected } = usePageTilesContext()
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
  return (
    <CameraPicture
      deviceId={deviceId}
      name={title ?? tile?.name ?? t('dashboards.widget.camera')}
      nameHidden={widget.look?.title === 'hidden'}
      state={tile?.state}
      connected={connected}
      contain={widget.config['fit'] === 'contain'}
      // Another tap was chosen for it: the cell answers that one.
      still={widget.tap !== undefined}
    />
  )
}
