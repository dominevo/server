/** The checks over the reviewed list of what the Chat covers, and the page made of it. Pure. */
import { AREAS, type CoverageEntry, LEFT_OUT } from './chat-coverage.js'

export interface CoverageFacts {
  /** Every capability a device can have. */
  readonly deviceCaps: readonly string[]
  /** The functions of the Chat, with what they do. */
  readonly functions: ReadonlyMap<string, 'read' | 'propose'>
  /** The capabilities whose state the devices are read with. */
  readonly stateCaps: readonly string[]
}

const STATE_FUNCTION = 'home_active'

function problemsOf(
  at: string,
  entry: CoverageEntry,
  functions: CoverageFacts['functions'],
): readonly string[] {
  const { reads = [], proposes = [], leftOut, missing } = entry
  const says = reads.length + proposes.length > 0 || leftOut !== undefined || missing !== undefined
  return [
    ...(says ? [] : [`${at}: the entry says nothing: read, proposed, left out or missing`]),
    ...reads
      .filter((name) => functions.get(name) !== 'read')
      .map((name) => `${at}: "${name}" is no function that reads`),
    ...proposes
      .filter((name) => functions.get(name) !== 'propose')
      .map((name) => `${at}: "${name}" is no function that proposes`),
  ]
}

export function coverageProblems(
  byCap: Readonly<Record<string, CoverageEntry>>,
  others: readonly CoverageEntry[],
  { deviceCaps, functions, stateCaps }: CoverageFacts,
): readonly string[] {
  const known = new Set(deviceCaps)
  const entries = Object.entries(byCap)
  const all = [...entries.map(([, entry]) => entry), ...others]
  const used = new Set(all.flatMap(({ reads = [], proposes = [] }) => [...reads, ...proposes]))
  const states = new Set(stateCaps)
  return [
    ...deviceCaps
      .filter((cap) => !(cap in byCap))
      .map((cap) => `${cap}: a device can have it and nobody said whether the Chat covers it`),
    ...entries.filter(([cap]) => !known.has(cap)).map(([cap]) => `${cap}: no device can have it`),
    ...entries.flatMap(([cap, entry]) => problemsOf(cap, entry, functions)),
    ...others.flatMap((entry) => problemsOf(entry.name, entry, functions)),
    ...[...functions.keys()]
      .filter((name) => !used.has(name))
      .map((name) => `${name}: a function of the Chat that no entry names`),
    ...stateCaps
      .filter((cap) => byCap[cap]?.reads?.includes(STATE_FUNCTION) !== true)
      .map((cap) => `${cap}: its state is read and the entry does not say so`),
    ...entries
      .filter(([cap, { reads }]) => reads?.includes(STATE_FUNCTION) === true && !states.has(cap))
      .filter(([cap]) => cap !== 'device-status')
      .map(([cap]) => `${cap}: the entry says that its state is read, and it is not`),
  ]
}

const code = (names: readonly string[] | undefined): string =>
  names === undefined ? '' : names.map((name) => `\`${name}\``).join(', ')

export function renderCoverageOfChat(
  byCap: Readonly<Record<string, CoverageEntry>>,
  others: readonly CoverageEntry[],
): string {
  const rows = [
    ...Object.entries(byCap).map(([cap, entry]) => ({ cap: `\`${cap}\``, entry })),
    ...others.map((entry) => ({ cap: '', entry })),
  ]
  const count = (holds: (entry: CoverageEntry) => boolean): number =>
    rows.filter(({ entry }) => holds(entry)).length
  const areas = Object.entries(AREAS).flatMap(([area, title]) => {
    const own = rows.filter(({ entry }) => entry.area === area)
    if (own.length === 0) return []
    return [
      `## ${title}`,
      '',
      '| What | Capability | The Chat reads it | It may propose | Left out on purpose | Not there yet |',
      '| --- | --- | --- | --- | --- | --- |',
      ...own.map(({ cap, entry: { name, reads, proposes, leftOut, missing } }) => {
        const out = leftOut === undefined ? '' : `${leftOut.what}. ${LEFT_OUT[leftOut.why]}`
        return `| ${name} | ${cap} | ${code(reads)} | ${code(proposes)} | ${out} | ${missing ?? ''} |`
      }),
      '',
    ]
  })
  return [
    '# What the Chat covers',
    '',
    'What a person can ask the Chat about the home and what it can do there. A change is always a',
    'card: only the person’s own yes on it makes the change. The Chat reads and proposes only what',
    'that person may see and command.',
    '',
    `${rows.length} things: ${count(({ reads }) => reads !== undefined)} are read, ${count(({ proposes }) => proposes !== undefined)} can be changed with a card, ${count(({ leftOut }) => leftOut !== undefined)} are left out in whole or in part on purpose, ${count(({ missing }) => missing !== undefined)} have something that is not there yet.`,
    '',
    'The list is `scripts/lib/chat-coverage.ts`; `scripts/check-chat-coverage.ts` refuses a new',
    'capability of a device without an entry in it.',
    '',
    ...areas,
  ].join('\n')
}
