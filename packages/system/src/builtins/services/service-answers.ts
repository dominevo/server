/** A source's answer, turned into the one a reader gets: only what was asked, typed and bounded. */
import {
  resolveReadingDisplay,
  SERVICE_LIST_BYTES_MAX,
  SERVICE_TEXT_MAX,
  type ServiceColumn,
  type ServiceFreshness,
  type ServiceList,
  type ServiceListAnswer,
  type ServiceReason,
  type ServiceRow,
  type ServiceScalar,
  type ServiceValue,
  type ServiceValueAnswer,
  type SourceListAnswer,
  type SourceValueAnswer,
} from '@dominevo/types'

const NO_AGE: ServiceFreshness = { asOfMs: null, freshUntilMs: null }

function ageOf(answer: ServiceFreshness): ServiceFreshness {
  const { asOfMs, staleSinceMs, freshUntilMs } = answer
  return { asOfMs, freshUntilMs, ...(staleSinceMs === undefined ? {} : { staleSinceMs }) }
}

export function noValue(reason: ServiceReason, age: ServiceFreshness = NO_AGE): ServiceValueAnswer {
  return { value: null, quantity: null, display: null, reason, ...ageOf(age) }
}

export function noRows(reason: ServiceReason, age: ServiceFreshness = NO_AGE): ServiceListAnswer {
  return { rows: null, reason, ...ageOf(age) }
}

type Cell = Pick<ServiceColumn, 'kind'> & {
  readonly values?: readonly { readonly value: string }[]
}

/** `undefined` = not what was declared. */
function typed(declared: Cell, value: ServiceScalar): ServiceScalar | undefined {
  switch (declared.kind) {
    case 'number':
    case 'time':
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined
    case 'text':
      return typeof value === 'string' ? value.slice(0, SERVICE_TEXT_MAX) : undefined
    case 'enum':
      return declared.values?.some((choice) => choice.value === value) === true ? value : undefined
  }
}

/** `null` = the source answered something its own declaration does not allow. */
export function valueAnswer(
  declared: ServiceValue,
  answer: SourceValueAnswer,
): ServiceValueAnswer | null {
  if (answer.value === null) return noValue(answer.reason ?? 'no-value', answer)
  const value = typed(declared, answer.value)
  if (value === undefined) return null
  if (declared.kind !== 'number') return { value, quantity: null, display: null, ...ageOf(answer) }
  const shown = resolveReadingDisplay({ quantity: declared.quantity })
  return {
    value,
    quantity: declared.quantity,
    display: { unit: shown.unit, precision: shown.precision ?? null },
    ...ageOf(answer),
  }
}

type SourceRow = NonNullable<SourceListAnswer['rows']>[number]

/** The declared columns and the key, nothing else; `null` for a row that has no key. */
function rowOf(list: ServiceList, row: SourceRow): ServiceRow | null {
  const key = Object.hasOwn(row, list.key) ? row[list.key] : undefined
  if (key === undefined || key === null) return null
  const cells = list.columns.map((column) => {
    const value = Object.hasOwn(row, column.id) ? row[column.id] : undefined
    return [
      column.id,
      value === undefined || value === null ? null : (typed(column, value) ?? null),
    ]
  })
  return { [list.key]: key, ...Object.fromEntries(cells) }
}

function withinBytes(rows: readonly ServiceRow[]): readonly ServiceRow[] {
  let left = SERVICE_LIST_BYTES_MAX
  const over = rows.findIndex((row) => {
    left -= Buffer.byteLength(JSON.stringify(row)) + 1
    return left < 0
  })
  return over === -1 ? rows : rows.slice(0, over)
}

export interface ShownList {
  readonly answer: ServiceListAnswer
  /** Rows left out: with no key, or too large all together. */
  readonly unreadable: number
  readonly tooLarge: number
}

export function listAnswer(list: ServiceList, limit: number, answer: SourceListAnswer): ShownList {
  if (answer.rows === null) {
    return { answer: noRows(answer.reason ?? 'no-value', answer), unreadable: 0, tooLarge: 0 }
  }
  const asked = answer.rows.slice(0, limit)
  const readable = asked.map((row) => rowOf(list, row)).filter((row) => row !== null)
  const rows = withinBytes(readable)
  const tooLarge = readable.length - rows.length
  return {
    answer: {
      rows: [...rows],
      ...(tooLarge > 0 ? { truncated: true as const } : {}),
      ...ageOf(answer),
    },
    unreadable: asked.length - readable.length,
    tooLarge,
  }
}
