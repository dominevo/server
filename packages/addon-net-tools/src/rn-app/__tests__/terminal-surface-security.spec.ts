import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FRAME_SANDBOX,
  WEBVIEW_ORIGIN_WHITELIST,
  isFromPage,
} from '../terminal-surface-security.js'

const surface = readFileSync(join(__dirname, '..', 'TerminalSurface.tsx'), 'utf8')

describe('the terminal surface boundary', () => {
  it('the frame is sandboxed to scripts only: no same-origin right', () => {
    expect(FRAME_SANDBOX).toBe('allow-scripts')
    expect(FRAME_SANDBOX).not.toMatch(/same-origin/)
  })
  it('the WebView may load about:blank only', () => {
    expect(WEBVIEW_ORIGIN_WHITELIST).toEqual(['about:blank'])
  })
  it('a message counts only from the page this surface drew', () => {
    const page = {}
    expect(isFromPage(page, page)).toBe(true)
    expect(isFromPage({}, page)).toBe(false)
    expect(isFromPage(null, null)).toBe(false)
    expect(isFromPage(undefined, undefined)).toBe(false)
  })
  it('the surface actually uses all three, and says nothing weaker', () => {
    expect(surface).toContain('sandbox: FRAME_SANDBOX')
    expect(surface).toMatch(/isFromPage\(event\.source, frame\.current\?\.contentWindow\)/)
    expect(surface).toContain('originWhitelist={[...WEBVIEW_ORIGIN_WHITELIST]}')
    expect(surface).not.toMatch(/allow-same-origin/)
  })
})
