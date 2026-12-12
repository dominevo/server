/**
 * TerminalSurface — where the terminal document (xterm, `terminal-document`) is drawn. On the phone it is a
 * `react-native-webview` (the host's module, loaded on first use: it has no web build); on the web a frame
 * with `sandbox="allow-scripts"` and no same-origin right, so the page can neither read the session cookie
 * nor reach the app. Either way the app owns the socket and the page only exchanges `terminal-bridge`
 * messages, which are checked as untrusted input on arrival.
 */
import React, { useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import type { WebView, WebViewHandle, WebViewMessageEvent } from 'react-native-webview'
import { errorText } from './net-model.js'
import { parseDocMessage, type DocMessage } from './terminal-bridge.js'
import { FRAME_SANDBOX, WEBVIEW_ORIGIN_WHITELIST, isFromPage } from './terminal-surface-security.js'

const IS_WEB = Platform.OS === 'web'

/** Where the owner sends a message to the page; set while the page is mounted. */
export interface PagePort {
  current: ((message: string) => void) | null
}

export interface TerminalSurfaceProps {
  readonly document: string
  readonly port: PagePort
  readonly onMessage: (message: DocMessage) => void
  /** The page cannot be shown here (the WebView module is missing); the text is the diagnostic. */
  readonly onUnavailable: (detail: string) => void
}

type WebViewComponent = typeof WebView

export function TerminalSurface(props: TerminalSurfaceProps): React.JSX.Element {
  return IS_WEB ? <FrameSurface {...props} /> : <WebViewSurface {...props} />
}

function FrameSurface({
  document: html,
  port,
  onMessage,
}: TerminalSurfaceProps): React.JSX.Element {
  const frame = useRef<HTMLIFrameElement | null>(null)
  const latest = useRef(onMessage)
  latest.current = onMessage

  useEffect(() => {
    const listen = (event: MessageEvent): void => {
      // Only the page this surface drew: another frame or window is not the terminal.
      if (!isFromPage(event.source, frame.current?.contentWindow)) return
      const message = parseDocMessage(event.data)
      if (message !== null) latest.current(message)
    }
    window.addEventListener('message', listen)
    // The sandboxed frame has an opaque origin, so '*' is the only target a message can name; the
    // payload is the theme and terminal bytes, nothing that needs an audience check.
    port.current = (text) => frame.current?.contentWindow?.postMessage(text, '*')
    return () => {
      window.removeEventListener('message', listen)
      port.current = null
    }
  }, [port])

  return (
    <View style={styles.fill}>
      {React.createElement('iframe', {
        ref: frame,
        srcDoc: html,
        sandbox: FRAME_SANDBOX,
        width: '100%',
        height: '100%',
        frameBorder: '0',
        'data-testid': 'net-terminal-frame',
      })}
    </View>
  )
}

function WebViewSurface({
  document: html,
  port,
  onMessage,
  onUnavailable,
}: TerminalSurfaceProps): React.JSX.Element {
  const [View_, setView] = useState<WebViewComponent | null>(null)
  const handle = useRef<WebViewHandle | null>(null)

  useEffect(() => {
    let live = true
    import('react-native-webview').then(
      (module) => {
        if (live) setView(() => module.WebView)
      },
      (err: unknown) => {
        if (live) onUnavailable(errorText(err))
      },
    )
    return () => {
      live = false
    }
  }, [onUnavailable])

  useEffect(() => {
    port.current = (text) => handle.current?.postMessage(text)
    return () => {
      port.current = null
    }
  }, [port])

  if (View_ === null) return <View style={styles.fill} />
  return (
    <View style={styles.fill}>
      <View_
        ref={handle}
        testID="net-terminal-webview"
        source={{ html }}
        style={styles.fill}
        originWhitelist={[...WEBVIEW_ORIGIN_WHITELIST]}
        javaScriptEnabled
        keyboardDisplayRequiresUserAction={false}
        hideKeyboardAccessoryView
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        onMessage={(event: WebViewMessageEvent) => {
          const message = parseDocMessage(event.nativeEvent.data)
          if (message !== null) onMessage(message)
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
