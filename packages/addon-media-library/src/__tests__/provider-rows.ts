import {
  defaultProviderRows,
  providerRow,
  type MetadataProviderRow,
  type MetadataStep,
} from '../settings.js'

/** The default list with keys filled in, steps switched on or off, and optionally a new order. */
export function providerRowsWith(
  over: {
    readonly keys?: Partial<Record<MetadataStep, string>>
    readonly on?: Partial<Record<MetadataStep, boolean>>
    readonly order?: readonly MetadataStep[]
  } = {},
): MetadataProviderRow[] {
  const rows = defaultProviderRows().map((row) => {
    const step = row.id as MetadataStep
    return providerRow(step, {
      enabled: over.on?.[step] ?? row.enabled,
      apiKey: over.keys?.[step] ?? '',
    })
  })
  const order = over.order
  if (order === undefined) return rows
  return order.flatMap((step) => rows.filter((row) => row.id === step))
}
