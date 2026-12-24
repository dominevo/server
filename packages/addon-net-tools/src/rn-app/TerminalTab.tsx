/**
 * TerminalTab — one shell on the host: the terminal page (`TerminalSurface`), the hub socket
 * (`terminal-client`) and the key row a phone keyboard lacks. The socket opens once the page has said how
 * big it is; its life (drop, re-attach, exit, taken over) is the `terminal-session` machine. Leaving the view
 * detaches the shell; only a close the person asked for ends it. The page stays mounted while another
 * section shows, so the shell survives.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewHandle,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  ActionSheet,
  Icon,
  KIT_WIDE_BREAKPOINT,
  logger,
  useAuthHeaders,
  useCapClient,
  useHubUrl,
  useKitBottomInset,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { errorText } from './net-model.js'
import { ActionButton, ReadWarning } from './NetUi.js'
import { TerminalSurface, type PagePort } from './TerminalSurface.js'
import type { NetHostRow } from './net-schemas.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './net-tokens.js'
import {
  encodeHostMessage,
  toBase64,
  type DocMessage,
  type HostMessage,
  type TerminalTheme,
} from './terminal-bridge.js'
import {
  createTerminalClient,
  createTerminalConnector,
  mintTerminalTicket,
  terminalEndpoint,
  terminalRefusalButton,
  terminalRefusalKey,
  type TerminalClient,
  type TerminalSocket,
} from './terminal-client.js'
import type { ShellRef } from './net-session.js'
import {
  releaseAction,
  restoreShell,
  shellEventOf,
  stepShell,
  type ShellEffect,
  type ShellEvent,
  type ShellState,
  type ShellStep,
} from './terminal-session.js'
import { deviceKind, type SessionLimits } from './terminal-wire.js'
import { netLayout } from './net-layout.js'
import {
  applySticky,
  keyRowShown,
  keySequence,
  TERMINAL_KEY_ROW,
  utf8Bytes,
  type TerminalKeyId,
} from './terminal-keys.js'
import {
  clampFontSize,
  fontControl,
  loadHostFontStorage,
  readFontSize,
  stepFontSize,
  TERMINAL_FONT,
  writeFontSize,
} from './terminal-font.js'
import { resolveBarInset } from './bottom-inset.js'
import { HAS_ACTION_SHEET } from './FileActions.js'
import { keyBarBottomInset, windowShrink } from './terminal-keybar.js'
import { shouldAutoReconnect } from './net-setup.js'
import { useKeyboardHeight } from './use-keyboard-height.js'
import { TERMINAL_DOCUMENT } from './xterm-assets.js'
import { useNetT } from './use-net-t.js'

const IS_WEB = Platform.OS === 'web'

function logFontStorage(action: 'read' | 'write', error: unknown): void {
  logger.warn(
    'net-tools.terminal',
    `terminal font size could not be ${action === 'read' ? 'loaded' : 'saved'}`,
    {
      error: errorText(error),
    },
  )
}
const DEFAULT_COLS = 80
const DEFAULT_ROWS = 24
const KEY_ICONS: Readonly<Partial<Record<TerminalKeyId, string>>> = {
  up: 'arrow-up',
  down: 'arrow-down',
  left: 'arrow-left',
  right: 'arrow-right',
}

/** A browser or React Native `WebSocket`, as the client sees it; native sends the bearer as a header. */
function openSocket(url: string, headers: Record<string, string> | undefined): TerminalSocket {
  const ws =
    headers === undefined ? new WebSocket(url) : new NativeWebSocket(url, undefined, { headers })
  const socket: TerminalSocket = {
    get binaryType() {
      return ws.binaryType
    },
    set binaryType(value: string) {
      if (value === 'arraybuffer' || value === 'blob') ws.binaryType = value
    },
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send: (data) => ws.send(typeof data === 'string' ? data : new Uint8Array(data)),
    close: (code) => ws.close(code),
  }
  ws.onopen = () => socket.onopen?.()
  ws.onmessage = (event) => socket.onmessage?.({ data: event.data })
  ws.onclose = (event) => socket.onclose?.({ code: event.code })
  ws.onerror = () => socket.onerror?.()
  return socket
}

