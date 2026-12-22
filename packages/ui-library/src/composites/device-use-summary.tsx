/**
 * DeviceUseSummary — "What happens when you delete this device", shown inside the
 * delete confirmation. It asks `deviceManager.getDeviceUse` and lists what refers
 * to the device, grouped by what the delete will do to it.
 *
 * Three answers are kept apart, never merged (an unanswered question is not "no uses"):
 * - the answer is still loading: the confirm stays off (`gate.block`);
 * - a provider could not be read: it is named ("Couldn't check <addon>") and the
 *   list is NOT presented as complete;
 * - the whole query failed: a warning that the uses are unknown. The confirm stays
 *   available — the operator decides.
 * A `blocks-delete` reference keeps the confirm off and says why.
 */
import type { DeviceReference } from '@dominevo/types'
import { type JSX, useEffect, useMemo } from 'react'
import { useUiText } from '../contexts/ui-text'
import { useAddonsList, useDeviceManagerGetDeviceUse } from '../generated/system-hooks'
import { Skeleton } from '../primitives/skeleton'
import type { ConfirmGate } from './confirm-dialog'
import { ErrorBox } from './error-box'
import { addonNameIndex } from './log-stream-names'

type Effect = DeviceReference['effect']

const EFFECT_ORDER: readonly Effect[] = [
  'blocks-delete',
  'deleted-with-device',
  'rewritten',
  'kept',
  'dropped',
]

export interface DeviceUseSummaryProps {
  readonly deviceId: number
  readonly gate: ConfirmGate
}

export function DeviceUseSummary({ deviceId, gate }: DeviceUseSummaryProps): JSX.Element {
  const t = useUiText()
  const use = useDeviceManagerGetDeviceUse({ deviceId }, { retry: false, gcTime: 0 })
  const addons = useAddonsList(undefined, { staleTime: 60_000 })
  const names = useMemo(() => addonNameIndex(addons.data), [addons.data])
  const nameOf = (addonId: string): string => names.get(addonId) ?? addonId

  const references = use.data?.references
  const blockers = references?.filter((r) => r.effect === 'blocks-delete') ?? []
  const loading = use.isLoading
  const blocked = loading || blockers.length > 0
  useEffect(() => {
    gate.block(
      loading
        ? t('uiLibrary.deviceUse.checking', 'Checking what uses this device…')
        : blockers.length > 0
          ? t('uiLibrary.deviceUse.blocked', 'Remove what blocks the delete first')
          : null,
    )
    // `blocked` is the only input the gate depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, blocked])

  const heading = (
    <p className="mt-3 text-xs font-semibold text-foreground">
      {t('uiLibrary.deviceUse.title', 'What happens when you delete this device')}
    </p>
  )

  if (loading) {
    return (
      <div data-testid="device-use-loading">
        {heading}
        <Skeleton className="mt-2 h-4 w-2/3" />
        <p className="mt-2 text-xs text-foreground-subtle">
          {t('uiLibrary.deviceUse.checking', 'Checking what uses this device…')}
        </p>
      </div>
    )
  }

  if (use.data === undefined) {
    return (
      <div data-testid="device-use-failed">
        {heading}
        <ErrorBox
          className="mt-2"
          variant="warning"
          message={t(
            'uiLibrary.deviceUse.unknown',
            'What uses this device could not be checked, so it is unknown. You can still delete it.',
          )}
        />
      </div>
    )
  }

  const unchecked = use.data.providers.filter((p) => p.read !== 'ok')
  const groups = EFFECT_ORDER.map((effect) => ({
    effect,
    items: (references ?? []).filter((r) => r.effect === effect),
  })).filter((g) => g.items.length > 0)

  return (
    <div data-testid="device-use">
      {heading}
      {groups.length === 0 && unchecked.length === 0 && (
        <p className="mt-2 text-xs text-foreground-subtle">
          {t('uiLibrary.deviceUse.none', 'Nothing else uses this device.')}
        </p>
      )}
      {groups.map(({ effect, items }) => (
        <section key={effect} data-testid={`device-use-${effect}`} className="mt-2">
          <h4
            className={
              effect === 'blocks-delete'
                ? 'text-xs font-medium text-danger'
                : 'text-xs font-medium text-foreground-muted'
            }
          >
            {effectTitle(effect, t)}
          </h4>
          <ul className="mt-1 space-y-0.5">
            {items.map((ref) => (
              <li
                key={`${ref.owner}:${ref.kind}:${ref.refId}`}
                className="text-xs text-foreground-subtle break-words"
              >
                <span className="text-foreground">{ref.label}</span>
                {' · '}
                {nameOf(ref.owner)}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {unchecked.length > 0 && (
        <ErrorBox
          className="mt-2"
          variant="warning"
          title={t('uiLibrary.deviceUse.partial', 'The list above may be incomplete')}
          message={
            <ul data-testid="device-use-unchecked">
              {unchecked.map((p) => (
                <li key={p.addonId}>
                  {t('uiLibrary.deviceUse.couldNotCheck', "Couldn't check {{addon}}", {
                    addon: nameOf(p.addonId),
                  })}
                </li>
              ))}
            </ul>
          }
        />
      )}
    </div>
  )
}

function effectTitle(effect: Effect, t: ReturnType<typeof useUiText>): string {
  switch (effect) {
    case 'blocks-delete':
      return t(
        'uiLibrary.deviceUse.effect.blocksDelete',
        'Blocks the delete — remove or change these first',
      )
    case 'deleted-with-device':
      return t('uiLibrary.deviceUse.effect.deleted', 'Deleted together with the device')
    case 'rewritten':
      return t('uiLibrary.deviceUse.effect.rewritten', 'Kept, without this device')
    case 'kept':
      return t(
        'uiLibrary.deviceUse.effect.kept',
        'Stays, marked as missing — remove or replace the device there',
      )
    case 'dropped':
      return t(
        'uiLibrary.deviceUse.effect.dropped',
        'Left as it is — only the link to this device is forgotten',
      )
  }
}
