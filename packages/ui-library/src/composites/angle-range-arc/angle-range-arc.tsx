import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from 'react'
import { useUiText } from '../../contexts/ui-text'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import {
  type AngleBounds,
  type AngleHandle,
  type AngleRange,
  angleToValue,
  applyPreset,
  isSymmetric,
  moveHandle,
  presetSpans,
  snapAngle,
  valueToAngle,
} from './angle-range'

export type AngleArcOrientation = 'horizontal' | 'vertical'

export interface AngleRangeArcProps extends AngleBounds {
  readonly from: number
  readonly to: number
  /** `horizontal`: the arc opens downward from a pivot at the top. `vertical`: it opens to the right from a pivot at the left, positive angles up. */
  readonly orientation?: AngleArcOrientation
  readonly disabled?: boolean
  /** The range to send, once per gesture: on release, after a keyboard pause, on a preset. */
  readonly onCommit: (range: AngleRange) => void
  /** Name of the arc for assistive technology ("Horizontal oscillation"). */
  readonly ariaLabel: string
  readonly testId?: string
}

const SHORT = 140
const LONG = 240
const PIVOT = 16
const RADIUS = 110
const HANDLE_R = 11
const KEY_COMMIT_MS = 400
/** How long a committed range waits for the server's value before the draft goes back to it. */
const SETTLE_MS = 4000
/** PageUp / PageDown move a handle this many steps. */
const PAGE_STEPS = 6

const toRad = (deg: number): number => (deg * Math.PI) / 180

interface Point {
  readonly x: number
  readonly y: number
}

/** Everything that differs between the two orientations. */
function geometry(orientation: AngleArcOrientation): {
  readonly width: number
  readonly height: number
  readonly pivot: Point
  readonly at: (angle: number, radius: number) => Point
  readonly angleOf: (dx: number, dy: number) => number
} {
  if (orientation === 'horizontal') {
    const pivot = { x: LONG / 2, y: PIVOT }
    return {
      width: LONG,
      height: SHORT,
      pivot,
      at: (a, r) => ({ x: pivot.x + r * Math.sin(toRad(a)), y: pivot.y + r * Math.cos(toRad(a)) }),
      angleOf: (dx, dy) => (Math.atan2(dx, dy) * 180) / Math.PI,
    }
  }
  const pivot = { x: PIVOT, y: LONG / 2 }
  return {
    width: SHORT,
    height: LONG,
    pivot,
    at: (a, r) => ({ x: pivot.x + r * Math.cos(toRad(a)), y: pivot.y - r * Math.sin(toRad(a)) }),
    angleOf: (dx, dy) => (Math.atan2(-dy, dx) * 180) / Math.PI,
  }
}

