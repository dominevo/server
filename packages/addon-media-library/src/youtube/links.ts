/** What a pasted YouTube address names. Nothing is fetched here. */

export type YoutubeLink =
  | { readonly kind: 'video'; readonly videoId: string }
  | { readonly kind: 'channel'; readonly channelId: string }
  | { readonly kind: 'handle'; readonly handle: string }

const HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
])
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/
const HANDLE = /^@[A-Za-z0-9_.-]{3,30}$/

export function isVideoId(value: string): boolean {
  return VIDEO_ID.test(value)
}

export function isChannelId(value: string): boolean {
  return CHANNEL_ID.test(value)
}

/** The public address of a video, the only form handed to anybody else. */
export function watchUrlOf(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`
}

const video = (id: string | null | undefined): YoutubeLink | null =>
  id !== null && id !== undefined && VIDEO_ID.test(id) ? { kind: 'video', videoId: id } : null

export function parseYoutubeLink(text: string): YoutubeLink | null {
  const trimmed = text.trim()
  if (HANDLE.test(trimmed)) return { kind: 'handle', handle: trimmed }
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  const parts = url.pathname.split('/').filter((part) => part !== '')
  if (host === 'youtu.be') return video(parts[0])
  if (!HOSTS.has(host)) return null
  const [first, second] = parts
  if (first === 'watch') return video(url.searchParams.get('v'))
  if (first === 'shorts' || first === 'live' || first === 'embed' || first === 'v')
    return video(second)
  if (first === 'channel') {
    return second !== undefined && CHANNEL_ID.test(second)
      ? { kind: 'channel', channelId: second }
      : null
  }
  if (first !== undefined && HANDLE.test(first)) return { kind: 'handle', handle: first }
  return null
}
