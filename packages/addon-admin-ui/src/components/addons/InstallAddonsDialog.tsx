/**
 * The Install window: search the registry and install a result, or upload a
 * package. A result opens the version / README / CHANGELOG dialog
 * (`InstallAddonDialog`) the page owns.
 */
import { useDeferredValue, useState, type ReactElement } from 'react'
import { Loader2, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  useAddonsSearchAvailable,
} from '@dominevo/ui-library'
import { NpmAddonRow } from '../../pages/system/CapabilityCatalog'
import { AddonUploadZone } from './AddonUploadZone'
import type { InstallAddonTarget } from './InstallAddonDialog'

export interface InstallAddonsDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly installing: boolean
  readonly onPick: (target: InstallAddonTarget) => void
  readonly onUploaded: () => void
}

export function InstallAddonsDialog({
  open,
  onOpenChange,
  installing,
  onPick,
  onUploaded,
}: InstallAddonsDialogProps): ReactElement {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const deferred = useDeferredValue(query)
  const { data: results, isFetching } = useAddonsSearchAvailable(
    { query: deferred || undefined },
    { enabled: open },
  )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent width="lg" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle>{t('addons.install.title', 'Install an addon')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <Input
            type="text"
            searchHotkey
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('admin.system.addons.searchAddonsOnNpm', 'Search addons on npm...')}
            aria-label={t('admin.system.addons.searchAddonsOnNpm2', 'Search addons on npm')}
            leftSlot={<Search className="h-3.5 w-3.5" aria-hidden />}
            rightSlot={isFetching ? <Loader2 className="h-3 w-3 animate-spin" /> : undefined}
          />
          {results !== undefined && results.length > 0 && (
            <div className="max-h-72 divide-y divide-border overflow-auto rounded-md border border-border">
              {results.map((addon) => (
                <NpmAddonRow
                  key={addon.name}
                  addon={addon}
                  installing={installing}
                  onInstall={(picked) =>
                    onPick({
                      name: picked.name,
                      version: picked.version,
                      description: picked.description,
                    })
                  }
                />
              ))}
            </div>
          )}
          <AddonUploadZone onUploadSuccess={onUploaded} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