/** React Native's `WebSocket` takes `(url, protocols, { headers })`; the DOM type has no third argument. */
const NativeWebSocket: new (
  url: string,
  protocols: undefined,
  options: { readonly headers: Record<string, string> },
) => WebSocket = WebSocket

/** What a shell tells the app about itself, to keep on the device (`net-session`). */
export type ShellReport =
  | { readonly kind: 'bind'; readonly sessionId: string; readonly graceMs: number }
  | { readonly kind: 'seen'; readonly at: number }
  | { readonly kind: 'end'; readonly end: 'exited' | 'gone' }
  | { readonly kind: 'cleared' }

export interface TerminalTabProps {
  readonly host: NetHostRow
  /** Opens the fingerprint screen (confirm, or the "changed" hard stop). */
  readonly onCheckFingerprint: () => void
  /** Opens the host's sign-in to fix it. */
  readonly onFixSignIn: () => void
  /** Changes when the fingerprint was confirmed or the sign-in saved: a refused shell then opens again by itself. */
  readonly retryToken: string
  /** The shell this view is, as the device kept it: a saved session is re-attached, never silently replaced. */
  readonly shell: ShellRef
  readonly onReport: (report: ShellReport) => void
  /** The limits the hub's `session` frame announced (`null` before any). */
  readonly onLimits: (limits: SessionLimits | null) => void
  /** Shells the person closed on purpose: ending one tells the hub, leaving the app only detaches. */
  readonly endRequests: React.MutableRefObject<Set<string>>
  /** The single-host page has no shell strip to return to: leaving it ends the shell instead of detaching. */
  readonly endsOnUnmount?: boolean
}

const SEEN_EVERY_MS = 20_000
const NO_EFFECT: ShellEffect = { kind: 'none' }

