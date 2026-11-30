// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  formatBitrate,
  formatBytes,
  formatFps,
  formatSampleRate,
  formatTraffic,
} from '../format-units'

function setPageLanguage(lang: string): void {
  document.documentElement.lang = lang
}

afterEach(() => {
  document.documentElement.lang = ''
})

describe('format-units follows the page language for decimals', () => {
  it('prints a comma in Italian and a point in English', () => {
    setPageLanguage('it')
    expect(formatFps(29.97)).toBe('30,0 fps')
    expect(formatBitrate(2500)).toBe('2,5 Mbps')
    expect(formatBytes(1536)).toBe('1,5 KB')
    expect(formatTraffic(3 * 1048576)).toBe('3,0 MB')
    expect(formatSampleRate(44100)).toBe('44,1kHz')

    setPageLanguage('en')
    expect(formatFps(29.97)).toBe('30.0 fps')
    expect(formatBitrate(2500)).toBe('2.5 Mbps')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatTraffic(3 * 1048576)).toBe('3.0 MB')
    expect(formatSampleRate(44100)).toBe('44.1kHz')
  })

  it('keeps whole values whole and unit-only branches untouched', () => {
    setPageLanguage('it')
    expect(formatSampleRate(48000)).toBe('48kHz')
    expect(formatBitrate(800)).toBe('800 kbps')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(3 * 1073741824)).toBe('3,00 GB')
  })
})
