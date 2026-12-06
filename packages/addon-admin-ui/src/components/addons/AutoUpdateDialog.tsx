/**
 * The hub's auto-update settings in one window: the channel that is applied
 * on its own, and how often the registry is asked whether an update exists.
 * The two are ONE draft with ONE Save (planning#675); Cancel drops the draft.
 */
import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  useAddonsApplyAutoUpdateToAll,
  useAddonsGetAutoUpdateSettings,
  useAddonsSetAutoUpdateSettings,
} from '@dominevo/ui-library'

const CHANNELS = ['off', 'latest', 'beta'] as const
type Channel = (typeof CHANNELS)[number]

function isChannel(value: string): value is Channel {
  return CHANNELS.some((channel) => channel === value)
}

const DEFAULT_CHECK_SECONDS = 21600

const INTERVAL_CHOICES: readonly { readonly seconds: number; readonly label: string }[] = [
  { seconds: 900, label: '15m' },
  { seconds: 3600, label: '1h' },
  { seconds: 21600, label: '6h' },
  { seconds: 43200, label: '12h' },
  { seconds: 86400, label: '24h' },
]

export interface AutoUpdateDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}

export function AutoUpdateDialog({ open, onOpenChange }: AutoUpdateDialogProps): ReactElement {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: settings } = useAddonsGetAutoUpdateSettings(undefined)
  const refresh = (): void => {
    queryClient.invalidateQueries({ queryKey: [['addons', 'getAutoUpdateSettings']] })
  }
  const applyChannel = useAddonsApplyAutoUpdateToAll({ onSuccess: refresh })
  const setCheckInterval = useAddonsSetAutoUpdateSettings({ onSuccess: refresh })

  const [channelDraft, setChannelDraft] = useState<Channel | null>(null)
  const [intervalDraft, setCheckIntervalDraft] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const channel = channelDraft ?? settings?.channel
  const interval = intervalDraft ?? settings?.updateCheckIntervalSeconds ?? DEFAULT_CHECK_SECONDS
  const channelChanged = channelDraft !== null && channelDraft !== settings?.channel
  const intervalChanged =
    intervalDraft !== null && intervalDraft !== settings?.updateCheckIntervalSeconds
  const saving = applyChannel.isPending || setCheckInterval.isPending

  const close = (): void => {
    setChannelDraft(null)
    setCheckIntervalDraft(null)
    setError(null)
    onOpenChange(false)
  }

  const save = (): void => {
    if (settings === undefined) return
    const next = channelDraft ?? settings.channel
    setError(null)
    void (async () => {
      if (channelChanged) await applyChannel.mutateAsync({ channel: next })
      if (intervalChanged) {
        await setCheckInterval.mutateAsync({ channel: next, updateCheckIntervalSeconds: interval })
      }
      close()
    })().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent width="sm" placement="sheet-on-mobile">
        <DialogHeader>
          <DialogTitle>{t('addons.autoUpdate.title', 'Auto-updates')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-foreground">
              {t('addons.autoUpdate.channel', 'Install updates automatically')}
            </span>
            <Select
              value={channel ?? ''}
              disabled={settings === undefined || saving}
              onChange={(event) => {
                const next = event.target.value
                if (isChannel(next)) setChannelDraft(next)
              }}
            >
              <option value="off">{t('addons.autoUpdate.off', 'Off')}</option>
              <option value="latest">{t('addons.autoUpdate.latest', 'Latest releases')}</option>
              <option value="beta">{t('addons.autoUpdate.beta', 'Beta releases')}</option>
            </Select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-foreground">
              {t('admin.system.addons.checkEvery', 'Check every:')}
            </span>
            <Select
              value={interval}
              disabled={settings === undefined || saving}
              onChange={(event) => setCheckIntervalDraft(Number(event.target.value))}
            >
              {INTERVAL_CHOICES.map((choice) => (
                <option key={choice.seconds} value={choice.seconds}>
                  {choice.label}
                </option>
              ))}
            </Select>
            <span className="block text-caption text-foreground-subtle">
              {t(
                'addons.autoUpdate.checkHint',
                'The check runs even when updates are not installed automatically, so you are told when one is available.',
              )}
            </span>
          </label>
          {error !== null && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={close} disabled={saving}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            onClick={save}
            disabled={saving || (!channelChanged && !intervalChanged)}
          >
            {t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