export function TerminalTab({
  host,
  onCheckFingerprint,
  onFixSignIn,
  retryToken,
  shell: shellRef_,
  onReport,
  onLimits,
  endRequests,
  endsOnUnmount,
}: TerminalTabProps): React.JSX.Element {
  const t = useNetT()
  const windowSize = useWindowDimensions()
  // The name the hub shows for this shell on the person's other devices (the host offers none).
  const deviceName = t(
    `net.device.${deviceKind(Platform.OS, netLayout(Math.min(windowSize.width, windowSize.height), KIT_WIDE_BREAKPOINT))}`,
  )
  const { colors } = useKitTheme()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const capClient = useCapClient()
  const first = useRef<ShellStep | null>(null)
  if (first.current === null) first.current = restoreShell(shellRef_, Date.now())
  const [shell, setShell] = useState<ShellState>(first.current.state)
  const shellNow = useRef<ShellState>(first.current.state)
  /** What to do once the page says it is ready: dial a new shell, re-attach, or nothing (ended). */
  const pending = useRef<ShellEffect>(first.current.effect)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [noWebView, setNoWebView] = useState<string | null>(null)
  const [ctrl, setCtrl] = useState(false)
  const [fontSize, setFontSize] = useState<number | null>(null)
  const [fontMenu, setFontMenu] = useState(false)
  const fontRef = useRef<number>(TERMINAL_FONT.default)
  const keyboardHeight = useKeyboardHeight()
  const safeArea = useSafeAreaInsets()
  const column = useRef<ViewHandle | null>(null)
  const [bottomGap, setBottomGap] = useState<number | null>(null)
  const barInset = resolveBarInset(useKitBottomInset)
  const hiddenWindow = useRef({ w: windowSize.width, h: windowSize.height })
  const ctrlRef = useRef(false)
  const client = useRef<TerminalClient | null>(null)
  const size = useRef({ cols: DEFAULT_COLS, rows: DEFAULT_ROWS })
  const port: PagePort = useRef<PagePort['current']>(null)

  const endpointOf = useCallback(
    (cols: number, rows: number, sessionId: string | null) =>
      terminalEndpoint({
        hubUrl,
        headers: authHeaders,
        hostId: host.id,
        sessionId,
        cols,
        rows,
        deviceName,
        web: IS_WEB,
        pageOrigin: IS_WEB ? window.location.origin : null,
      }),
    [hubUrl, authHeaders, host.id, deviceName],
  )
  // Set when this page is off the hub's origin and the hub gave no ticket for the socket.
  const [crossOrigin, setCrossOrigin] = useState(false)

  const theme = useMemo(
    (): TerminalTheme => ({
      background: colors.background,
      foreground: colors.foreground,
      cursor: colors.primary,
      selection: colors.surfaceHover,
    }),
    [colors],
  )

  const post = useCallback(
    (message: HostMessage): void => {
      port.current?.(encodeHostMessage(message))
    },
    [port],
  )

  useEffect(() => {
    let live = true
    loadHostFontStorage()
      .then((storage) => {
        if (storage === null) logFontStorage('read', 'storage unavailable in this build')
        return readFontSize(storage, logFontStorage)
      })
      .then((stored) => {
        if (!live) return
        fontRef.current = stored
        setFontSize(stored)
        post({ t: 'font', size: stored })
      })
      .catch((error: unknown) => logFontStorage('read', error))
    return () => {
      live = false
    }
  }, [post])

  // The machine owns what the shell is; `dispatch` is its only door, and an effect is the one thing it asks for.
  const dispatchRef = useRef<(event: ShellEvent) => void>(() => undefined)
  const connector = useMemo(
    () =>
      createTerminalConnector({
        mint: () => mintTerminalTicket(capClient),
        open: (endpoint) => {
          client.current?.close()
          client.current = createTerminalClient(openSocket(endpoint.url, endpoint.headers), {
            onOutput: (bytes) => post({ t: 'out', b64: toBase64(bytes) }),
            // The machine reads the raw socket events; the client's own summary is not used here.
            onState: () => undefined,
            onEvent: (event) => dispatchRef.current(shellEventOf(event)),
          })
        },
        onCrossOrigin: setCrossOrigin,
        onEvent: (event) => dispatchRef.current(shellEventOf(event)),
      }),
    [capClient, post],
  )
  // A connect still minting when the tab goes away must not open a socket.
  useEffect(() => () => connector.dispose(), [connector])

  const dial = useCallback(
    (sessionId: string | null): void => {
      // A replayed tail follows an attach: start from a clean page so nothing prints twice.
      post({ t: 'clear' })
      const step = stepShell(shellNow.current, { type: 'dial', attach: sessionId !== null })
      shellNow.current = step.state
      setShell(step.state)
      void connector.connect(endpointOf(size.current.cols, size.current.rows, sessionId))
    },
    [connector, endpointOf, post],
  )
  const run = useCallback(
    (effect: ShellEffect): void => {
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = null
      if (effect.kind === 'dial-new') dial(null)
      else if (effect.kind === 'dial-attach') {
        const sessionId = effect.sessionId
        timer.current = setTimeout(() => dial(sessionId), effect.delayMs)
      }
    },
    [dial],
  )
  const dispatch = useCallback(
    (event: ShellEvent): void => {
      const step = stepShell(shellNow.current, event)
      shellNow.current = step.state
      setShell(step.state)
      run(step.effect)
    },
    [run],
  )
  dispatchRef.current = dispatch

  const onPage = (message: DocMessage): void => {
    switch (message.t) {
      case 'hello':
        post({
          t: 'init',
          theme,
          fontSize: fontRef.current,
          fontMin: TERMINAL_FONT.min,
          fontMax: TERMINAL_FONT.max,
        })
        return
      case 'ready': {
        size.current = { cols: message.cols, rows: message.rows }
        const effect = pending.current
        pending.current = NO_EFFECT
        run(effect)
        return
      }
      case 'resize':
        size.current = { cols: message.cols, rows: message.rows }
        client.current?.resize(message.cols, message.rows)
        return
      case 'font':
        // A pinch already resized the page; keep what it settled on.
        keepFontSize(message.size)
        return
      case 'data': {
        const typed = applySticky(ctrlRef.current, message.d)
        if (typed.armed !== ctrlRef.current) {
          ctrlRef.current = typed.armed
          setCtrl(typed.armed)
        }
        client.current?.send(utf8Bytes(typed.data))
        return
      }
    }
  }

  const keepFontSize = (size: number): void => {
    const next = clampFontSize(size)
    fontRef.current = next
    setFontSize(next)
    // save-discard: a live view preference on this device (like the key row), kept at once, not a settings form
    void loadHostFontStorage()
      .then((storage) => writeFontSize(storage, next, logFontStorage))
      .catch((error: unknown) => logFontStorage('write', error))
  }
  const changeFont = (direction: -1 | 1): void => {
    const next = stepFontSize(fontRef.current, direction)
    if (next === fontRef.current) return
    keepFontSize(next)
    post({ t: 'font', size: next })
  }

  const resetFont = (): void => {
    if (fontRef.current === TERMINAL_FONT.default) return
    keepFontSize(TERMINAL_FONT.default)
    post({ t: 'font', size: TERMINAL_FONT.default })
  }

  const onUnavailable = useCallback((detail: string): void => setNoWebView(detail), [])
  const reconnect = (): void => dispatch({ type: 'reconnect' })
  const newShell = (): void => {
    onReport({ kind: 'cleared' })
    dispatch({ type: 'new-shell' })
  }
  const refusedReason = shell.phase === 'refused' ? shell.reason : null
  const lastToken = useRef(retryToken)
  useEffect(() => {
    const previous = lastToken.current
    lastToken.current = retryToken
    if (shouldAutoReconnect(refusedReason, previous, retryToken)) reconnect()
    // Only a change of what the refusal was about reconnects; `reconnect` is re-made every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryToken])

  // Keep what the hub said on the device, so a return can re-attach (and a limit shows from the hub's answer).
  useEffect(() => {
    if (shell.sessionId !== null && shell.phase === 'open')
      onReport({ kind: 'bind', sessionId: shell.sessionId, graceMs: shell.graceMs })
    else if (shell.phase === 'ended') onReport({ kind: 'end', end: 'exited' })
    else if (shell.phase === 'gone') onReport({ kind: 'end', end: 'gone' })
    // `onReport` is a fresh closure each render; the report is a function of the shell alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell.sessionId, shell.graceMs, shell.phase])
  useEffect(() => {
    if (shell.limits !== null) onLimits(shell.limits)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell.limits])
  useEffect(() => {
    if (shell.phase !== 'open' || shell.sessionId === null) return
    const id = setInterval(() => onReport({ kind: 'seen', at: Date.now() }), SEEN_EVERY_MS)
    return () => {
      clearInterval(id)
      onReport({ kind: 'seen', at: Date.now() })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shell.phase, shell.sessionId])

  const press = (id: TerminalKeyId): void => {
    client.current?.send(utf8Bytes(keySequence(id)))
    post({ t: 'focus' })
  }
  const toggleCtrl = (): void => {
    ctrlRef.current = !ctrlRef.current
    setCtrl(ctrlRef.current)
    post({ t: 'focus' })
  }

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
      if (releaseAction(endRequests.current, shellRef_.id, endsOnUnmount === true) === 'end')
        client.current?.end()
      else client.current?.close()
      client.current = null
    },
    // The ref objects and the shell's local id never change for this view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  /** How far the column's bottom sits above the window's: the shell chrome below it (a tab bar). */
  const measureGap = (): void => {
    column.current?.measureInWindow((_x, y, _w, height) => {
      setBottomGap(Math.max(0, Math.round(windowSize.height - (y + height))))
    })
  }

  if (crossOrigin)
    return (
      <View style={styles.pad}>
        <ReadWarning title={t('net.terminal.crossOrigin')} message="" />
      </View>
    )
  if (noWebView !== null)
    return (
      <View style={styles.pad}>
        <ReadWarning title={t('net.terminal.noWebView')} message={noWebView} tone="danger" />
      </View>
    )

  const open = shell.phase === 'open'
  const status = statusOf(shell, t)
  const refusalButton = shell.phase === 'refused' ? terminalRefusalButton(shell.reason ?? '') : null
  const shownFont = fontSize ?? TERMINAL_FONT.default
  if (keyboardHeight === 0) hiddenWindow.current = { w: windowSize.width, h: windowSize.height }
  const bottomInset = keyBarBottomInset({
    keyboardHeight,
    safeAreaBottom: safeArea.bottom,
    bottomGap,
    barInset,
    windowShrink: windowShrink({
      hidden: hiddenWindow.current,
      current: { w: windowSize.width, h: windowSize.height },
    }),
  })

  return (
    <View
      ref={column}
      style={[styles.fill, { paddingBottom: bottomInset }]}
      testID="net-terminal"
      onLayout={measureGap}
    >
      <View style={[styles.status, { borderBottomColor: colors.border }]}>
        <Text
          style={[
            styles.statusText,
            {
              color: shell.phase === 'refused' ? colors.danger : colors.foregroundMuted,
            },
          ]}
          numberOfLines={2}
        >
          {status}
        </Text>
        <View style={styles.actions}>
          {fontControl(HAS_ACTION_SHEET) === 'menu' ? (
            <Pressable
              onPress={() => setFontMenu(true)}
              accessibilityRole="button"
              accessibilityLabel={t('net.terminal.font.menu')}
              style={[
                styles.fontButton,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
              testID="net-terminal-menu"
            >
              <Icon name="type" size={16} color={colors.foreground} />
            </Pressable>
          ) : (
            <View style={styles.fontControls}>
              <FontButton
                label={t('net.terminal.font.smaller')}
                glyph="A-"
                disabled={shownFont <= TERMINAL_FONT.min}
                onPress={() => changeFont(-1)}
              />
              <FontButton
                label={t('net.terminal.font.larger')}
                glyph="A+"
                disabled={shownFont >= TERMINAL_FONT.max}
                onPress={() => changeFont(1)}
              />
            </View>
          )}
          {refusalButton !== null ? (
            <ActionButton
              label={t(refusalButton.labelKey)}
              icon={refusalButton.icon}
              onPress={refusalButton.fixes === 'sign-in' ? onFixSignIn : onCheckFingerprint}
            />
          ) : shell.phase === 'ended' || shell.phase === 'gone' ? (
            <ActionButton label={t('net.terminal.newShell')} icon="plus" onPress={newShell} />
          ) : shell.phase === 'taken-over' ? (
            <ActionButton
              label={t('net.terminal.takeBack')}
              icon="refresh-cw"
              onPress={() => dispatch({ type: 'take-back' })}
            />
          ) : shell.phase === 'refused' || shell.phase === 'closed' ? (
            <ActionButton
              label={t('net.terminal.reconnect')}
              icon="refresh-cw"
              onPress={reconnect}
            />
          ) : null}
        </View>
      </View>
      {typeof ActionSheet === 'function' ? (
        <ActionSheet
          visible={fontMenu}
          title={t('net.terminal.font.title', { size: shownFont })}
          onClose={() => setFontMenu(false)}
          actions={[
            ...(shownFont < TERMINAL_FONT.max
              ? [
                  {
                    id: 'larger',
                    label: t('net.terminal.font.larger'),
                    onPress: () => changeFont(1),
                  },
                ]
              : []),
            ...(shownFont > TERMINAL_FONT.min
              ? [
                  {
                    id: 'smaller',
                    label: t('net.terminal.font.smaller'),
                    onPress: () => changeFont(-1),
                  },
                ]
              : []),
            {
              id: 'default',
              label: t('net.terminal.font.reset'),
              description: t('net.terminal.font.resetHint'),
              onPress: resetFont,
            },
          ]}
        />
      ) : null}
      <TerminalSurface
        document={TERMINAL_DOCUMENT}
        port={port}
        onMessage={onPage}
        onUnavailable={onUnavailable}
      />
      {keyRowShown(windowSize) ? (
        <View
          style={[
            styles.keys,
            {
              borderTopColor: colors.border,
              backgroundColor: colors.background,
            },
          ]}
          accessibilityLabel={t('net.terminal.keys')}
        >
          {TERMINAL_KEY_ROW.map((id) => (
            <KeyButton
              key={id}
              label={t(`net.terminal.key.${id}`)}
              {...(KEY_ICONS[id] === undefined ? {} : { icon: KEY_ICONS[id] })}
              disabled={!open}
              onPress={() => press(id)}
            />
          ))}
          <KeyButton
            label={t('net.terminal.key.ctrl')}
            selected={ctrl}
            disabled={!open}
            onPress={toggleCtrl}
          />
        </View>
      ) : null}
    </View>
  )
}

function statusOf(shell: ShellState, t: ReturnType<typeof useNetT>): string {
  switch (shell.phase) {
    case 'connecting':
      return shell.attaching ? t('net.terminal.reattaching') : t('net.terminal.connecting')
    case 'open':
      return t('net.terminal.connected')
    case 'ended':
      return shell.exit === null || shell.exit.code === null
        ? t('net.terminal.shellExited')
        : t('net.terminal.shellExitedCode', { code: shell.exit.code })
    case 'gone':
      return shell.reason === 'session-not-yours'
        ? t('net.terminal.sessionNotYours')
        : t('net.terminal.sessionEnded')
    case 'taken-over':
      return t('net.terminal.takenOver')
    case 'refused': {
      const reason = shell.reason ?? 'protocol'
      return shell.detail === null
        ? t(terminalRefusalKey(reason))
        : `${t(terminalRefusalKey(reason))} (${shell.detail})`
    }
    case 'closed':
      return shell.opened ? t('net.terminal.closed') : t('net.terminal.couldNotConnect')
  }
}

function FontButton({
  label,
  glyph,
  disabled,
  onPress,
}: {
  readonly label: string
  readonly glyph: string
  readonly disabled: boolean
  readonly onPress: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={[
        styles.fontButton,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <Text style={[styles.keyText, { color: colors.foreground }]}>{glyph}</Text>
    </Pressable>
  )
}

function KeyButton({
  label,
  icon,
  selected = false,
  disabled,
  onPress,
}: {
  readonly label: string
  readonly icon?: string
  readonly selected?: boolean
  readonly disabled: boolean
  readonly onPress: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const ink = selected ? colors.primaryForeground : colors.foreground
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      style={[
        styles.key,
        {
          backgroundColor: selected ? colors.primary : colors.surface,
          borderColor: selected ? colors.primary : colors.border,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      {icon === undefined ? (
        <Text style={[styles.keyText, { color: ink }]}>{label}</Text>
      ) : (
        <Icon name={icon} size={16} color={ink} />
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pad: { padding: SPACING.xl },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  fontControls: { flexDirection: 'row', gap: SPACING.md },
  fontButton: {
    minWidth: 40,
    minHeight: 32,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusText: { flex: 1, fontSize: TYPOGRAPHY.size.sm },
  keys: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
    padding: SPACING.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  key: {
    flexGrow: 1,
    minWidth: 48,
    minHeight: 40,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyText: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
})
