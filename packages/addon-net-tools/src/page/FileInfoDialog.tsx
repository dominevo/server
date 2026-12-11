import type { NetFileEntry } from '@dominevo/types'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  KeyValueList,
} from '@dominevo/ui-library'
import { type JSX, useEffect, useState } from 'react'
import { useT } from '../i18n/index.js'
import { fileInfoOf, folderCountOf, type FolderCount } from '../shared/file-view'
import { formatSize, formatWhen } from './lib/format'
import { messageOf, refusalText } from './lib/refusals'
import type { FilesPanelProps } from './FilesPanel'

export interface FileInfoDialogProps {
  readonly entry: NetFileEntry
  /** The folder the entry sits in, share-relative. */
  readonly dir: string
  readonly trpc: FilesPanelProps['trpc']
  readonly hostId: string
  readonly shareId: string
  readonly onClose: () => void
}

/**
 * What one listing row is: name, full path, kind, size, modified time and the permissions when the
 * listing carried them. A folder also shows its item count, from ONE extra list of that folder made when
 * the dialog opens (never while browsing); a refused count names its reason instead of showing 0.
 */
export function FileInfoDialog({
  entry,
  dir,
  trpc,
  hostId,
  shareId,
  onClose,
}: FileInfoDialogProps): JSX.Element {
  const { t, lang } = useT()
  const info = fileInfoOf(entry, dir)
  const [count, setCount] = useState<FolderCount>({ state: 'counting' })

  useEffect(() => {
    if (entry.kind !== 'folder') return
    let live = true
    setCount({ state: 'counting' })
    trpc.netFiles.list
      .mutate({ hostId, shareId, path: info.path.replace(/^\//, '') })
      .then((result) => {
        if (live) setCount(folderCountOf(result))
      })
      .catch((error: unknown) => {
        if (live) setCount({ state: 'refused', reason: messageOf(error) })
      })
    return () => {
      live = false
    }
  }, [trpc, hostId, shareId, info.path, entry.kind])

  const unknown = t('files.infoUnknown')
  const itemsText =
    count.state === 'counting'
      ? t('files.infoCounting')
      : count.state === 'counted'
        ? t('files.items', { count: count.items })
        : t('files.infoCountFailed', { reason: refusalText(t, count.reason) })

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent width="md" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle>{t('files.infoTitle', { name: info.name })}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <KeyValueList
            items={[
              { key: t('files.infoPath'), value: <span className="break-all">{info.path}</span> },
              { key: t('files.infoKind'), value: t(`files.kind.${info.kind}`) },
              entry.kind === 'folder'
                ? { key: t('files.infoItems'), value: itemsText }
                : { key: t('files.infoSize'), value: formatSize(info.size) ?? unknown },
              {
                key: t('files.infoModified'),
                value: formatWhen(info.modifiedAt, lang) ?? unknown,
              },
              {
                key: t('files.infoPermissions'),
                value: <span className="font-mono">{info.permissions ?? unknown}</span>,
              },
            ]}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
