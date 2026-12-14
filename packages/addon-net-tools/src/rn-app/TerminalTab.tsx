/**
 * TerminalTab — a shell on the host: the terminal page (`TerminalSurface`), the hub socket
 * (`terminal-client`) and the key row a phone keyboard lacks. The socket opens once the page has said how
 * big it is and closes when the tab goes away; a shell that ended, or that the hub refused, is named and
 * offers Reconnect. The page stays mounted while the host bar shows another tab, so the shell survives.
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
  Icon,
  logger,
  useAuthHeaders,
  useCapClient,
  useHubUrl,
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
  type TerminalState,
} from './terminal-client.js'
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
  loadHostFontStorage,
  readFontSize,
  stepFontSize,
  TERMINAL_FONT,
  writeFontSize,
} from './terminal-font.js'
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

type View_ =
  | { readonly kind: 'starting' }
  | { readonly kind: 'no-webview'; readonly detail: string }
  | TerminalState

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

export interface TerminalTabProps {
  readonly host: NetHostRow
  /** Opens the fingerprint screen (confirm, or the "changed" hard stop). */
  readonly onCheckFingerprint: () => void
  /** Opens the host's sign-in to fix it. */
  readonly onFixSignIn: () => void
  /** Changes when the fingerprint was confirmed or the sign-in saved: a refused shell then opens again by itself. */
  readonly retryToken: string
}

export function TerminalTab({
  host,
  onCheckFingerprint,
  onFixSignIn,
  retryToken,
}: TerminalTabProps): React.JSX.Element {
  const t = useNetT()
  const windowSize = useWindowDimensions()
  const { colors } = useKitTheme()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const capClient = useCapClient()
  const [view, setView] = useState<View_>({ kind: 'starting' })
  const [ctrl, setCtrl] = useState(false)
  const [fontSize, setFontSize] = useState<number | null>(null)
  const fontRef = useRef<number>(TERMINAL_FONT.default)
  const keyboardHeight = useKeyboardHeight()
  const safeArea = useSafeAreaInsets()
  const column = useRef<ViewHandle | null>(null)
  const [bottomGap, setBottomGap] = useState<number | null>(null)
  const hiddenWindow = useRef({ w: windowSize.width, h: windowSize.height })
  const ctrlRef = useRef(false)
  const client = useRef<TerminalClient | null>(null)
  const size = useRef({ cols: DEFAULT_COLS, rows: DEFAULT_ROWS })
  const port: PagePort = useRef<PagePort['current']>(null)

  const endpointOf = useCallback(
    (cols: number, rows: number) =>
      terminalEndpoint({
        hubUrl,
        headers: authHeaders,
        hostId: host.id,
        cols,
        rows,
        web: IS_WEB,
        pageOrigin: IS_WEB ? window.location.origin : null,
      }),
    [hubUrl, authHeaders, host.id],
  )
  // Set when this page is off the hub's origin and no ticket could be minted for the socket.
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
  const connector = useMemo(
    () =>
      createTerminalConnector({
        mint: () => mintTerminalTicket(capClient),
        open: (endpoint) => {
          client.current?.close()
          setView({ kind: 'starting' })
          client.current = createTerminalClient(openSocket(endpoint.url, endpoint.headers), {
            onOutput: (bytes) => post({ t: 'out', b64: toBase64(bytes) }),
            onState: setView,
          })
        },
        onCrossOrigin: setCrossOrigin,
      }),
    [capClient, post],
  )
  // A connect still minting when the tab goes away must not open a socket.
  useEffect(() => () => connector.dispose(), [connector])
  const connect = useCallback(
    (): Promise<void> => connector.connect(endpointOf(size.current.cols, size.current.rows)),
    [endpointOf, connector],
  )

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
      case 'ready':
        size.current = { cols: message.cols, rows: message.rows }
        void connect()
        return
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

  const onUnavailable = useCallback(
    (detail: string): void => setView({ kind: 'no-webview', detail }),
    [],
  )
  const reconnect = (): void => {
    post({ t: 'clear' })
    void connect()
  }
  const refusedReason = view.kind === 'refused' ? view.reason : null
  const lastToken = useRef(retryToken)
  useEffect(() => {
    const previous = lastToken.current
    lastToken.current = retryToken
    if (shouldAutoReconnect(refusedReason, previous, retryToken)) reconnect()
    // Only a change of what the refusal was about reconnects; `reconnect` is re-made every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryToken])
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
      client.current?.close()
      client.current = null
    },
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
  if (view.kind === 'no-webview')
    return (
      <View style={styles.pad}>
        <ReadWarning title={t('net.terminal.noWebView')} message={view.detail} tone="danger" />
      </View>
    )

  const open = view.kind === 'open'
  const ended = view.kind === 'exited' || view.kind === 'refused' || view.kind === 'closed'
  const status = statusOf(view, t)
  const refusalButton = view.kind === 'refused' ? terminalRefusalButton(view.reason) : null
  const shownFont = fontSize ?? TERMINAL_FONT.default
  if (keyboardHeight === 0) hiddenWindow.current = { w: windowSize.width, h: windowSize.height }
  const bottomInset = keyBarBottomInset({
    keyboardHeight,
    safeAreaBottom: safeArea.bottom,
    bottomGap,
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
              color: view.kind === 'refused' ? colors.danger : colors.foregroundMuted,
            },
          ]}
          numberOfLines={2}
        >
          {status}
        </Text>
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
        {refusalButton !== null ? (
          <ActionButton
            label={t(refusalButton.labelKey)}
            icon={refusalButton.icon}
            onPress={refusalButton.fixes === 'sign-in' ? onFixSignIn : onCheckFingerprint}
          />
        ) : ended ? (
          <ActionButton label={t('net.terminal.reconnect')} icon="refresh" onPress={reconnect} />
        ) : null}
      </View>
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

function statusOf(view: View_, t: ReturnType<typeof useNetT>): string {
  switch (view.kind) {
    case 'starting':
    case 'connecting':
      return t('net.terminal.connecting')
    case 'open':
      return t('net.terminal.connected')
    case 'exited':
      return view.code === null
        ? t('net.terminal.exited')
        : t('net.terminal.exitedCode', { code: view.code })
    case 'refused':
      return view.detail === null
        ? t(terminalRefusalKey(view.reason))
        : `${t(terminalRefusalKey(view.reason))} (${view.detail})`
    case 'closed':
      return view.opened ? t('net.terminal.closed') : t('net.terminal.couldNotConnect')
    case 'no-webview':
      return t('net.terminal.noWebView')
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
  statusText: { flexShrink: 1, fontSize: TYPOGRAPHY.size.sm },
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
