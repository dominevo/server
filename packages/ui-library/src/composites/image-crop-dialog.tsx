/**
 * Cut a square out of an image (planning#1259 S2.4): the whole picture with the kept square on it,
 * a zoom slider, and a live preview of what the square becomes at the field's aspect.
 *
 * The square moves by dragging it (a finger or a mouse) or with the arrow keys; the zoom keeps its
 * centre. The crop is in the artifact store's convention (`image-crop-math.ts`). The dialog only
 * asks: `onApply` is the owner's write and answers a refusal text or null when it landed.
 */
import { useRef, useState, type JSX, type KeyboardEvent, type PointerEvent } from 'react'
import type { GroupImageCrop } from '@dominevo/types'
import { useUiText } from '../contexts/ui-text'
import { Button } from '../primitives/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../primitives/dialog'
import { Slider } from '../primitives/slider'
import {
  centeredCrop,
  clampCrop,
  type ImageDimensions,
  MIN_CROP_SIZE,
  moveCrop,
  resizeCrop,
  sideFractions,
} from './image-crop-math'

/** Touch drags must not scroll the page under the picture. */
const DRAG_SURFACE = { touchAction: 'none' } as const
const KEY_STEP = 0.01
const PERCENT = 100

export interface ImageCropDialogProps {
  /** The URL the picture is read from. */
  readonly src: string
  /** The crop to start from; absent starts with the biggest centred square. */
  readonly initialCrop?: GroupImageCrop
  /** Width over height of the preview frame (the apps draw a square: 1). */
  readonly aspect: number
  /** Write the crop; resolves to the text of a refusal, or null when it landed. */
  readonly onApply: (crop: GroupImageCrop) => Promise<string | null>
  readonly onClose: () => void
}

interface DragStart {
  readonly pointerId: number
  readonly x: number
  readonly y: number
  readonly crop: GroupImageCrop
}

function percent(fraction: number): string {
  return `${fraction * PERCENT}%`
}

