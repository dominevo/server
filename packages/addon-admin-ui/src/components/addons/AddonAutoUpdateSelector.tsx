/**
 * The per-addon auto-update override (inherit the hub's channel, or off /
 * latest / beta for this addon). A local draft with one Save (planning#675).
 */
import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  Button,
  Select,
  useAddonsGetAddonAutoUpdate,
  useAddonsSetAddonAutoUpdate,
} from '@dominevo/ui-library'

const OVERRIDE_CHANNELS = ['inherit', 'off', 'latest', 'beta'] as const
type OverrideChannel = (typeof OVERRIDE_CHANNELS)[number]

function isOverrideChannel(value: string): value is OverrideChannel {
  return OVERRIDE_CHANNELS.some((channel) => channel === value)
}

export function AddonAutoUpdateSelector({ addonId }: { readonly addonId: string }): ReactElement {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: saved = 'inherit' } = useAddonsGetAddonAutoUpdate({ addonId })
  const [draft, setDraft] = useState<OverrideChannel | null>(null)
  const mutation = useAddonsSetAddonAutoUpdate({
    onSuccess: () => {
      setDraft(null)
      queryClient.invalidateQueries({ queryKey: [['addons', 'getAddonAutoUpdate']] })
    },
  })
  const shown = draft ?? saved
  const changed = draft !== null && draft !== saved
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        wrapperClassName="inline-block w-auto"
        aria-label={t('addons.addonCard.autoUpdate', 'Auto-Update')}
        value={shown}
        disabled={mutation.isPending}
        onChange={(event) => {
          const next = event.target.value
          if (isOverrideChannel(next)) setDraft(next)
        }}
      >
        <option value="inherit">{t('addons.autoUpdate.inherit', 'Use the hub setting')}</option>
        <option value="off">{t('addons.autoUpdate.off', 'Off')}</option>
        <option value="latest">{t('addons.autoUpdate.latest', 'Latest releases')}</option>
        <option value="beta">{t('addons.autoUpdate.beta', 'Beta releases')}</option>
      </Select>
      {changed && (
        <>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate({ addonId, channel: shown })}
          >
            {t('common.save', 'Save')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => setDraft(null)}
          >
            {t('common.discard', 'Discard')}
          </Button>
        </>
      )}
    </div>
  )
}
