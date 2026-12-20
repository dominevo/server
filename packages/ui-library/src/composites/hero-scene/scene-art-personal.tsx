import type { ReactNode } from 'react'
import type { SceneArtProps } from './scene-art'

/**
 * The illustrated centre of a personal device's hero: one picture per role (phone, tablet,
 * watch, e-reader), the way the other scenes draw their machine. The body is `surface` /
 * `border`, the accent is `currentColor` (the scene's tone); a pin on the screen stands for
 * the position the device reports. The one motion is the shimmer the other home scenes use,
 * which stops under `prefers-reduced-motion`.
 */
const BODY = 'fill-background-elevated stroke-border'
const SVG = 'h-32 w-auto max-w-full'

/** The position pin, centred on (x, y) at the bottom of its tip. */
function Pin({ x, y }: { readonly x: number; readonly y: number }): ReactNode {
  return (
    <g className="fill-current" transform={`translate(${String(x)} ${String(y)})`}>
      <path d="M0 0 C-10 -12 -14 -18 -14 -24 A14 14 0 0 1 14 -24 C14 -18 10 -12 0 0 Z" />
      <circle cx="0" cy="-24" r="5" className="fill-surface" />
    </g>
  )
}

function Phone({ running }: { readonly running: boolean }): ReactNode {
  return (
    <svg viewBox="0 0 120 170" aria-hidden="true" className={SVG}>
      <rect x="22" y="6" width="76" height="158" rx="14" className={BODY} strokeWidth="3" />
      <rect x="30" y="20" width="60" height="130" rx="6" className="fill-surface" />
      <rect x="48" y="11" width="24" height="4" rx="2" className="fill-border" />
      <Pin x={60} y={92} />
      <rect
        className={running ? 'hs-shimmer fill-current' : 'fill-border'}
        x="42"
        y="118"
        width="36"
        height="6"
        rx="2"
      />
    </svg>
  )
}

function Tablet({ running }: { readonly running: boolean }): ReactNode {
  return (
    <svg viewBox="0 0 200 140" aria-hidden="true" className={SVG}>
      <rect x="10" y="8" width="180" height="124" rx="14" className={BODY} strokeWidth="3" />
      <rect x="22" y="20" width="156" height="100" rx="6" className="fill-surface" />
      <Pin x={100} y={84} />
      <rect
        className={running ? 'hs-shimmer fill-current' : 'fill-border'}
        x="76"
        y="98"
        width="48"
        height="6"
        rx="2"
      />
    </svg>
  )
}

function Watch({ running }: { readonly running: boolean }): ReactNode {
  return (
    <svg viewBox="0 0 120 170" aria-hidden="true" className={SVG}>
      <rect x="36" y="4" width="48" height="40" rx="6" className="fill-border" />
      <rect x="36" y="126" width="48" height="40" rx="6" className="fill-border" />
      <rect x="18" y="38" width="84" height="94" rx="24" className={BODY} strokeWidth="3" />
      <rect x="102" y="70" width="6" height="22" rx="3" className="fill-border" />
      <rect x="26" y="46" width="68" height="78" rx="18" className="fill-surface" />
      <Pin x={60} y={96} />
      <rect
        className={running ? 'hs-shimmer fill-current' : 'fill-border'}
        x="46"
        y="106"
        width="28"
        height="5"
        rx="2"
      />
    </svg>
  )
}

function EReader({ running }: { readonly running: boolean }): ReactNode {
  return (
    <svg viewBox="0 0 120 170" aria-hidden="true" className={SVG}>
      <rect x="18" y="6" width="84" height="158" rx="10" className={BODY} strokeWidth="3" />
      <rect x="28" y="16" width="64" height="112" rx="3" className="fill-surface" />
      <g className="fill-border">
        <rect x="36" y="28" width="48" height="5" rx="2" />
        <rect x="36" y="42" width="40" height="5" rx="2" />
        <rect x="36" y="56" width="48" height="5" rx="2" />
        <rect x="36" y="70" width="34" height="5" rx="2" />
      </g>
      <Pin x={60} y={118} />
      <rect
        className={running ? 'hs-shimmer fill-current' : 'fill-border'}
        x="46"
        y="142"
        width="28"
        height="6"
        rx="3"
      />
    </svg>
  )
}

/** The illustration of one personal-device scene; `null` for a scene another file draws. */
export function PersonalSceneArt({ scene, running }: SceneArtProps): ReactNode {
  switch (scene) {
    case 'phone':
      return <Phone running={running} />
    case 'tablet':
      return <Tablet running={running} />
    case 'watch':
      return <Watch running={running} />
    case 'e-reader':
      return <EReader running={running} />
    default:
      return null
  }
}

export const PERSONAL_SCENES_WITH_ART: readonly SceneArtProps['scene'][] = [
  'phone',
  'tablet',
  'watch',
  'e-reader',
]
