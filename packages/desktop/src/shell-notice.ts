/**
 * A notice from background work, on a surface that never blocks the shell.
 *
 * An update that finished downloading, a node that failed to start, a service that could not be
 * installed: none of these may park the main thread behind a modal dialog (see
 * `__tests__/no-blocking-dialogs.test.ts`). A notice is written to the shell log, kept as the tray
 * menu's status line, and shown as a system notification when the platform has one. Free of
 * `electron`; `main.ts` supplies the effects.
 */

export interface ShellNotice {
  readonly title: string
  readonly body: string
  readonly at: number
}

export interface ShellNoticeDeps {
  readonly log: (line: string) => void
  /** Show a system notification; may throw or do nothing when unsupported. */
  readonly show: (title: string, body: string) => void
  /** Called after a notice is recorded, so the tray menu can redraw. */
  readonly onChange: () => void
  readonly now?: () => number
}

export interface ShellNotifier {
  notify(title: string, body: string): void
  last(): ShellNotice | null
}

export function createShellNotifier(deps: ShellNoticeDeps): ShellNotifier {
  const now = deps.now ?? Date.now
  let latest: ShellNotice | null = null
  return {
    notify(title, body) {
      latest = { title, body, at: now() }
      deps.log(`[notice] ${title}: ${body}`)
      try {
        deps.show(title, body)
      } catch (err) {
        deps.log(
          `[notice] system notification failed: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
      deps.onChange()
    },
    last: () => latest,
  }
}

/** The single tray line for a notice, bounded so a long error cannot widen the menu. */
export function noticeMenuLabel(notice: ShellNotice): string {
  const text = `${notice.title}: ${notice.body}`.replace(/\s+/g, ' ')
  return text.length > 90 ? `${text.slice(0, 89)}…` : text
}
