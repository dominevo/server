import {
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useMemo,
  useId,
  useRef,
  useState,
} from 'react'
import { cn } from '../../../lib/cn'
import { useUiText } from '../../../contexts/ui-text'
import { DEVICE_CARD_CSS } from '../card-css'
import { ButtonGroup } from '../parts/ButtonGroup'
import { ValueChip } from '../parts/ValueChip'
import { DeviceCardAsksFirstContext } from './asks-first'
import { ConsumablesButton, ReasonLine, SupplyChip } from './BottomLine'
import {
  BatteryCorner,
  CornerLayoutProvider,
  MotionCorner,
  PowerCorner,
  RemoteCorner,
  StateCorner,
} from './Corner'
import { type CardGating, CardGatingProvider } from './gating'
import type { CardCommon, CardCommonActions, CardFault, CardOrientation, CardState } from './model'
import { HistoryView, RemoteView } from './Overlays'
import { OverlayBoxProvider } from './overlay-box'
import { SceneGrid, type SceneZones } from './SceneGrid'

/** One swappable scene of a multi-view card: the switcher chip and the zones it draws. */
export interface DeviceCardSceneView {
  readonly id: string
  readonly label: string
  readonly scene: SceneZones
}

/** Horizontal travel, in px, that a swipe needs to change the scene. */
const SWIPE_MIN_PX = 48

/** A touch that starts in a horizontally scrolling element scrolls it; it is not a scene swipe. */
function startsInHorizontalScroller(target: EventTarget, boundary: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el !== null; el = el.parentElement) {
    if (el instanceof HTMLElement && el.scrollWidth > el.clientWidth) {
      const overflow = getComputedStyle(el).overflowX
      if (overflow === 'auto' || overflow === 'scroll') return true
    }
    if (el === boundary) return false
  }
  return false
}

export interface DeviceCardProps {
  /** The device type the scene draws (`plug`, `climate`): a hook for specs and shots. */
  readonly kind: string
  readonly common: CardCommon
  readonly actions?: CardCommonActions
  readonly orientation?: CardOrientation
  readonly state: CardState
  /** What the device is doing, for the scene's colour and animation. */
  readonly activity?: string
  readonly scene: SceneZones
  /**
   * Several scenes on one card (heat pump: overview, circuits, hot water).
   * With two or more, the card draws a switcher above the scene and a
   * horizontal swipe on the scene moves to the next / previous one; `scene`
   * is the fallback while fewer than two are given. One view is not a choice,
   * so no switcher is drawn.
   */
  readonly sceneViews?: readonly DeviceCardSceneView[]
  /** The id of the scene shown first (default: the first of `sceneViews`). */
  readonly initialSceneView?: string
  readonly className?: string
  /** Draw the device name (default true); false when the host already names the device. */
  readonly showName?: boolean
  /** Controls the remote sheet draws under the keys (a media player's shuffle and repeat). */
  readonly remoteExtra?: ReactNode
  /** Opens on this view. The shot harness uses `remote` so the sheet is on screen. */
  readonly initialView?: DeviceCardView
  /**
   * `card` (default): the card's own frame — border, surface, padding, max width
   * and the top line. `bare`: only the scene and what hangs under it, full width
   * on the host's background; the host draws integration and reachability in
   * its own header (the viewer's device sheet). Defaults to the nearest
   * {@link DeviceCardFrameProvider}, so a host frames every card it mounts.
   */
  readonly frame?: DeviceCardFrame
  /**
   * Whether the state corner opens the History / Actions view (default true,
   * or what the nearest {@link DeviceCardFrameProvider} says). False draws the
   * state as plain text: no click affordance and no view. A host that shows
   * the same history and actions itself (the quick-detail tabs) turns it off.
   */
  readonly historyView?: boolean
}

export type DeviceCardView = 'scene' | 'history' | 'remote'

/** How a card is framed: its own card, or bare inside a host that frames it. */
export type DeviceCardFrame = 'card' | 'bare'

const DeviceCardFrameContext = createContext<DeviceCardFrame>('card')
const DeviceCardFillContext = createContext<boolean>(false)
const DeviceCardHistoryViewContext = createContext<boolean>(true)

