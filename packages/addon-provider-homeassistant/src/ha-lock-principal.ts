import type { DevicePrincipal, DevicePrincipalMethod } from '@dominevo/types'

/**
 * Who a Home Assistant lock says operated it, from the `changed_by` attribute of its
 * state. Integrations set it differently (Nuki, August/Yale and Z-Wave JS each word it
 * their own way) and many set nothing; this reads only what is recognisable and never
 * invents a person.
 *
 * Formats read:
 *  - a bare method token: `Keypad`, `Manual`, `RF`, `Remote`, `Fingerprint`, `Auto`
 *    (an August / Yale activity source) - the method, no name;
 *  - a Z-Wave JS style phrase: `Keypad unlock operation`, `RF lock operation`,
 *    `Auto lock operation`, `Manual lock operation` - the method, no name;
 *  - a name with its method: `Anna via keypad`, `Anna (fingerprint)`, `Anna - app` -
 *    both;
 *  - anything else: a human name, method `unknown` (HA gave no way to tell).
 *
 * The lock's own slot is never in `changed_by`, so `userRef` is always `null`. The method
 * enum has no `app`: an app, a cloud or an RF command is `remote`; a keypad is `pin`
 * (the keypad types a PIN); a thumb-turn or key is `manual`.
 */
export const HA_CHANGED_BY_SOURCE = 'ha:changed_by'

interface MethodWord {
  readonly pattern: RegExp
  readonly method: DevicePrincipalMethod
}

/** Ordered: the first match names the method. */
const METHOD_WORDS: readonly MethodWord[] = [
  { pattern: /\b(?:finger\s?print|fingerprint)\b/i, method: 'fingerprint' },
  { pattern: /\bface\b/i, method: 'face' },
  { pattern: /\b(?:rfid|nfc|tag|card|fob|badge)\b/i, method: 'rfid' },
  { pattern: /\b(?:keypad|key\s?pad|pin|code|passcode)\b/i, method: 'pin' },
  {
    pattern: /\b(?:auto|autolock|auto-?lock|auto-?relock|relock|timer)\b/i,
    method: 'auto',
  },
  { pattern: /\bschedule[dr]?\b/i, method: 'schedule' },
  {
    pattern:
      /\b(?:remote|app|rf|cloud|wifi|api|automation|service|voice|alexa|google|homekit|bridge|gateway|network)\b/i,
    method: 'remote',
  },
  {
    pattern: /\b(?:manual|thumb\s?-?turn|thumbturn|key|knob|handle|physical|mechanical)\b/i,
    method: 'manual',
  },
]

/** Words that surround a method in a phrase and say nothing about who. */
const FILLER =
  /\b(?:lock|unlock|locked|unlocked|operation|operated|command|from|via|by|with|using|the|a|an|on|at|in|door|unbolt|open|opened)\b/gi

const NAME_CONNECTOR = /^(.+?)\s*(?:\(|\s-\s|\s(?:via|by|with|using|from|on)\s)\s*(.+?)\)?$/i

function methodOf(text: string): DevicePrincipalMethod | null {
  for (const word of METHOD_WORDS) if (word.pattern.test(text)) return word.method
  return null
}

/** True when nothing but method and filler words remain: there is no person in the text. */
function isOnlyMethodWords(text: string): boolean {
  let rest = text.replace(FILLER, ' ')
  for (const word of METHOD_WORDS) rest = rest.replace(new RegExp(word.pattern.source, 'gi'), ' ')
  return rest.replace(/[\s\-_/.:,()]+/g, '') === ''
}

export function haLockPrincipal(
  attributes: Readonly<Record<string, unknown>>,
): DevicePrincipal | null {
  const raw = attributes['changed_by']
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (text === '') return null
  const base = {
    kind: 'lock-user',
    userRef: null,
    source: HA_CHANGED_BY_SOURCE,
  } as const

  const connector = NAME_CONNECTOR.exec(text)
  if (connector !== null) {
    const left = connector[1]?.trim() ?? ''
    const right = connector[2]?.trim() ?? ''
    const method = methodOf(right)
    if (left !== '' && method !== null && isOnlyMethodWords(right) && !isOnlyMethodWords(left)) {
      return { ...base, name: left, method }
    }
  }
  const method = methodOf(text)
  if (method !== null && isOnlyMethodWords(text)) return { ...base, name: null, method }
  return { ...base, name: text, method: 'unknown' }
}