const fmt = (p: Point): string => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`

/**
 * An angle range on an arc: two draggable handles, the span in the middle,
 * symmetric / asymmetric editing and quick spans. Generic: the bounds, the
 * step and the narrowest span come from the caller (a device's reported
 * limits), never from here. Pointer and keyboard; one commit per gesture.
 */
export function AngleRangeArc({
  from,
  to,
  min,
  max,
  step,
  minSpan,
  orientation = 'horizontal',
  disabled = false,
  onCommit,
  ariaLabel,
  testId,
}: AngleRangeArcProps): ReactElement {
  const t = useUiText()
  const bounds: AngleBounds = { min, max, step, minSpan }
  const [draft, setDraft] = useState<AngleRange>({ from, to })
  const [symmetric, setSymmetric] = useState(isSymmetric({ from, to }))
  const [dragging, setDragging] = useState<AngleHandle | null>(null)
  const [focused, setFocused] = useState<AngleHandle | null>(null)
  const latest = useRef<AngleRange>(draft)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const draggingRef = useRef<AngleHandle | null>(null)
  const served = useRef<AngleRange>({ from, to })
  served.current = { from, to }
  const geo = geometry(orientation)

  // The server's value wins whenever no gesture is under way.
  useEffect(() => {
    if (draggingRef.current !== null || timer.current !== null) return
    if (settle.current !== null) clearTimeout(settle.current)
    settle.current = null
    const next = { from, to }
    latest.current = next
    setDraft(next)
  }, [from, to])
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
      if (settle.current !== null) clearTimeout(settle.current)
    },
    [],
  )

  const apply = (range: AngleRange): void => {
    latest.current = range
    setDraft(range)
  }
  const commit = (range: AngleRange): void => {
    if (range.from === from && range.to === to) return
    onCommit(range)
    // A refused commit leaves the served value as it was: the draft goes back to it.
    if (settle.current !== null) clearTimeout(settle.current)
    settle.current = setTimeout(() => {
      settle.current = null
      if (draggingRef.current === null && timer.current === null) apply(served.current)
    }, SETTLE_MS)
  }
  const valueAt = (e: PointerEvent<SVGSVGElement>): number => {
    const box = e.currentTarget.getBoundingClientRect()
    const k = geo.width / box.width
    const angle = geo.angleOf(
      (e.clientX - box.left) * k - geo.pivot.x,
      (e.clientY - box.top) * k - geo.pivot.y,
    )
    return angleToValue(Math.max(-90, Math.min(90, angle)), bounds)
  }
  const onDown = (e: PointerEvent<SVGSVGElement>): void => {
    if (disabled) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const v = valueAt(e)
    const handle: AngleHandle =
      Math.abs(v - draft.from) === Math.abs(v - draft.to)
        ? v > draft.to
          ? 'to'
          : 'from'
        : Math.abs(v - draft.from) < Math.abs(v - draft.to)
          ? 'from'
          : 'to'
    draggingRef.current = handle
    setDragging(handle)
    apply(moveHandle(draft, handle, v, bounds, symmetric))
  }
  const onMove = (e: PointerEvent<SVGSVGElement>): void => {
    if (dragging !== null)
      apply(moveHandle(latest.current, dragging, valueAt(e), bounds, symmetric))
  }
  const onUp = (): void => {
    if (dragging === null) return
    draggingRef.current = null
    setDragging(null)
    commit(latest.current)
  }
  const onKey =
    (handle: AngleHandle) =>
    (e: KeyboardEvent<SVGCircleElement>): void => {
      if (disabled) return
      const current = latest.current
      const base = handle === 'from' ? current.from : current.to
      const target = keyTarget(e.key, handle, base, (current.from + current.to) / 2)
      if (target === null) return
      e.preventDefault()
      apply(moveHandle(current, handle, target, bounds, symmetric))
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        timer.current = null
        commit(latest.current)
      }, KEY_COMMIT_MS)
    }

  /** Where a key sends a handle; null for a key that is not ours. */
  function keyTarget(
    key: string,
    handle: AngleHandle,
    base: number,
    centre: number,
  ): number | null {
    if (key === 'ArrowRight' || key === 'ArrowUp') return snapAngle(base + step, bounds)
    if (key === 'ArrowLeft' || key === 'ArrowDown') return snapAngle(base - step, bounds)
    if (key === 'PageUp') return snapAngle(base + PAGE_STEPS * step, bounds)
    if (key === 'PageDown') return snapAngle(base - PAGE_STEPS * step, bounds)
    if (key !== 'Home' && key !== 'End') return null
    // Symmetric: the key that shrinks the sweep goes to the centre, not past it.
    const narrowing = (handle === 'to') === (key === 'Home')
    if (symmetric && narrowing) return centre
    return key === 'Home' ? min : max
  }

  const span = draft.to - draft.from
  const a1 = valueToAngle(draft.from, bounds)
  const a2 = valueToAngle(draft.to, bounds)
  const p1 = geo.at(a1, RADIUS)
  const p2 = geo.at(a2, RADIUS)
  const lo = geo.at(valueToAngle(min, bounds), RADIUS)
  const hi = geo.at(valueToAngle(max, bounds), RADIUS)
  const arcTo = (b: Point): string => `A ${String(RADIUS)} ${String(RADIUS)} 0 0 0 ${fmt(b)}`
  const spans = presetSpans(bounds)
  const word = (id: AngleHandle): string =>
    id === 'from' ? t('uiLibrary.angleArc.from', 'From') : t('uiLibrary.angleArc.to', 'To')

  const handle = (id: AngleHandle, value: number, p: Point): ReactElement => (
    <circle
      cx={p.x}
      cy={p.y}
      r={dragging === id ? HANDLE_R + 2 : HANDLE_R}
      strokeWidth={3}
      stroke="currentColor"
      className="fill-surface text-primary-text outline-none"
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={`${ariaLabel}: ${word(id)}`}
      aria-valuemin={id === 'from' ? min : draft.from}
      aria-valuemax={id === 'from' ? draft.to : max}
      aria-valuenow={value}
      aria-valuetext={`${String(value)}°`}
      aria-disabled={disabled}
      data-testid={testId === undefined ? undefined : `${testId}-${id}`}
      onKeyDown={onKey(id)}
      onFocus={() => setFocused(id)}
      onBlur={() => setFocused(null)}
    />
  )

  return (
    <div
      className={cn('flex flex-col gap-3', disabled && 'opacity-60')}
      data-testid={testId}
      data-symmetric={symmetric}
    >
      <div
        className="flex gap-1"
        role="group"
        aria-label={t('uiLibrary.angleArc.mode', 'Editing mode')}
      >
        {([true, false] as const).map((sym) => (
          <Button
            key={String(sym)}
            size="xs"
            variant={symmetric === sym ? 'primary' : 'outline'}
            aria-pressed={symmetric === sym}
            disabled={disabled}
            data-testid={testId === undefined ? undefined : `${testId}-${sym ? 'sym' : 'asym'}`}
            onClick={() => setSymmetric(sym)}
          >
            {sym
              ? t('uiLibrary.angleArc.symmetric', 'Symmetric')
              : t('uiLibrary.angleArc.asymmetric', 'Asymmetric')}
          </Button>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${String(geo.width)} ${String(geo.height)}`}
        className={cn(
          'mx-auto h-auto touch-none select-none',
          orientation === 'horizontal' ? 'w-full max-w-72' : 'w-28',
        )}
        role="group"
        aria-label={ariaLabel}
        onPointerDown={onDown}
        onPointerMove={dragging === null ? undefined : onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <path
          d={`M ${fmt(geo.pivot)} L ${fmt(lo)} ${arcTo(hi)} Z`}
          className="fill-foreground/5 stroke-border"
          strokeDasharray="3 3"
          strokeWidth={1}
        />
        <path d={`M ${fmt(geo.pivot)} L ${fmt(p1)} ${arcTo(p2)} Z`} className="fill-primary/15" />
        <path
          d={`M ${fmt(p1)} ${arcTo(p2)}`}
          fill="none"
          strokeWidth={6}
          strokeLinecap="round"
          className="stroke-primary"
        />
        <line
          x1={geo.pivot.x}
          y1={geo.pivot.y}
          x2={p1.x}
          y2={p1.y}
          className="stroke-primary/50"
          strokeWidth={1}
        />
        <line
          x1={geo.pivot.x}
          y1={geo.pivot.y}
          x2={p2.x}
          y2={p2.y}
          className="stroke-primary/50"
          strokeWidth={1}
        />
        <circle cx={geo.pivot.x} cy={geo.pivot.y} r={4} className="fill-foreground-muted" />
        {focused === null ? null : (
          <circle
            cx={(focused === 'from' ? p1 : p2).x}
            cy={(focused === 'from' ? p1 : p2).y}
            r={HANDLE_R + 5}
            fill="none"
            strokeWidth={2}
            className="stroke-foreground pointer-events-none"
            data-testid={testId === undefined ? undefined : `${testId}-focus`}
          />
        )}
        {handle('from', draft.from, p1)}
        {handle('to', draft.to, p2)}
      </svg>
      <div className="text-center" aria-live="polite">
        <div
          className="text-2xl font-semibold tabular-nums"
          data-testid={testId === undefined ? undefined : `${testId}-span`}
        >
          {span}°
        </div>
        <div className="text-xs text-foreground-muted tabular-nums">
          {draft.from}° … {draft.to}°
        </div>
      </div>
      {minSpan !== null ? (
        <p className="text-xs text-foreground-muted">
          {t('uiLibrary.angleArc.minSpan', 'The narrowest span you can set is {{span}}°.', {
            span: minSpan,
          })}
        </p>
      ) : null}
      {spans.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-foreground-muted">
            {t('uiLibrary.angleArc.quick', 'Quick setup')}
          </span>
          <div className="flex flex-wrap gap-1">
            {spans.map((s) => (
              <Button
                key={s}
                size="xs"
                variant={span === s ? 'primary' : 'outline'}
                disabled={disabled}
                data-testid={testId === undefined ? undefined : `${testId}-preset-${String(s)}`}
                onClick={() => {
                  const next = applyPreset(draft, s, bounds)
                  apply(next)
                  commit(next)
                }}
              >
                {s}°
              </Button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
