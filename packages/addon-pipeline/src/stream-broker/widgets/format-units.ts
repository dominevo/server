/**
 * Unit-suffixed readings of the stream broker panel. The suffixes (kbps, MB,
 * kHz, fps) are unit symbols, the same in every language, so they live here
 * in plain code rather than in the page bundle.
 */

export function formatBitrate(kbps: number): string {
  return kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${kbps} kbps`
}

export function formatFps(fps: number): string {
  return `${fps.toFixed(1)} fps`
}

/** Traffic total: MB above one MiB, KB below. */
export function formatTraffic(bytes: number): string {
  return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${(bytes / 1024).toFixed(0)} KB`
}

export function formatSampleRate(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(hz % 1000 === 0 ? 0 : 1)}kHz` : `${hz}Hz`
}

export function formatChannelCount(channels: number): string {
  return `${channels}ch`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`
  return `${(bytes / 1073741824).toFixed(2)} GB`
}
