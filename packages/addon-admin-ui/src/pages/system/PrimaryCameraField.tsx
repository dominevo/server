/**
 * "Primary camera" (planning#1249, D1321): for each device of a rule that several cameras see, the
 * camera that leads. No such device = nothing is drawn. Links that are not known yet, or could not
 * be read, are said; the stored choices then stay in the list and stay saved.
 */
import type { NcPrimaryCamera } from '@dominevo/types'
import {
  Button,
  DeviceName,
  ErrorBox,
  Select,
  type DeviceNameFields,
  type SelectOption,
} from '@dominevo/ui-library'
import { type ReactNode, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type NamedCamera,
  type PrimaryCameraRow,
  primaryCameraRows,
  unreadPrimaryCameraRows,
  withPrimaryCameraOf,
} from './primary-camera-model'
import type { RuleScopeDraft } from './rule-scope-model'
import { useLinkedCamerasRead } from './use-linked-cameras-read'

/** The value of "Automatic" in the list; it is never saved. */
const AUTOMATIC = ''
/** Devices drawn at first: a rule on every device can have many. */
const FIRST_SHOWN = 5

interface CameraChoiceProps {
  readonly device: DeviceNameFields
  /** The linked cameras; `undefined` = not known. */
  readonly cameras: readonly NamedCamera[] | undefined
  readonly chosen: NamedCamera | undefined
  readonly isStale: boolean
  readonly onChoose: (cameraId: number | undefined) => void
}

function CameraChoice({ device, cameras, chosen, isStale, onChoose }: CameraChoiceProps) {
  const { t } = useTranslation()
  const warningId = useId()
  const first = cameras?.[0]
  const automatic: SelectOption = {
    value: AUTOMATIC,
    label:
      first === undefined
        ? t('system.notificationRules.primaryCamera.automatic')
        : t('system.notificationRules.primaryCamera.automaticNamed', { camera: first.name }),
    detail: t('system.notificationRules.primaryCamera.automaticLine'),
  }
  const isListed = cameras?.some((c) => c.id === chosen?.id) ?? false
  const listed = [...(chosen === undefined || isListed ? [] : [chosen]), ...(cameras ?? [])]
  return (
    <li className="py-3 first:pt-0 last:pb-0" data-testid={`rule-primary-camera-${device.id}`}>
      <p className="mb-1 text-xs text-foreground">
        <DeviceName device={device} form="compact" />
        {cameras !== undefined && (
          <span className="text-foreground-subtle">
            {' · '}
            {t('system.notificationRules.primaryCamera.cameras', { count: cameras.length })}
          </span>
        )}
      </p>
      <Select
        aria-label={t('system.notificationRules.primaryCamera.of', { device: device.name })}
        {...(isStale ? { 'aria-describedby': warningId, className: 'border-warning' } : {})}
        value={chosen === undefined ? AUTOMATIC : String(chosen.id)}
        options={[automatic, ...listed.map((c) => ({ value: String(c.id), label: c.name }))]}
        onChange={(e) =>
          onChoose(e.target.value === AUTOMATIC ? undefined : Number(e.target.value))
        }
      />
      {isStale && chosen !== undefined && (
        <p id={warningId} className="mt-1 text-caption text-warning">
          {first === undefined
            ? t('system.notificationRules.primaryCamera.staleNone', { camera: chosen.name })
            : t('system.notificationRules.primaryCamera.stale', {
                camera: chosen.name,
                used: first.name,
              })}
        </p>
      )}
    </li>
  )
}

interface PrimaryCameraSectionProps {
  readonly children: ReactNode
}

function PrimaryCameraSection({ children }: PrimaryCameraSectionProps) {
  const { t } = useTranslation()
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      className="space-y-2 sm:col-span-2"
      data-testid="rule-primary-camera"
    >
      <h4 id={titleId} className="text-caption font-medium text-foreground">
        {t('system.notificationRules.primaryCamera.label')}
      </h4>
      {children}
    </section>
  )
}

interface KnownRowsProps {
  readonly rows: readonly PrimaryCameraRow[]
  readonly onChoose: (deviceId: number, cameraId: number | undefined) => void
}

/** The first rows and every one with a choice; the others behind a button. */
function KnownRows({ rows, onChoose }: KnownRowsProps) {
  const { t } = useTranslation()
  const [isExpanded, setIsExpanded] = useState(false)
  const shown = rows.filter((row, i) => isExpanded || i < FIRST_SHOWN || row.chosen !== undefined)
  const hidden = rows.length - shown.length
  return (
    <>
      <ul className="divide-y divide-border">
        {shown.map((row) => (
          <CameraChoice
            key={row.device.id}
            {...row}
            onChoose={(cameraId) => onChoose(row.device.id, cameraId)}
          />
        ))}
      </ul>
      {hidden > 0 && (
        <Button type="button" size="sm" variant="ghost" onClick={() => setIsExpanded(true)}>
          {t('system.notificationRules.primaryCamera.showMore', { count: hidden })}
        </Button>
      )}
    </>
  )
}

export interface PrimaryCameraFieldProps {
  /** The devices of the rule. */
  readonly scope: RuleScopeDraft<number>
  /** The kinds of event it hears; absent = all. */
  readonly sensorKinds: readonly string[] | undefined
  readonly value: readonly NcPrimaryCamera[] | undefined
  readonly onChange: (next: readonly NcPrimaryCamera[]) => void
}

export function PrimaryCameraField({
  scope,
  sensorKinds,
  value,
  onChange,
}: PrimaryCameraFieldProps) {
  const { t } = useTranslation()
  const state = useLinkedCamerasRead(sensorKinds)
  const choose = (deviceId: number, cameraId: number | undefined): void =>
    onChange(withPrimaryCameraOf(value, deviceId, cameraId))

  if (state.status === 'pending') {
    return (
      <PrimaryCameraSection>
        <p className="text-caption text-foreground-subtle" role="status">
          {t('system.notificationRules.primaryCamera.reading')}
        </p>
      </PrimaryCameraSection>
    )
  }

  if (state.status === 'unread') {
    const stored = unreadPrimaryCameraRows(state.fleet, value)
    return (
      <PrimaryCameraSection>
        <ErrorBox
          variant="warning"
          message={t(
            stored.length === 0
              ? 'system.notificationRules.primaryCamera.unread'
              : 'system.notificationRules.primaryCamera.unreadStored',
          )}
          onRetry={state.retry}
        />
        {stored.length > 0 && (
          <ul className="divide-y divide-border">
            {stored.map(({ device, camera }) => (
              <CameraChoice
                key={device.id}
                device={device}
                cameras={undefined}
                chosen={camera}
                isStale={false}
                onChoose={(cameraId) => choose(device.id, cameraId)}
              />
            ))}
          </ul>
        )}
      </PrimaryCameraSection>
    )
  }

  const rows = primaryCameraRows(state.read, scope, value)
  if (rows.length === 0) return null
  return (
    <PrimaryCameraSection>
      <KnownRows rows={rows} onChoose={choose} />
      <p className="text-caption text-foreground-subtle">
        {t('system.notificationRules.primaryCamera.help')}
      </p>
      <p className="text-caption text-foreground-subtle">
        {t('system.notificationRules.primaryCamera.onlyThese')}
      </p>
    </PrimaryCameraSection>
  )
}
