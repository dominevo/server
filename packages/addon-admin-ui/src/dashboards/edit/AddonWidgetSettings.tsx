/** The settings of a widget an addon brings: its device if it needs one, and the form it declares. */
import type { DashboardWidget } from '@dominevo/types/client'
import {
  Button,
  ConfigFormBuilder,
  DeviceValuePicker,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  FormField,
  type WidgetMetadataEntry,
} from '@dominevo/ui-library'
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { ADMIN_FORM_PROPS } from '../../components/form-builder/admin-form-props'
import { type AddonSettings, readAddonSettings } from '../widgets/addon-settings'
import { CellBoundary } from '../widgets/CellBoundary'
import type { WidgetContent } from './WidgetSettings'

type WidgetConfig = DashboardWidget['config']

const ConfigSchema = z.record(z.string(), z.unknown())

/** What a dashboard stores is JSON: a value a field left undefined is not there. */
const asStored = (config: WidgetConfig): WidgetConfig =>
  ConfigSchema.parse(JSON.parse(JSON.stringify(config)))

/** Whether there is anything to set, or to say about it. */
export const hasAddonSettings = (entry: WidgetMetadataEntry): boolean =>
  entry.requires.deviceContext || readAddonSettings(entry.configSchema).status !== 'none'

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

export interface AddonWidgetSettingsProps {
  readonly widget: DashboardWidget
  readonly entry: WidgetMetadataEntry
  readonly name: string
  readonly onDone: (change: WidgetContent) => void
  readonly onClose: () => void
}

export function AddonWidgetSettings(props: AddonWidgetSettingsProps): ReactNode {
  const { widget, entry, name, onDone, onClose } = props
  const { t } = useTranslation()
  const [config, setConfig] = useState(widget.config)
  const [deviceId, setDeviceId] = useState(widget.devices[0])
  const settings = useMemo(() => readAddonSettings(entry.configSchema), [entry.configSchema])

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const devices = deviceId === undefined ? [] : [deviceId, ...widget.devices.slice(1)]
    onDone({ config: asStored(config), devices })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="sm" placement="sheet-on-mobile">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t('dashboards.edit.settings.title', { name })}</DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            {entry.requires.deviceContext && (
              <FormField label={t('dashboards.edit.settings.device')}>
                <DeviceValuePicker
                  pick="device"
                  clearable={false}
                  value={deviceId === undefined ? null : { deviceId }}
                  onChange={(next) => next !== null && setDeviceId(next.deviceId)}
                />
              </FormField>
            )}
            <SchemaForm
              settings={settings}
              widgetId={widget.widgetId}
              config={config}
              onChange={setConfig}
            />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('dashboards.edit.cancel')}
            </Button>
            <Button type="submit">{t('dashboards.edit.done')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
