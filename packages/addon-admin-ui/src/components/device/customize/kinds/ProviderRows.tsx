/**
 * The provider of each capability (planning#815 P1b), as rows of the Customize
 * table: which addon serves the cap for this device (native or a wrapper, and
 * on which node) and, where there is a choice, the pick. It stores nothing
 * (D62): Save sends `deviceManager.setWrapperActive`, the one authority, and the
 * rows are read back through `getBindings`. The pick waits for the tab's Save
 * (planning#675). Whether a wrapper serves a cap is `isWrapperBinding` (D13).
 */
import type { DeviceInfo } from '@dominevo/types'
import {
  Badge,
  Select,
  type SelectOption,
  useDeviceManagerGetBindings,
  useDeviceManagerListBindableCapsForDeviceType,
  useDeviceManagerSetWrapperActive,
  useEventInvalidation,
  InfoHint,
} from '@dominevo/ui-library'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDraftSection } from '../customize-draft'
import {
  NO_WRAPPER,
  planProviderWrites,
  type ProviderDraft,
  type ProviderPicks,
  type ProviderRow,
  providerRows,
  settledPicks,
} from './provider-model'

export interface ProvidersState {
  readonly ready: boolean
  readonly rows: readonly ProviderRow[]
  readonly error: string | null
  readonly draft: ProviderDraft
  readonly pick: (capName: string, choiceId: string) => void
}

export type ProviderTableLine =
  | { readonly kind: 'providerSection' }
  | { readonly kind: 'providerPending' }
  | { readonly kind: 'providerError'; readonly message: string }
  | { readonly kind: 'providerEntry'; readonly row: ProviderRow }

/** Nothing to choose is no section: a device whose caps have no alternative lists nothing. */
export function providerTableLines(
  state: Pick<ProvidersState, 'ready' | 'rows' | 'error'>,
): readonly ProviderTableLine[] {
  if (state.error !== null) {
    return [
      { kind: 'providerSection' },
      { kind: 'providerError', message: state.error },
      ...state.rows.map((row) => ({ kind: 'providerEntry' as const, row })),
    ]
  }
  if (!state.ready) return [{ kind: 'providerSection' }, { kind: 'providerPending' }]
  if (state.rows.length === 0) return []
  return [
    { kind: 'providerSection' },
    ...state.rows.map((row) => ({ kind: 'providerEntry' as const, row })),
  ]
}

/** The `advancedOpen` key of the provider section: it opens the way a cap's advanced rows do. */
export const PROVIDERS_ADVANCED = 'providers'

/** The toggle that stands for the folded provider rows (the table's `advanced` line). */
export interface ProviderToggleLine {
  readonly kind: 'advanced'
  readonly cap: typeof PROVIDERS_ADVANCED
  readonly count: number
}

/**
 * The provider section is a technical aside, folded behind the advanced toggle: the section
 * title, the toggle, and the rows only when open. A pending read or a failure is never folded;
 * a pick made while open stays in the draft (and the Save bar's count) when the section folds.
 */
export function foldProviderLines(
  lines: readonly ProviderTableLine[],
  open: boolean,
): readonly (ProviderTableLine | ProviderToggleLine)[] {
  const entries = lines.filter((line) => line.kind === 'providerEntry')
  if (entries.length === 0) return lines
  const head = lines.filter((line) => line.kind !== 'providerEntry')
  const toggle: ProviderToggleLine = {
    kind: 'advanced',
    cap: PROVIDERS_ADVANCED,
    count: entries.length,
  }
  const [section, ...rest] = head
  return [...(section === undefined ? [] : [section]), toggle, ...rest, ...(open ? entries : [])]
}

export function isProviderLine(line: { readonly kind: string }): line is ProviderTableLine {
  return (
    line.kind === 'providerSection' ||
    line.kind === 'providerPending' ||
    line.kind === 'providerError' ||
    line.kind === 'providerEntry'
  )
}

