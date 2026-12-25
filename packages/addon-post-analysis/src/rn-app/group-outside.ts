/**
 * group-outside — "Send from outside" (planning#1600, D1200): the examples a script copies, whether the address works
 * away from home, and what became of a test. The group's code is only ever an argument here: nothing keeps it.
 */
import { z } from 'zod'
import type { Translate } from './i18n/index.js'

export const NOTIFY_PATH = '/api/notify'
/** What the page shows in the code's place. */
export const MASK = '••••••••'

export const EXAMPLES = ['curl', 'json', 'javascript'] as const
export type Example = (typeof EXAMPLES)[number]
export interface ExampleWords {
  readonly title: string
  readonly body: string
}

export function exampleText(
  example: Example,
  address: string,
  code: string,
  words: ExampleWords,
): string {
  const json = JSON.stringify({ magicCode: code, title: words.title, body: words.body }, null, 2)
  switch (example) {
    case 'json':
      return json
    case 'curl':
      return [
        'curl -X POST \\',
        `  "${address}" \\`,
        '  -H "Content-Type: application/json" \\',
        `  -d '${json.replaceAll("'", "'\\''").replaceAll('\n', '\n  ')}'`,
      ].join('\n')
    case 'javascript':
      return [
        `await fetch(${JSON.stringify(address)}, {`,
        "  method: 'POST',",
        "  headers: { 'Content-Type': 'application/json' },",
        `  body: JSON.stringify(${json.replaceAll('\n', '\n  ')}),`,
        '})',
      ].join('\n')
  }
}

const PRIVATE_V4 = /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/
const PRIVATE_V6 = /^(::1$|f[cd]|fe[89ab])/i
const HOME_NAME = /(^|\.)(localhost|local|lan|home|internal|home\.arpa)$/i

/** An address of the home network: a script elsewhere cannot reach it. */
export function onlyAtHome(address: string): boolean {
  const host = /^[a-z][a-z0-9+.-]*:\/\/(\[[^\]]*\]|[^/:?#]*)/i.exec(address)?.[1] ?? ''
  if (host.startsWith('[')) return PRIVATE_V6.test(host.slice(1, -1))
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return PRIVATE_V4.test(host)
  return host !== '' && (!host.includes('.') || HOME_NAME.test(host))
}

export const SendSummarySchema = z.object({
  sent: z.number(),
  failed: z.number(),
  skipped: z.number(),
  pending: z.number(),
})
export type SendSummary = z.infer<typeof SendSummarySchema>

/** What really happened to a test, one sentence per outcome; nobody to send to is its own answer. */
export function testOutcome(summary: SendSummary, t: Translate): string {
  const said = (['sent', 'pending', 'skipped', 'failed'] as const)
    .filter((kind) => summary[kind] > 0)
    .map((kind) => t(`app.groups.outside.test.${kind}`, { count: summary[kind] }))
  return said.length === 0 ? t('app.groups.outside.test.nobody') : said.join(' ')
}
export const testWorked = (s: SendSummary): boolean => s.sent + s.pending > 0 && s.failed === 0

/** The code itself, or `null` for a group that has none. */
export const MagicCodeSchema = z.object({ code: z.string().min(1).nullable() })
export const RevokedSchema = z.object({ revoked: z.boolean() })
