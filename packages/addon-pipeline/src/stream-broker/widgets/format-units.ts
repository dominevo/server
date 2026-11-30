/**
 * Unit-suffixed readings of the stream broker panel. The suffixes (kbps, MB,
 * kHz, fps) are unit symbols, the same in every language, so they live here
 * in plain code rather than in the page bundle. The digits follow the page
 * language (decimal comma in Italian).
 */
import { formatLocaleFixed as formatFixed } from '@dominevo/ui-library'

export { formatFixed }

export function formatBitrate(kbps: number): string {
  return kbps >= 1000 ? `${formatFixed(kbps / 1000, 1)} Mbps` : `${kbps} kbps`
}

export function formatFps(fps: number): string {
  return `${formatFixed(fps, 1)} fps`
}

/** Traffic total: MB above one MiB, KB below. */
export function formatTraffic(bytes: number): string {
  return bytes > 1048576
    ? `${formatFixed(bytes / 1048576, 1)} MB`
    : `${formatFixed(bytes / 1024, 0)} KB`
}

export function formatSampleRate(hz: number): string {
  return hz >= 1000 ? `${formatFixed(hz / 1000, hz % 1000 === 0 ? 0 : 1)}kHz` : `${hz}Hz`
}

export function formatChannelCount(channels: number): string {
  return `${channels}ch`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1048576) return `${formatFixed(bytes / 1024, 1)} KB`
  if (bytes < 1073741824) return `${formatFixed(bytes / 1048576, 1)} MB`
  return `${formatFixed(bytes / 1073741824, 2)} GB`
}
