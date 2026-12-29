/**
 * An http(s) origin in its one spelling, the one `URL.origin` writes, taken apart (D1313).
 *
 * Read without `URL`: not every JavaScript engine has a whole one. A name with other characters than
 * letters, digits, `-` and `_` has no answer, even where `URL` takes it.
 */
export interface HubOriginParts {
  readonly isHttps: boolean
  /** An IPv6 address keeps its brackets, a name the dot at its end. */
  readonly host: string
}

const ORIGIN = /^(https?):\/\/(\[[0-9a-f:]+\]|[a-z0-9._-]+)(?::(0|[1-9]\d{0,4}))?$/
const DEFAULT_PORT: Readonly<Record<string, string>> = { http: '80', https: '443' }
const MAX_PORT = 65_535
const LABEL = /^[a-z0-9_-]{1,63}$/
/** `URL` reads a name whose last label looks like a number as an IPv4 address. */
const NUMERIC_LABEL = /^(\d+|0x[0-9a-f]*)$/
const OCTET = /^(0|[1-9]\d{0,2})$/
const GROUP = /^(0|[1-9a-f][0-9a-f]{0,3})$/
const IPV6_GROUPS = 8

function isIpv4(host: string): boolean {
  const octets = host.split('.')
  return octets.length === 4 && octets.every((o) => OCTET.test(o) && Number(o) <= 255)
}

function isName(host: string): boolean {
  const labels = host.replace(/\.$/, '').split('.')
  return labels.every((l) => LABEL.test(l)) && !NUMERIC_LABEL.test(labels.at(-1) ?? '')
}

function longestZeroRun(groups: readonly string[]): number {
  const runs = groups.map((group) => (group === '0' ? '0' : ' ')).join('')
  return Math.max(...runs.split(' ').map((run) => run.length))
}

/** `::` stands for the first of the longest runs of two or more zero groups, and for all of it. */
function isIpv6(text: string): boolean {
  const sides = text.split('::').map((side) => (side === '' ? [] : side.split(':')))
  const [head = [], tail] = sides
  if (sides.length > 2 || !sides.flat().every((group) => GROUP.test(group))) return false
  if (tail === undefined) return head.length === IPV6_GROUPS && longestZeroRun(head) < 2
  const missing = IPV6_GROUPS - head.length - tail.length
  if (missing < 2 || head.at(-1) === '0' || tail[0] === '0') return false
  return longestZeroRun(head) < missing && longestZeroRun(tail) <= missing
}

/** `null`: not an http(s) origin, or not in its one spelling. */
export function hubOriginParts(origin: string): HubOriginParts | null {
  const [whole, scheme = '', host = '', port] = ORIGIN.exec(origin) ?? []
  // `$` alone is not the end in every engine: what matched has to be all of it.
  if (whole !== origin) return null
  if (port !== undefined && (port === DEFAULT_PORT[scheme] || Number(port) > MAX_PORT)) return null
  const isHost = host.startsWith('[') ? isIpv6(host.slice(1, -1)) : isIpv4(host) || isName(host)
  return isHost ? { isHttps: scheme === 'https', host } : null
}
