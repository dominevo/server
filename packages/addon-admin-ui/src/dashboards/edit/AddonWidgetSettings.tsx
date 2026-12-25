/** The settings of a widget an addon brings: its device if it needs one, and the form it declares. */
import type { DashboardWidget } from '@dominevo/types/client'
import {
  ConfigFormBuilder,
  DeviceValuePicker,
  ErrorBox,
  FormField,
  type WidgetMetadataEntry,
} from '@dominevo/ui-library'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { ADMIN_FORM_PROPS } from '../../components/form-builder/admin-form-props'
import { type AddonSettings, asksFor, readAddonSettings } from '../widgets/addon-settings'
import { CellBoundary } from '../widgets/CellBoundary'
import { deviceKindsOf } from './device-kinds'
import { SettingsDialog } from './SettingsDialog'
import { type OptionTabsProps, useOptionTabs } from './use-option-tabs'
import type { WidgetContent } from './WidgetSettings'
import { withSetting } from './widget-options'

type WidgetConfig = DashboardWidget['config']

const ConfigSchema = z.record(z.string(), z.unknown())

/** What a dashboard stores is JSON: a value a field left undefined is not there. */
const asStored = (config: WidgetConfig): WidgetConfig =>
  ConfigSchema.parse(JSON.parse(JSON.stringify(config)))

function UnreadableNotice(): ReactNode {
  const { t } = useTranslation()
  return <ErrorBox variant="warning" message={t('dashboards.edit.settings.unreadable')} />
}

interface SchemaFormProps {
  readonly settings: AddonSettings
  readonly widgetId: string
  readonly config: WidgetConfig
  readonly onChange: (config: WidgetConfig) => void
}

function SchemaForm({ settings, widgetId, config, onChange }: SchemaFormProps): ReactNode {
  const reason = settings.status === 'unreadable' ? settings.reason : null
  useEffect(() => {
    if (reason === null) return
    // The browser console is the only log a page has.
    console.warn(`[dashboards] the settings of widget ${widgetId} cannot be read: ${reason}`)
  }, [reason, widgetId])
  if (settings.status === 'none') return null
  if (settings.status === 'unreadable') return <UnreadableNotice />
  return (
    <CellBoundary
      name={`settings of widget ${widgetId}`}
      drawnFrom={[settings.schema]}
      fallback={() => <UnreadableNotice />}
    >
      <ConfigFormBuilder
        {...ADMIN_FORM_PROPS}
        bare
        schema={settings.schema}
        values={config}
        onChange={onChange}
      />
    </CellBoundary>
  )
}

export interface AddonWidgetSettingsProps extends OptionTabsProps {
  readonly entry: WidgetMetadataEntry
  readonly name: string
  readonly onDone: (change: WidgetContent) => void
  readonly onClose: () => void
}

export function AddonWidgetSettings(props: AddonWidgetSettingsProps): ReactNode {
  const { widget, entry, name, editing, onDone, onClose } = props
  const { t } = useTranslation()
  const [config, setConfig] = useState(widget.config)
  const { title, options, unfinished, tabs } = useOptionTabs(props)
  const [deviceId, setDeviceId] = useState(widget.devices[0])
  const settings = useMemo(() => readAddonSettings(entry.configSchema), [entry.configSchema])

  // A name the addon asks for itself is one of its settings.
  const canName = !asksFor(settings, 'title')
  const needsDevice = entry.requires.deviceContext
  const deviceTypes = deviceKindsOf(entry)

  const submit = (): void => {
    const devices = deviceId === undefined ? [] : [deviceId, ...widget.devices.slice(1)]
    const named = canName ? withSetting(config, 'title', title.trim()) : config
    onDone({ config: asStored(named), devices, options })
  }

  const content = (
    <>
      {needsDevice && (
        <FormField label={t('dashboards.edit.settings.device')}>
          <DeviceValuePicker
            pick="device"
            clearable={false}
            value={deviceId === undefined ? null : { deviceId }}
            onChange={(next) => next !== null && setDeviceId(next.deviceId)}
            {...(deviceTypes && { fixedTypes: deviceTypes })}
          />
        </FormField>
      )}
      <SchemaForm
        settings={settings}
        widgetId={widget.widgetId}
        config={config}
        onChange={setConfig}
      />
    </>
  )
  return (
    <SettingsDialog
      name={name}
      onDone={submit}
      onClose={onClose}
      unfinished={unfinished}
      tabs={{
        ...((needsDevice || settings.status !== 'none') && { content }),
        // Its frame has a name and an icon to add; what it draws itself is the addon's.
        ...tabs({
          hideTitle: false,
          title: canName,
          icon: 'none',
          accent: false,
          device: editing.isAdmin && deviceId !== undefined,
        }),
      }}
    />
  )
}
