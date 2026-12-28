/**
 * Which areas of the picture a camera link is limited to: the areas drawn on the camera's own
 * page, as chips. None picked is the whole picture, and the field says so. They are only chosen
 * here, never drawn: a camera with none shows the way to where that is done. A stored area the
 * camera no longer has stays as a chip of its own until the operator takes it out, so the link is
 * never widened behind their back; while the camera has not answered no area is called deleted
 * (D315).
 */
import { ToggleChipRow } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { areaView, type LinkArea } from './link-areas'
import { useCameraAreas } from './use-camera-areas'

export interface AreaFieldsProps {
  readonly deviceId: number
  readonly area: LinkArea
  readonly onChange: (zones: readonly string[]) => void
}

export function AreaFields({ deviceId, area, onChange }: AreaFieldsProps): ReactNode {
  const { t } = useTranslation()
  const areas = useCameraAreas(deviceId)
  if (areas.kind === 'pending') {
    return (
      <p role="status" className="text-xs text-foreground-subtle">
        {t('customize.triggers.areasLoading')}
      </p>
    )
  }
  if (areas.kind === 'unknown') {
    return (
      <p role="alert" className="text-xs text-warning">
        {t('customize.triggers.areasUnread')}
      </p>
    )
  }
  const { gone } = areaView(area, areas.all)
  const chips = [
    ...areas.all
      .filter((zone) => zone.drawn || area.zones.includes(zone.id))
      .map(({ id, name }) => ({ id, label: name })),
    ...gone.map((id) => ({ id, label: t('customize.triggers.areaDeleted') })),
  ]
  const picked = area.zones.filter((id) => chips.some((chip) => chip.id === id))
  return (
    <div className="flex flex-col gap-1" data-testid="trigger-areas">
      <span className="text-xs text-foreground-muted">{t('customize.triggers.areasLabel')}</span>
      {chips.length > 0 && (
        <ToggleChipRow
          chips={chips}
          off={new Set(chips.map(({ id }) => id).filter((id) => !picked.includes(id)))}
          wrap
          ariaLabel={t('customize.triggers.areasLabel')}
          onChange={(off) => onChange(chips.map(({ id }) => id).filter((id) => !off.has(id)))}
        />
      )}
      {gone.length > 0 ? (
        <p role="alert" className="text-xs text-warning">
          {t(
            gone.length === picked.length
              ? 'customize.triggers.areaGoneHint'
              : 'customize.triggers.areaGoneSomeHint',
          )}
        </p>
      ) : (
        picked.length === 0 && (
          <p className="text-xs text-foreground-subtle">
            {t(
              chips.length === 0 ? 'customize.triggers.areasNone' : 'customize.triggers.areasWhole',
            )}
          </p>
        )
      )}
      {chips.length === 0 && (
        // A new tab: the link being written stays open here.
        <Link
          to={`/devices/${String(deviceId)}?tab=detection-pipeline&sub=zones`}
          target="_blank"
          rel="noreferrer"
          className="w-fit text-xs text-primary-text hover:underline"
        >
          {t('customize.triggers.areasDraw')}
        </Link>
      )}
    </div>
  )
}
