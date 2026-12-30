/**
 * The page a live view loads (planning#971). The exchange that hands it to a phone is
 * `live-exchange-plane.ts`; there is no grant any more (planning#1285).
 */

/** The viewer's embed page (`VIEWER_EMBED_PATH`). The query below is the viewer's contract, pinned by a spec. */
export const LIVE_VIEW_EMBED_PATH = '/viewer/dominevo/embed/index.html'

/** The page a live view loads: one camera, grid mode, automatic layout and quality, no names. */
export function buildLiveEmbedUrl(
  baseUrl: string,
  deviceId: number,
  liveProtocol: 'hub' | 'webrtc' = 'webrtc',
): string {
  const base = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl
  const live = liveProtocol === 'hub' ? '&live=hub' : ''
  return `${base}${LIVE_VIEW_EMBED_PATH}?mode=grid&v=1&devices=${deviceId}&layout=auto&q=auto&names=0&chrome=watch${live}`
}
