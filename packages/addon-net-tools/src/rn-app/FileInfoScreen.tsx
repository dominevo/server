/**
 * FileInfoScreen — what one listing row is: name, full path, kind, size, modified time and the permissions
 * when the listing carried them. A folder also shows how many items it holds, from ONE extra list of that
 * folder fetched when this screen opens (never while browsing). A refused count names its reason.
 */
import React, { useEffect, useState } from 'react'
import { fileInfoOf, folderCountOf, type FolderCount } from '../shared/file-view.js'
import { Block, Fact, PushedFrame } from './NetUi.js'
import type { Translate } from './i18n/index.js'
import { useNetActions } from './net-api.js'
import { errorText, formatSize, formatWhen, refusalKey, type FileRow } from './net-model.js'
import { useNetLanguage, useNetT } from './use-net-t.js'

export function FileInfoScreen({
  row,
  dir,
  hostId,
  shareId,
  subtitle,
  belowBar,
  onClose,
}: {
  readonly row: FileRow
  /** The folder the row sits in, share-relative. */
  readonly dir: string
  readonly hostId: string
  readonly shareId: string
  readonly subtitle: string
  readonly belowBar?: React.ReactNode
  readonly onClose: () => void
}): React.JSX.Element {
  const t = useNetT()
  const language = useNetLanguage()
  const actions = useNetActions()
  const info = fileInfoOf(row, dir)
  const [count, setCount] = useState<FolderCount>({ state: 'counting' })

  useEffect(() => {
    if (row.kind !== 'folder') return
    let live = true
    setCount({ state: 'counting' })
    actions.listFolder(hostId, shareId, info.path.replace(/^\//, '')).then(
      (result) => {
        if (live) setCount(folderCountOf(result))
      },
      (err: unknown) => {
        if (live) setCount({ state: 'refused', reason: errorText(err) })
      },
    )
    return () => {
      live = false
    }
  }, [actions, hostId, shareId, info.path, row.kind])

  const unknown = t('net.file.infoUnknown')
  return (
    <PushedFrame
      title={info.name}
      subtitle={subtitle}
      belowBar={belowBar}
      onClose={onClose}
      testID="net-file-info"
    >
      <Block title={t('net.file.info')}>
        <Fact label={t('net.file.infoPath')} value={info.path} />
        <Fact label={t('net.file.infoKind')} value={t(`net.file.kind.${info.kind}`)} />
        {row.kind === 'folder' ? (
          <Fact label={t('net.file.infoItems')} value={countText(count, t)} />
        ) : (
          <Fact label={t('net.file.infoSize')} value={formatSize(info.size) ?? unknown} />
        )}
        <Fact
          label={t('net.file.infoModified')}
          value={formatWhen(info.modifiedAt, language) ?? unknown}
        />
        <Fact label={t('net.file.infoPermissions')} value={info.permissions ?? unknown} />
      </Block>
    </PushedFrame>
  )
}

function countText(count: FolderCount, t: Translate): string {
  if (count.state === 'counting') return t('net.file.infoCounting')
  if (count.state === 'counted') return t('net.file.items', { count: count.items })
  return t('net.file.infoCountFailed', { reason: t(refusalKey(count.reason)) })
}
