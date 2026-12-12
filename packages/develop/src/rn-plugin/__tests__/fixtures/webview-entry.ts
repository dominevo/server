import xtermCss from 'text-asset:@xterm/xterm/css/xterm.css'

export const hostApi = 5

/** The WebView host module, loaded on first use and only on native (it has no web build). */
export function loadWebView(): Promise<unknown> {
  return import('react-native-webview')
}

export const STYLE: string = xtermCss

export default function Root(): null {
  return null
}
