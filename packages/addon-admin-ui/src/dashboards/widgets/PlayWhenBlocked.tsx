/**
 * A web view may refuse to start a video nobody pressed: the picture then stays on its first image and
 * nothing says why. This watches the video it wraps and offers the press that starts it.
 */
import { Button } from '@dominevo/ui-library'
import { Play } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

const LOOK_EVERY_MS = 500
/** A video that is about to play is paused for a moment too. */
const PAUSED_LOOKS = 3

const waitingVideo = (box: HTMLElement | null): HTMLVideoElement | null => {
  const video = box?.querySelector('video') ?? null
  return video?.srcObject && video.paused ? video : null
}

export function PlayWhenBlocked({ children }: { readonly children: ReactNode }): ReactNode {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    let looks = 0
    const timer = setInterval(() => {
      looks = waitingVideo(box.current) === null ? 0 : looks + 1
      setBlocked(looks >= PAUSED_LOOKS)
    }, LOOK_EVERY_MS)
    return () => clearInterval(timer)
  }, [])
  const play = (): void => {
    const video = waitingVideo(box.current)
    if (video === null) return setBlocked(false)
    // Refused again, the button stays.
    video.play().then(
      () => setBlocked(false),
      () => undefined,
    )
  }
  return (
    <div ref={box} className="relative h-full">
      {children}
      {blocked && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <Button type="button" className="pointer-events-auto shadow-lg" onClick={play}>
            <Play className="size-4" aria-hidden />
            {t('dashboards.camera.play')}
          </Button>
        </div>
      )}
    </div>
  )
}
