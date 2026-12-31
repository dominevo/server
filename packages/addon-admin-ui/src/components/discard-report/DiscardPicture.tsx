import type { DiscardedTrack } from '@dominevo/types'
import { Skeleton, useSystem } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthedImage } from '../../lib/authed-media'
import { hubPath } from '../../lib/mount'

interface Size {
  readonly width: number
  readonly height: number
}

interface BoxedImageProps {
  readonly src: string
  readonly box: DiscardedTrack['discard']['pictureBox']
  readonly alt: string
}

/** The stored crop with the subject's box drawn on it. */
function BoxedImage({ src, box, alt }: BoxedImageProps) {
  const [size, setSize] = useState<Size | null>(null)
  return (
    <>
      <img
        src={src}
        alt={alt}
        className={size && box ? 'hidden' : 'h-full w-full object-contain'}
        onLoad={(e) => {
          const { naturalWidth, naturalHeight } = e.currentTarget
          if (naturalWidth > 0 && naturalHeight > 0) {
            setSize({ width: naturalWidth, height: naturalHeight })
          }
        }}
      />
      {size && box && (
        <svg
          viewBox={`0 0 ${size.width} ${size.height}`}
          className="h-full w-full"
          role="img"
          aria-label={alt}
        >
          <image href={src} width={size.width} height={size.height} />
          <rect
            x={box.x * size.width}
            y={box.y * size.height}
            width={box.w * size.width}
            height={box.h * size.height}
            className="fill-none stroke-warning"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
    </>
  )
}

interface DiscardPictureProps {
  readonly track: DiscardedTrack
  readonly alt: string
}

export function DiscardPicture({ track, alt }: DiscardPictureProps) {
  const { t } = useTranslation()
  const system = useSystem()
  const { deviceId, trackId } = track
  const media = useQuery({
    queryKey: ['discard-media', deviceId, trackId],
    queryFn: () =>
      system.trpcClient.pipelineAnalytics.listDiscardedTrackMedia.query({ deviceId, trackId }),
    retry: false,
  })
  const file =
    media.data?.find((m) => m.kind === 'keyFrameSmall') ??
    media.data?.find((m) => m.kind === 'keyFrame')
  const image = useAuthedImage(file ? hubPath(file.url) : undefined)

  const note = (text: string) => <p className="text-caption text-foreground-subtle">{text}</p>
  return (
    <div className="flex h-40 items-center justify-center overflow-hidden bg-background">
      {media.isError ? (
        note(t('pipeline.discarded.pictureFailed'))
      ) : media.isPending ? (
        <Skeleton className="h-full w-full" />
      ) : !file ? (
        note(t('pipeline.discarded.pictureGone'))
      ) : image.failed ? (
        note(t('pipeline.discarded.pictureFailed'))
      ) : image.src === null ? (
        <Skeleton className="h-full w-full" />
      ) : (
        <BoxedImage src={image.src} box={track.discard.pictureBox} alt={alt} />
      )}
    </div>
  )
}
