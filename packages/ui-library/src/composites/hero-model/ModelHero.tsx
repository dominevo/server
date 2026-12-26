import type { HeroCall } from '@dominevo/types'
import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { DeviceLocationButton, useHasLocationBinding } from '../device-location-dialog'
import { useTrpcClient } from '../../contexts/system-context'
import { useUiText } from '../../contexts/ui-text'
import { capRefusalMessage } from '../../lib/cap-refusal'
import { Skeleton } from '../../primitives/skeleton'
import {
  useDeviceManagerGetBindings,
  useHeroLayoutGetHeroModel,
} from '../../generated/system-hooks'
import { useAlertIfAvailable, useConfirm } from '../confirm-dialog'
import { callHeroAction } from './call-hero-action'
import { confirmCopy } from './confirm-copy'
import { CardDisplaySubjectProvider } from './card-display-subject'
import type { HeroLabels } from './hero-labels'
import { type HeroAsked, HeroModelCard } from './HeroModelCard'
import { type HeroLang, heroModelCovers, pickText } from './hero-model-view'
import { useHeroLiveRefresh } from './use-hero-live-refresh'

export interface ModelHeroProps {
  readonly deviceId: number
  readonly canActuate: boolean
  /** The language the model's own `{ en, it }` texts are picked in. */
  readonly lang: HeroLang
  /** The words the model does not carry, in `lang`. */
  readonly labels: HeroLabels
  /** Drawn while the model does not cover the device (or could not be read). */
  readonly fallback: ReactNode
  /** Opens the device's history; absent when the host has no history to open. */
  readonly onOpenHistory?: () => void
  /** The remote's foot button for a device whose model carries the `remote` slot; given the device name. */
  readonly renderRemote?: (deviceName: string) => ReactNode
  /** Told whether the model hero (not the fallback) is what is on screen. */
  readonly onDrawn?: (drawn: boolean) => void
  /** Draw the device name on the card (default true); false when the host's own header names it. */
  readonly showName?: boolean
}

/**
 * The device hero drawn from the hero model (D1023), mountable by any host that
 * provides the tRPC client (`TrpcClientProvider` / `SystemProvider`) and a
 * confirm dialog. While the model or the bindings are unanswered a skeleton
 * shows; when the model is absent, errored or does not cover the device's caps
 * yet, `fallback` renders.
 */
export function ModelHero({
  deviceId,
  canActuate,
  lang,
  labels,
  fallback,
  onOpenHistory,
  renderRemote,
  onDrawn,
  showName = true,
}: ModelHeroProps): ReactNode {
  const t = useUiText()
  const client = useTrpcClient()
  const confirm = useConfirm()
  const alert = useAlertIfAvailable()
  const [busy, setBusy] = useState(false)
  const model = useHeroLayoutGetHeroModel({ deviceId, canActuate })
  useHeroLiveRefresh(deviceId, model.refetch)
  const bindings = useDeviceManagerGetBindings({ deviceId })
  const hasLocation = useHasLocationBinding(deviceId)

  const deviceName = model.data?.name
  const run = useCallback(
    (call: HeroCall, action: HeroAsked | null, onCancel?: () => void): void => {
      const show = (message: string): Promise<void> | undefined =>
        alert?.({ title: labels.callFailed, message, variant: 'danger' })
      void (async () => {
        try {
          if (action?.confirm != null) {
            const copy = confirmCopy(action.confirm, t, {
              ...(deviceName === undefined ? {} : { device: deviceName }),
              label: pickText(action.label, lang),
              ...(action.value === undefined ? {} : { value: action.value }),
            })
            const ok = await confirm({
              title: copy.title,
              message: copy.message,
              confirmLabel: copy.confirm,
              variant: action.confirm === 'press' ? 'default' : 'danger',
            })
            if (!ok) {
              onCancel?.()
              return
            }
          }
          const nodeId = bindings.data?.entries.find((e) => e.capName === call.cap)?.providerNodeId
          setBusy(true)
          const answer = await callHeroAction(client, call, deviceId, nodeId)
          await model.refetch()
          const refusal = capRefusalMessage(answer)
          if (refusal !== null) await show(refusal)
        } catch (err) {
          await show(err instanceof Error ? err.message : String(err))
        } finally {
          setBusy(false)
        }
      })()
    },
    [alert, bindings.data, confirm, deviceId, deviceName, lang, model, client, labels, t],
  )

  const drawn =
    model.status === 'success' &&
    bindings.status === 'success' &&
    model.data !== null &&
    model.data !== undefined &&
    heroModelCovers(
      model.data,
      bindings.data.entries.map((e) => e.capName),
    )
  // Pending is still the skeleton: a `false` then would read as "settled on the
  // fallback" to a host that shows the card when this reports either way.
  useEffect(() => {
    if (model.status === 'pending' || bindings.status === 'pending') return
    onDrawn?.(drawn)
  }, [bindings.status, drawn, model.status, onDrawn])

  if (model.status === 'pending' || bindings.status === 'pending') {
    return <Skeleton className="h-72 w-full" />
  }
  const built = model.data
  if (
    model.status === 'error' ||
    bindings.status === 'error' ||
    built === null ||
    built === undefined ||
    !heroModelCovers(
      built,
      bindings.data.entries.map((e) => e.capName),
    )
  ) {
    // The fallback card has no top row of its own: the location action rides under it.
    return (
      <>
        {fallback}
        {hasLocation ? (
          <div className="flex justify-end px-3 pb-3 sm:px-4">
            <DeviceLocationButton
              deviceId={deviceId}
              {...(built === null || built === undefined ? {} : { deviceName: built.name })}
            />
          </div>
        ) : null}
      </>
    )
  }
  return (
    <div className="p-3 sm:p-4">
      <CardDisplaySubjectProvider deviceId={deviceId}>
        <HeroModelCard
          model={built}
          host={{
            lang,
            labels,
            busy,
            run,
            ...(onOpenHistory === undefined ? {} : { openHistory: onOpenHistory }),
          }}
          remote={renderRemote?.(built.name)}
          showName={showName}
          {...(hasLocation
            ? {
                locationAction: (
                  <DeviceLocationButton deviceId={deviceId} deviceName={built.name} />
                ),
              }
            : {})}
        />
      </CardDisplaySubjectProvider>
    </div>
  )
}