export function ImageCropDialog({
  src,
  initialCrop,
  aspect,
  onApply,
  onClose,
}: ImageCropDialogProps): JSX.Element {
  const t = useUiText()
  const [image, setImage] = useState<ImageDimensions | null>(null)
  const [crop, setCrop] = useState<GroupImageCrop | null>(initialCrop ?? null)
  const [failure, setFailure] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const frame = useRef<HTMLDivElement | null>(null)
  const drag = useRef<DragStart | null>(null)

  const onLoad = (dimensions: ImageDimensions): void => {
    setImage(dimensions)
    setCrop((current) =>
      current === null ? centeredCrop(dimensions) : clampCrop(current, dimensions),
    )
  }

  const side = image !== null && crop !== null ? sideFractions(crop.size, image) : null

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (crop === null || applying) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, crop }
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    const start = drag.current
    const box = frame.current?.getBoundingClientRect()
    if (start === null || box === undefined || image === null || start.pointerId !== e.pointerId) {
      return
    }
    setCrop(
      moveCrop(
        start.crop,
        (e.clientX - start.x) / box.width,
        (e.clientY - start.y) / box.height,
        image,
      ),
    )
  }
  const onPointerUp = (): void => {
    drag.current = null
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (crop === null || image === null) return
    const delta: Readonly<Record<string, readonly [number, number]>> = {
      ArrowLeft: [-KEY_STEP, 0],
      ArrowRight: [KEY_STEP, 0],
      ArrowUp: [0, -KEY_STEP],
      ArrowDown: [0, KEY_STEP],
    }
    const step = delta[e.key]
    if (step === undefined) return
    e.preventDefault()
    setCrop(moveCrop(crop, step[0], step[1], image))
  }

  const apply = async (): Promise<void> => {
    if (crop === null) return
    setApplying(true)
    setFailure(null)
    try {
      const refusal = await onApply(crop)
      if (refusal === null) onClose()
      else setFailure(refusal)
    } finally {
      setApplying(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !applying && onClose()}>
      <DialogContent width="sm" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle>{t('uiLibrary.imageField.cropTitle', 'Crop image')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <p className="text-caption text-foreground-subtle">
            {t(
              'uiLibrary.imageField.cropHint',
              'Drag the square, or use the arrow keys, to choose the part that is kept.',
            )}
          </p>
          <div
            ref={frame}
            className="relative mx-auto w-full overflow-hidden rounded-md border border-border bg-surface"
            // ui-check-ok: the picture's own proportions
            style={image === null ? undefined : { aspectRatio: image.width / image.height }}
          >
            <img
              src={src}
              alt=""
              className="block h-full w-full select-none"
              draggable={false}
              onLoad={(e) =>
                onLoad({
                  width: e.currentTarget.naturalWidth,
                  height: e.currentTarget.naturalHeight,
                })
              }
            />
            {crop !== null && side !== null && (
              <div
                role="slider"
                tabIndex={0}
                aria-label={t('uiLibrary.imageField.cropSquare', 'Kept square')}
                aria-valuemin={0}
                aria-valuemax={PERCENT}
                aria-valuenow={Math.round(crop.x * PERCENT)}
                className="absolute cursor-move rounded-sm border-2 border-primary bg-primary/10 outline-none focus-visible:ring-2 focus-visible:ring-primary"
                // ui-check-ok: the crop's geometry over the picture
                style={{
                  ...DRAG_SURFACE,
                  left: percent(crop.x),
                  top: percent(crop.y),
                  width: percent(side.w),
                  height: percent(side.h),
                }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={onKeyDown}
              />
            )}
          </div>
          {crop !== null && image !== null && (
            <div className="flex flex-wrap items-center gap-4">
              <div className="min-w-40 flex-1 space-y-1">
                <label className="text-caption font-medium text-foreground" htmlFor="crop-zoom">
                  {t('uiLibrary.imageField.cropZoom', 'Zoom')}
                </label>
                <Slider
                  id="crop-zoom"
                  min={MIN_CROP_SIZE}
                  max={1}
                  step={0.01}
                  value={1 + MIN_CROP_SIZE - crop.size}
                  disabled={applying}
                  onChange={(e) =>
                    setCrop(resizeCrop(crop, 1 + MIN_CROP_SIZE - Number(e.target.value), image))
                  }
                />
              </div>
              <CropPreview src={src} crop={crop} image={image} aspect={aspect} />
            </div>
          )}
          {failure !== null && (
            <p className="text-caption text-danger" role="alert">
              {failure}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={applying}>
            {t('uiLibrary.imageField.cancel', 'Cancel')}
          </Button>
          <Button onClick={() => void apply()} disabled={applying || crop === null}>
            {applying
              ? t('uiLibrary.imageField.working', 'Working…')
              : t('uiLibrary.imageField.apply', 'Use this crop')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** What the square becomes: the kept part of the picture, scaled to fill the frame. */
function CropPreview({
  src,
  crop,
  image,
  aspect,
}: {
  readonly src: string
  readonly crop: GroupImageCrop
  readonly image: ImageDimensions
  readonly aspect: number
}): JSX.Element {
  const t = useUiText()
  const side = sideFractions(crop.size, image)
  return (
    <div className="space-y-1">
      <span className="block text-caption font-medium text-foreground">
        {t('uiLibrary.imageField.cropPreview', 'Preview')}
      </span>
      <div
        data-testid="crop-preview"
        className="relative w-24 overflow-hidden rounded-md border border-border bg-surface"
        // ui-check-ok: the field's own aspect
        style={{ aspectRatio: aspect }}
      >
        <img
          src={src}
          alt=""
          className="absolute max-w-none select-none"
          draggable={false}
          // ui-check-ok: the crop's geometry over the picture
          style={{
            width: percent(1 / side.w),
            left: percent(-crop.x / side.w),
            top: percent(-crop.y / side.h),
          }}
        />
      </div>
    </div>
  )
}