export function useProviders(device: DeviceInfo): ProvidersState {
  const { t } = useTranslation()
  const deviceId = device.id
  // Bindings change on an operator's switch or a re-evaluation: the bus says so, no polling.
  useEventInvalidation(['deviceManager', 'getBindings'], ['capability.binding-changed'])
  const bindings = useDeviceManagerGetBindings({ deviceId })
  const bindable = useDeviceManagerListBindableCapsForDeviceType({
    deviceType: device.type,
  })
  const write = useDeviceManagerSetWrapperActive()
  const [picks, setPicks] = useState<ProviderPicks>({})
  const ready = bindings.data !== undefined && bindable.data !== undefined
  const rows = providerRows(bindings.data?.entries ?? [], bindable.data ?? [])
  // A pick belongs to the provider it was made against: when the binding moves underneath
  // (another tab, another operator, a re-evaluation) the pick is dropped, the server wins.
  const live = ready ? settledPicks(rows, picks) : picks
  const draft: ProviderDraft = Object.fromEntries(
    Object.entries(live).map(([cap, pick]) => [cap, pick.choiceId]),
  )
  const stale = Object.keys(live).length !== Object.keys(picks).length
  useEffect(() => {
    if (stale) setPicks(live)
  }, [stale, live])
  const writes = planProviderWrites(rows, draft)
  const failure = bindings.error ?? bindable.error
  const error =
    failure === null || failure === undefined
      ? null
      : t('customize.providers.unreadable', { reason: failure.message })
  const commit = async (): Promise<string | null> => {
    const failures: string[] = []
    for (const one of writes) {
      try {
        await write.mutateAsync({ deviceId, ...one })
      } catch (err: unknown) {
        failures.push(`${one.capName}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    // What was written is read back; a pick whose write failed is still against the same
    // provider, so it stays in the draft. A pick that landed is settled and drops out.
    const readBack = await bindings.refetch()
    if (failures.length > 0) {
      return t('customize.providers.someFailed', {
        failures: failures.join('; '),
      })
    }
    setPicks({})
    // react-query resolves a failed refetch: the list on screen is then not what was written.
    if (readBack.isError) {
      return t('customize.providers.refreshFailed', {
        reason: readBack.error.message,
      })
    }
    return null
  }
  useDraftSection('providers', {
    label: t('customize.providers.title'),
    pendingCount: writes.length,
    save: commit,
    discard: () => setPicks({}),
  })
  return {
    ready,
    rows,
    error,
    draft,
    pick: (capName, choiceId) => {
      const base = rows.find((row) => row.capName === capName)?.activeId ?? NO_WRAPPER
      setPicks((prev) => ({ ...prev, [capName]: { choiceId, base } }))
    },
  }
}

function Muted({ children }: { readonly children: ReactNode }): ReactNode {
  return <span className="text-xs text-foreground-subtle">{children}</span>
}

export function ProviderItem({ line }: { readonly line: ProviderTableLine }): ReactNode {
  const { t } = useTranslation()
  switch (line.kind) {
    case 'providerSection':
      return (
        <span className="flex items-center gap-1 text-caption font-medium uppercase tracking-wide text-foreground-muted">
          {t('customize.providers.title')}
          <InfoHint side="top">{t('customize.providers.hint')}</InfoHint>
        </span>
      )
    case 'providerPending':
      return <Muted>{t('customize.providers.loading')}</Muted>
    case 'providerError':
      return (
        <span role="alert" className="text-xs text-danger break-words">
          {line.message}
        </span>
      )
    case 'providerEntry':
      return <span className="font-mono text-xs text-foreground">{line.row.capName}</span>
  }
}

/** The provider that serves the cap now: native or wrapper, its addon, the node it runs on. */
export function ProviderValue({ line }: { readonly line: ProviderTableLine }): ReactNode {
  const { t } = useTranslation()
  if (line.kind !== 'providerEntry') return null
  const { row } = line
  if (row.providerAddonId === '') return <Muted>{t('customize.providers.off')}</Muted>
  const wrapped = row.activeId !== NO_WRAPPER
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Badge variant={wrapped ? 'primary' : 'success'}>
        {t(wrapped ? 'customize.providers.wrapper' : 'customize.providers.native')}
      </Badge>
      <span className="font-mono text-xs text-foreground">{row.providerAddonId}</span>
      {row.providerNodeId !== '' && (
        <Badge
          variant="default"
          title={t('customize.providers.nodeAria', {
            node: row.providerNodeId,
          })}
        >
          {row.providerNodeId}
        </Badge>
      )}
    </span>
  )
}

function optionsOf(
  row: ProviderRow,
  label: (key: string, values?: Readonly<Record<string, string>>) => string,
): readonly SelectOption[] {
  return row.choices.map((choice) => ({
    value: choice.id,
    label:
      choice.id !== NO_WRAPPER
        ? choice.id
        : row.nativeAddonId === ''
          ? label('customize.providers.off')
          : label('customize.providers.nativeOption', {
              addon: row.nativeAddonId,
            }),
  }))
}

/** The pick: native (or off), or each wrapper. It lands in the draft until Save. */
export function ProviderSource({
  line,
  state,
}: {
  readonly line: ProviderTableLine
  readonly state: ProvidersState
}): ReactNode {
  const { t } = useTranslation()
  if (line.kind !== 'providerEntry') return null
  const { row } = line
  return (
    <Select
      wrapperClassName="inline-block w-auto max-w-full"
      aria-label={t('customize.providers.pickAria', { cap: row.capName })}
      data-testid={`customize-provider-${row.capName}`}
      value={state.draft[row.capName] ?? row.activeId}
      options={[...optionsOf(row, (key, values) => t(key, values))]}
      onChange={(event) => state.pick(row.capName, event.target.value)}
    />
  )
}
