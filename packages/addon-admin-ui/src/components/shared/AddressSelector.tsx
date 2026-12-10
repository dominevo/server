/**
 * AddressSelector — pick one or many addresses from a `LocalInterface[]`.
 *
 * Reusable composite for "operator picks the addresses that should
 * participate in the connection-endpoint candidate list" workflows.
 * The selector is content-agnostic: pass in any list of interfaces
 * and a current selection, get back the new selection on every toggle.
 *
 * Modes:
 *   - `mode='single'`: returns the picked address (string) or `null`.
 *   - `mode='multiple'`: returns the full selected set as `string[]`.
 *
 * Visual: the shared selector list, grouped by kind (LAN/Wi-Fi/Docker/VPN/Loopback/Other), each
 * row shows name + family badge + address + CIDR + auto-preferred
 * flag. Loopback is rendered but always disabled — it's the SDK's
 * mandatory last-resort fallback and the cap forces it through.
 */
import { useMemo } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { LocalInterface } from '@dominevo/types'
import { SelectorInlineList, type SelectorGroup, type SelectorOption } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { useSelectorLabels } from '../../lib/use-selector-labels'

const KIND_ORDER: Array<LocalInterface['kind']> = [
  'lan',
  'wifi',
  'vpn',
  'docker',
  'other',
  'loopback',
]

export type AddressSelectorMode = 'single' | 'multiple'

interface SingleProps {
  readonly mode: 'single'
  readonly value: string | null
  readonly onChange: (next: string | null) => void
}

interface MultipleProps {
  readonly mode: 'multiple'
  readonly value: readonly string[]
  readonly onChange: (next: readonly string[]) => void
}

export type AddressSelectorProps = (SingleProps | MultipleProps) & {
  readonly interfaces: readonly LocalInterface[]
  /** Optional disabled flag — disables every row + the action callbacks. */
  readonly disabled?: boolean
  /** Drop loopback entries entirely from the rendered list. Default `false`
   *  (loopback shows as disabled-with-hint so the operator sees it always
   *  participates regardless of selection). */
  readonly hideLoopback?: boolean
  /** Drop IPv6 entries. Default `false`. */
  readonly ipv4Only?: boolean
  /** Empty-state message when there are zero candidates. */
  readonly emptyMessage?: string
}

export function AddressSelector(props: AddressSelectorProps) {
  const { t } = useTranslation()
  const labels = useSelectorLabels()
  const { interfaces, disabled, hideLoopback, ipv4Only, emptyMessage } = props

  const filtered = useMemo(() => {
    return interfaces.filter((i) => {
      if (hideLoopback && i.kind === 'loopback') return false
      if (ipv4Only && i.family !== 'IPv4') return false
      return true
    })
  }, [interfaces, hideLoopback, ipv4Only])

  const { groups, byAddress } = useMemo(() => {
    const buckets = new Map<LocalInterface['kind'], LocalInterface[]>()
    for (const iface of filtered) {
      const list = buckets.get(iface.kind) ?? []
      list.push(iface)
      buckets.set(iface.kind, list)
    }
    const lookup = new Map<string, LocalInterface>()
    const built: SelectorGroup[] = KIND_ORDER.filter((k) => buckets.has(k)).map((k) => {
      const items = buckets.get(k) ?? []
      const options: SelectorOption[] = items.map((iface) => {
        lookup.set(iface.address, iface)
        return {
          value: iface.address,
          label: iface.name,
          detail: iface.address,
          // Loopback is the SDK's mandatory last-resort fallback: shown, never toggled.
          disabled: iface.kind === 'loopback',
        }
      })
      return {
        id: k,
        title: `${t(`shared.addressSelector.kind.${k}`)} · ${String(items.length)}`,
        options,
      }
    })
    return { groups: built, byAddress: lookup }
  }, [filtered, t])

  if (filtered.length === 0) {
    return (
      <div className="text-xs text-foreground-subtle italic">
        {emptyMessage ??
          t('shared.addressSelector.noAddressesAvailable', 'No addresses available.')}
      </div>
    )
  }

  const renderOption = (option: SelectorOption) => {
    const iface = byAddress.get(option.value)
    if (iface === undefined) return option.label
    const isLoopback = iface.kind === 'loopback'
    // `plausible` = backend's heuristic flag. Non-plausible entries (link-local,
    // multicast, docker, vpn, …) get a muted row + warning badge so the operator
    // sees them but understands why they're risky to pin.
    const isNonPlausible = !iface.plausible && !isLoopback
    return (
      <span className={`block min-w-0 ${isNonPlausible ? 'text-foreground-subtle' : ''}`}>
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-semibold">{iface.name}</span>
          <span className="rounded bg-foreground-subtle/10 px-1.5 py-0.5 font-mono text-caption text-foreground-subtle">
            {iface.family}
          </span>
          {iface.preferred && (
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-caption font-medium text-primary">
              {t('shared.addressSelector.autoPreferred', 'Auto-preferred')}
            </span>
          )}
          {isLoopback && (
            <span className="rounded-full bg-foreground-subtle/15 px-2 py-0.5 text-caption font-medium text-foreground-subtle">
              {t('shared.addressSelector.alwaysIncluded', 'Always included')}
            </span>
          )}
          {isNonPlausible && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-caption font-medium text-warning"
              title={iface.plausibleReason || undefined}
            >
              <AlertTriangle className="h-2.5 w-2.5" />
              {t('shared.addressSelector.unlikelyUsable', 'Unlikely usable')}
            </span>
          )}
        </span>
        <span className="mt-0.5 block break-all font-mono text-xs text-foreground-subtle">
          {iface.address}
          {iface.cidr && iface.cidr !== iface.address ? ` (${iface.cidr})` : ''}
        </span>
      </span>
    )
  }

  const common = {
    label: t('shared.addressSelector.label', 'Addresses'),
    groups: disabled
      ? groups.map((g) => ({ ...g, options: g.options.map((o) => ({ ...o, disabled: true })) }))
      : groups,
    emptyMessage: t('shared.addressSelector.noAddressesAvailable', 'No addresses available.'),
    labels,
    renderOption,
  }

  return props.mode === 'single' ? (
    <SelectorInlineList
      kind="single"
      {...common}
      value={props.value}
      onPick={(address) => props.onChange(props.value === address ? null : address)}
    />
  ) : (
    <SelectorInlineList kind="multi" {...common} value={props.value} onChange={props.onChange} />
  )
}
