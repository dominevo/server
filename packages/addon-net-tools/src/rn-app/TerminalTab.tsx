/**
 * TerminalTab — a shell on the host: the terminal page (`TerminalSurface`), the hub socket
 * (`terminal-client`) and the key row a phone keyboard lacks. The socket opens once the page has said how
 * big it is and closes when the tab goes away; a shell that ended, or that the hub refused, is named and
 * offers Reconnect. The page stays mounted while the host bar shows another tab, so the shell survives.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { Icon, useAuthHeaders, useHubUrl, useKitTheme } from '@dominevo/viewer-kit'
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
  terminalEndpoint,
  terminalNeedsKeyCheck,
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
import { TERMINAL_DOCUMENT } from './xterm-assets.js'
import { useNetT } from './use-net-t.js'

const IS_WEB = Platform.OS === 'web'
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
  /** Opens the host-key check screen, the same one the Tools tab leads to. */
  readonly onCheckKey: () => void
}

export function TerminalTab({ host, onCheckKey }: TerminalTabProps): React.JSX.Element {
  const t = useNetT()
  const windowSize = useWindowDimensions()
  const { colors } = useKitTheme()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const [view, setView] = useState<View_>({ kind: 'starting' })
  const [ctrl, setCtrl] = useState(false)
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
  const crossOrigin = endpointOf(DEFAULT_COLS, DEFAULT_ROWS).kind === 'cross-origin'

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

  const connect = useCallback((): void => {
    const endpoint = endpointOf(size.current.cols, size.current.rows)
    if (endpoint.kind !== 'ready') return
    client.current?.close()
    setView({ kind: 'starting' })
    client.current = createTerminalClient(openSocket(endpoint.url, endpoint.headers), {
      onOutput: (bytes) => post({ t: 'out', b64: toBase64(bytes) }),
      onState: setView,
    })
  }, [endpointOf, post])

  const onPage = (message: DocMessage): void => {
    switch (message.t) {
      case 'hello':
        post({ t: 'init', theme, fontSize: TYPOGRAPHY.size.md })
        return
      case 'ready':
        size.current = { cols: message.cols, rows: message.rows }
        connect()
        return
      case 'resize':
        size.current = { cols: message.cols, rows: message.rows }
        client.current?.resize(message.cols, message.rows)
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

  const onUnavailable = useCallback(
    (detail: string): void => setView({ kind: 'no-webview', detail }),
    [],
  )
  const reconnect = (): void => {
    post({ t: 'clear' })
    connect()
  }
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

  return (
    <View style={styles.fill} testID="net-terminal">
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
        {view.kind !== 'starting' && view.kind !== 'no-webview' && terminalNeedsKeyCheck(view) ? (
          <ActionButton label={t('net.key.check')} icon="info" onPress={onCheckKey} />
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
            { borderTopColor: colors.border, backgroundColor: colors.background },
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