export interface DeviceCardFrameProviderProps {
  readonly frame: DeviceCardFrame
  /**
   * The host gave the card a definite height (the viewer's sheet): the card
   * takes all of it and the History / Remote overlays fill it, so the views
   * swap in one box. The host's own chain must be `h-full` down to the card.
   */
  readonly fill?: boolean
  /** False: no card below opens its History / Actions view (see {@link DeviceCardProps.historyView}). */
  readonly historyView?: boolean
  /**
   * True: a lock and an alarm below ask before every command (see `useDeviceCardAsksFirst`). For a
   * host where a card is pressed in passing, such as a dashboard.
   */
  readonly asksFirst?: boolean
  readonly children: ReactNode
}

/** The frame the nearest {@link DeviceCardFrameProvider} asks for (default `card`). */
export function useDeviceCardFrame(): DeviceCardFrame {
  return useContext(DeviceCardFrameContext)
}

/** Whether the host gave the card a definite height (see {@link DeviceCardFrameProvider}). */
export function useDeviceCardFill(): boolean {
  return useContext(DeviceCardFillContext)
}

/** Whether the nearest {@link DeviceCardFrameProvider} lets cards open their History / Actions view. */
export function useDeviceCardHistoryView(): boolean {
  return useContext(DeviceCardHistoryViewContext)
}

/** Frames every device card below it — a host page that draws the frame itself. */
export function DeviceCardFrameProvider({
  frame,
  fill = false,
  historyView = true,
  asksFirst = false,
  children,
}: DeviceCardFrameProviderProps): ReactElement {
  return (
    <DeviceCardFrameContext.Provider value={frame}>
      <DeviceCardFillContext.Provider value={fill}>
        <DeviceCardHistoryViewContext.Provider value={historyView}>
          <DeviceCardAsksFirstContext.Provider value={asksFirst}>
            {children}
          </DeviceCardAsksFirstContext.Provider>
        </DeviceCardHistoryViewContext.Provider>
      </DeviceCardFillContext.Provider>
    </DeviceCardFrameContext.Provider>
  )
}

/**
 * The device's current faults, one chip each, in the frame under the name and
 * above the scene — never on the scene. Hidden while the query is unanswered
 * and when the device is clear (the model passes `[]` in both cases).
 */
export function CardFaults({
  faults,
}: {
  readonly faults: readonly CardFault[]
}): ReactElement | null {
  const t = useUiText()
  if (faults.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="dc-faults">
      {faults.map((fault, i) => (
        <ValueChip
          key={`${i}-${fault.label}`}
          glyph="warning"
          tone={fault.severity === 'error' ? 'danger' : 'warning'}
          data-testid="dc-fault"
        >
          {fault.label.length > 0 ? fault.label : t('uiLibrary.deviceCard.fault', 'Fault')}
        </ValueChip>
      ))}
    </div>
  )
}

/**
 * Integration on the left, reachability on the right. Reachable is the normal
 * state and says nothing (operator rule: the admin never prints "Online");
 * only offline, and a status not yet known, take the corner.
 */
export function CardTop({ common }: { readonly common: CardCommon }): ReactElement | null {
  const t = useUiText()
  if (common.integration === null && common.online === true) return null
  return (
    <div className="flex items-center justify-between gap-2" data-testid="dc-top">
      {common.integration === null ? <span /> : <ValueChip>{common.integration}</ValueChip>}
      <div className="flex items-center gap-2">
        {common.online === null ? (
          <span className="text-xs text-foreground-subtle" data-testid="dc-reach-unknown">
            {t('uiLibrary.deviceCard.reachUnknown', 'Status unknown')}
          </span>
        ) : common.online ? null : (
          <ValueChip tone="danger">
            {common.offlineLabel ?? t('uiLibrary.deviceCard.offline', 'Offline')}
          </ValueChip>
        )}
      </div>
    </div>
  )
}

function useGating(common: CardCommon): CardGating {
  const t = useUiText()
  return useMemo(() => {
    if (common.online === false) {
      // The top line already says "Offline for …": the controls are disabled
      // without repeating it underneath.
      return { blocked: true, reason: null }
    }
    if (common.readOnly) {
      return {
        blocked: true,
        reason: t(
          'uiLibrary.deviceCard.reason.readOnly',
          'Read only: you do not have permission to command it',
        ),
      }
    }
    return { blocked: false, reason: null }
  }, [common.online, common.readOnly, t])
}

