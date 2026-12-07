/**
 * The launcher's logger. The launcher runs before any logging service exists,
 * so its console is the only sink — but the installer it builds used to get
 * NO logger at all (a no-op), which made every boot-time decision (a held
 * addon, a dropped package) invisible (planning#999, D391). This one writes
 * each line to the console with a `[launcher]` prefix, level and tags.
 */
import type { IScopedLogger, LogExtras } from '@dominevo/types'

export type LauncherSink = (level: 'debug' | 'info' | 'warn' | 'error', line: string) => void

// Console is the sanctioned sink HERE ONLY: the launcher runs before any logging
// service exists, exactly like the `console.*` lines in `launcher.ts` (no-console
// exemption: boot-phase, pre-logger).
const consoleSink: LauncherSink = (level, line) => {
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

function render(
  scope: string,
  tags: Readonly<Record<string, unknown>>,
  message: string,
  extras?: LogExtras,
): string {
  const merged = { ...tags, ...extras?.tags }
  const tagText = Object.keys(merged).length > 0 ? ` ${JSON.stringify(merged)}` : ''
  const metaText =
    extras?.meta !== undefined && Object.keys(extras.meta).length > 0
      ? ` ${JSON.stringify(extras.meta)}`
      : ''
  return `[${scope}] ${message}${tagText}${metaText}`
}

export function createLauncherLogger(
  sink: LauncherSink = consoleSink,
  scope = 'launcher',
  tags: Readonly<Record<string, unknown>> = {},
): IScopedLogger {
  return {
    // Installer chatter at debug stays off the boot console.
    debug() {},
    info: (message, extras) => sink('info', render(scope, tags, message, extras)),
    warn: (message, extras) => sink('warn', render(scope, tags, message, extras)),
    error: (message, extras) => sink('error', render(scope, tags, message, extras)),
    child: (childScope) => createLauncherLogger(sink, childScope, tags),
    withTags: (more) => createLauncherLogger(sink, scope, { ...tags, ...more }),
  }
}
