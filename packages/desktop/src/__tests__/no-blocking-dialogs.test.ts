import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Background work in the shell must never raise an app-modal dialog.
 *
 * `dialog.showMessageBox({...})` with no parent window is an app-modal NSAlert on macOS: it parks the
 * main thread in `-[NSAlert runModal]`, and with it every timer, the child's pipe reads and the
 * shutdown force-kill. An unattended Mac mini then keeps a half-dead node for minutes (2026-12-07,
 * after `applyServerUpdate`). A notice goes through `shell-notice.ts` (Notification + tray line +
 * shell.log); a dialog the user asked for takes a parent window (`showSheet` in main.ts).
 *
 * `showMessageBoxSync` and `showErrorBox` are synchronous by construction: never allowed.
 */
const SRC = path.resolve(__dirname, '..')

/** Files that may call `showMessageBox({` with an object literal, and why. */
const PARENTLESS_ALLOWED: Readonly<Record<string, string>> = {
  'role/webauthn.ts':
    'talks to an injected MessageBoxLike; main.ts supplies the focused window as parent',
}

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === '__tests__') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) sources(full, out)
    else if (name.endsWith('.ts') && !/\.(?:test|spec|d)\.ts$/.test(name)) out.push(full)
  }
  return out
}

function code(file: string): string {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
    .join('\n')
}

describe('desktop shell dialogs', () => {
  const files = sources(SRC)

  it('never calls a synchronous dialog', () => {
    const offenders = files.filter((f) => /\bshowMessageBoxSync\b|\bshowErrorBox\b/.test(code(f)))
    expect(offenders.map((f) => path.relative(SRC, f))).toEqual([])
  })

  it('never opens a parentless message box from an object literal', () => {
    const offenders = files
      .filter((f) => /\bshowMessageBox\(\s*\{/.test(code(f)))
      .map((f) => path.relative(SRC, f))
      .filter((rel) => !(rel in PARENTLESS_ALLOWED))
    expect(offenders).toEqual([])
  })
})
