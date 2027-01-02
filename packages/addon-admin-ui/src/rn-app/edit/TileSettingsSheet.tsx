/**
 * What the chosen tile shows, for the tiles that ask it (planning#1667): the family and the battery
 * threshold of what needs a hand, the view of the system. The web's settings, stored in the same
 * keys; a default is not stored. Nothing reaches the hub before the dashboard is saved.
 */
import type { DashboardWidget } from '@dominevo/types/client'
import { FilterChips, useKitTheme } from '@dominevo/viewer-kit'
import { type ReactElement, type ReactNode, useState } from 'react'
import { Text, View } from 'react-native'
import {
  ATTENTION_SHOWS,
  attentionShowOf,
  BATTERY_CHOICES,
  batteryPercentOf,
  showsBatteries,
} from '../../dashboards/model/attention'
import { SYSTEM_VIEWS, systemViewOf } from '../../dashboards/model/system'
import { useWords } from '../words'
import { EditSheet } from './EditSheet'
import type { TileSheetProps } from './tile-sheets'

/** The tiles with something to set here. */
export const hasSettings = ({ source, widgetId }: DashboardWidget): boolean =>
  source === 'core' && (widgetId === 'attention' || widgetId === 'system')

interface Choice {
  readonly id: string
  readonly label: string
}

interface FieldProps {
  readonly label: string
  readonly options: readonly Choice[]
  readonly value: string
  readonly onChange: (value: string) => void
}

function Field({ label, options, value, onChange }: FieldProps): ReactElement {
  const { colors, typography, spacing } = useKitTheme()
  return (
    <View style={{ gap: spacing.sm }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}>{label}</Text>
      <FilterChips
        mode="single"
        options={options}
        selected={[value]}
        onChange={([next]) => next !== undefined && onChange(next)}
      />
    </View>
  )
}

/** The threshold of the notifications: nothing is stored for it. */
const USUAL = ''

export function TileSettingsSheet({ widget, edit, onClose }: TileSheetProps): ReactElement {
  const text = useWords()
  const [config, setConfig] = useState(widget.config)
  // A default is not stored: the key goes, and what this version does not know stays.
  const set = (key: string, value: string | number | undefined): void =>
    setConfig(({ [key]: _old, ...others }) =>
      value === undefined ? others : { ...others, [key]: value },
    )
  const done = (): void => {
    if (config !== widget.config) {
      edit({
        type: 'configure',
        widgetId: widget.id,
        config,
        // All the options, not a patch: what this sheet does not touch goes back as it was read.
        options: { look: widget.look, tap: widget.tap, visible: widget.visible },
      })
    }
    onClose()
  }
  const fields = (): ReactNode => {
    if (widget.widgetId === 'system') {
      return (
        <Field
          label={text('dashboardsApp.settings.show')}
          options={SYSTEM_VIEWS.map((id) => ({ id, label: text(`dashboardsApp.system.${id}`) }))}
          value={systemViewOf(config['view'])}
          onChange={(next) => set('view', next === 'system' ? undefined : next)}
        />
      )
    }
    const show = attentionShowOf(config['show'])
    const percent = batteryPercentOf(config['batteryPercent'])
    // A threshold set elsewhere that is none of the offered ones is shown, and kept.
    const percents = [...new Set([...BATTERY_CHOICES, ...(percent === undefined ? [] : [percent])])]
    return (
      <>
        <Field
          label={text('dashboardsApp.settings.show')}
          options={ATTENTION_SHOWS.map((id) => ({
            id,
            label: text(`dashboardsApp.attention.${id}`),
          }))}
          value={show}
          onChange={(next) => set('show', next === 'all' ? undefined : next)}
        />
        {showsBatteries(show) ? (
          <Field
            label={text('dashboardsApp.settings.batteryPercent')}
            options={[
              { id: USUAL, label: text('dashboardsApp.settings.asNotifications') },
              ...percents
                .sort((a, b) => a - b)
                .map((one) => ({ id: String(one), label: `${one}%` })),
            ]}
            value={percent === undefined ? USUAL : String(percent)}
            onChange={(next) => set('batteryPercent', next === USUAL ? undefined : Number(next))}
          />
        ) : null}
      </>
    )
  }
  return (
    <EditSheet
      title={text('dashboardsApp.edit.settings')}
      testID="settings-sheet"
      onClose={onClose}
      done={{ label: text('dashboardsApp.edit.done'), onPress: done }}
    >
      {fields()}
    </EditSheet>
  )
}