/**
 * The device card: ONE frame for every device type. It owns the top line, the
 * four corners, the bottom line, the history and remote views and the gating;
 * a scene only fills the zones.
 */
export function DeviceCard({
  kind,
  common,
  actions,
  orientation = 'vertical',
  state,
  activity,
  scene,
  sceneViews,
  initialSceneView,
  className,
  showName = true,
  remoteExtra = null,
  initialView = 'scene',
  frame,
  historyView,
}: DeviceCardProps): ReactElement {
  const hostFrame = useContext(DeviceCardFrameContext)
  const hostHistoryView = useDeviceCardHistoryView()
  const historyOffered = historyView ?? hostHistoryView
  const bare = (frame ?? hostFrame) === 'bare'
  const t = useUiText()
  const gating = useGating(common)
  const fill = useContext(DeviceCardFillContext)
  const [view, setView] = useState<DeviceCardView>(initialView)
  // An overlay keeps the height of the detail it replaces (admin); measured
  // as the scene closes, because the scene is gone once the overlay draws.
  const sceneRef = useRef<HTMLDivElement>(null)
  const [sceneHeight, setSceneHeight] = useState<number | null>(null)
  const openView = (next: DeviceCardView): void => {
    const measured = sceneRef.current?.getBoundingClientRect().height ?? 0
    if (measured > 0) setSceneHeight(measured)
    setView(next)
  }
  const views = sceneViews !== undefined && sceneViews.length > 1 ? sceneViews : null
  const [sceneId, setSceneId] = useState<string | null>(initialSceneView ?? null)
  const panelBase = useId()
  const panelIdOf = (id: string): string => `${panelBase}-${id}`
  const swipeFrom = useRef<{ x: number; y: number } | null>(null)
  const activeIndex =
    views === null
      ? 0
      : Math.max(
          0,
          views.findIndex((v) => v.id === sceneId),
        )
  const activeScene = views === null ? scene : (views[activeIndex]?.scene ?? scene)
  const stepScene = (delta: number): void => {
    if (views === null) return
    const next = views[activeIndex + delta]
    if (next !== undefined) setSceneId(next.id)
  }
  const history = common.history
  const motion = common.motionTrigger ?? null
  const hasHistory =
    historyOffered &&
    history !== null &&
    (history.charts !== null || history.events !== null || common.deviceId !== undefined)
  const remoteKeys = common.remote ?? []
  const remotePanel = common.remotePanel ?? null
  const remotePending = common.remoteLayoutPending === true
  const hasRemote =
    remoteKeys.length > 0 || remotePanel !== null || remotePending || remoteExtra != null
  const hasBottomLine =
    gating.reason !== null ||
    common.notice !== null ||
    common.supply !== null ||
    common.consumables !== null ||
    common.consumablesLoading === true
  const wide = activeScene.wide === true
  const corners = (
    <>
      <StateCorner
        state={state}
        {...(hasHistory ? { onOpenHistory: () => openView('history') } : {})}
      />
      {common.power === null ? null : <PowerCorner power={common.power} />}
      {motion === null ? null : (
        <MotionCorner
          on={motion.on}
          pending={motion.pending}
          blocked={gating.blocked}
          onToggle={(enabled) => actions?.onMotionTrigger?.(enabled)}
        />
      )}
      {common.battery === null ? null : (
        <BatteryCorner
          shifted={motion !== null && !wide}
          level={common.battery.level}
          {...(common.battery.binary === undefined ? {} : { binary: common.battery.binary })}
          {...(common.battery.voltage === undefined ? {} : { voltage: common.battery.voltage })}
          {...(common.battery.label === undefined ? {} : { label: common.battery.label })}
        />
      )}
      {hasRemote ? <RemoteCorner onOpen={() => openView('remote')} /> : null}
    </>
  )
  return (
    <CardGatingProvider value={gating}>
      <article
        data-testid="device-card"
        data-card-kind={kind}
        data-orientation={orientation}
        data-view={view}
        data-frame={bare ? 'bare' : 'card'}
        className={cn(
          'dc-card flex w-full flex-col gap-2.5 text-foreground',
          fill && 'h-full min-h-0',
          !bare && 'rounded-3xl border border-border bg-surface p-3.5',
          !bare && (orientation === 'vertical' ? 'max-w-85' : 'max-w-180'),
          gating.blocked && 'dc-blocked',
          className,
        )}
      >
        <style>{DEVICE_CARD_CSS}</style>
        {bare ? null : <CardTop common={common} />}
        {showName ? (
          <h3 className="text-xl font-semibold leading-tight" data-testid="dc-name">
            {common.name}
          </h3>
        ) : null}
        <CardFaults faults={common.faults ?? []} />
        <OverlayBoxProvider value={{ fill, height: sceneHeight }}>
          {view === 'history' && history !== null && historyOffered ? (
            <HistoryView
              state={state}
              history={history}
              onBack={() => setView('scene')}
              {...(common.deviceId === undefined ? {} : { deviceId: common.deviceId })}
            />
          ) : view === 'remote' && hasRemote ? (
            <RemoteView
              keys={remoteKeys}
              panel={remotePanel}
              layoutPending={remotePending}
              extra={remoteExtra}
              onKey={(id) => actions?.onRemoteKey?.(id)}
              onBack={() => setView('scene')}
            />
          ) : (
            <div
              ref={sceneRef}
              data-testid="dc-scene-box"
              className={wide ? 'flex flex-col gap-2' : undefined}
            >
              {views === null ? null : (
                <div className="mb-2 overflow-x-auto" data-testid="dc-scene-switcher">
                  <ButtonGroup
                    ariaLabel={t('uiLibrary.deviceCard.sceneSwitcher', 'View')}
                    options={views.map((v) => ({ id: v.id, label: v.label }))}
                    value={views[activeIndex]?.id ?? null}
                    onChange={setSceneId}
                    actuates={false}
                    panelId={panelIdOf}
                    testId="dc-scene-switcher-group"
                  />
                </div>
              )}
              {wide ? (
                <div
                  data-testid="dc-frame-row"
                  className="relative flex flex-wrap items-center gap-2"
                >
                  <CornerLayoutProvider value="frame">{corners}</CornerLayoutProvider>
                </div>
              ) : null}
              <div
                data-testid="dc-scene-swipe"
                {...(views === null || views[activeIndex] === undefined
                  ? {}
                  : { id: panelIdOf(views[activeIndex].id) })}
                data-scene-view={views?.[activeIndex]?.id}
                onTouchStart={(e) => {
                  const touch = e.touches[0]
                  swipeFrom.current =
                    touch === undefined || startsInHorizontalScroller(e.target, e.currentTarget)
                      ? null
                      : { x: touch.clientX, y: touch.clientY }
                }}
                onTouchCancel={() => {
                  swipeFrom.current = null
                }}
                onTouchEnd={(e) => {
                  const from = swipeFrom.current
                  const touch = e.changedTouches[0]
                  swipeFrom.current = null
                  if (from === null || touch === undefined) return
                  const dx = touch.clientX - from.x
                  const dy = touch.clientY - from.y
                  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return
                  stepScene(dx < 0 ? 1 : -1)
                }}
              >
                <SceneGrid
                  {...activeScene}
                  activity={activity}
                  bottomCorners={!wide && (common.battery !== null || hasRemote || motion !== null)}
                  corners={wide ? null : corners}
                />
              </div>
            </div>
          )}
        </OverlayBoxProvider>
        {hasBottomLine ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="dc-bottom-line">
            <ReasonLine notice={common.notice} />
            {common.supply === null ? null : (
              <SupplyChip
                supply={common.supply}
                readOnly={common.readOnly}
                onAction={(a) => actions?.onSupply?.(a)}
              />
            )}
            {common.consumables === null && common.consumablesLoading !== true ? null : (
              <ConsumablesButton
                items={common.consumables ?? []}
                loading={common.consumablesLoading === true}
                onReset={(key) => actions?.onConsumableReset?.(key)}
              />
            )}
          </div>
        ) : null}
      </article>
    </CardGatingProvider>
  )
}
