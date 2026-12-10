/**
 * The control behind a `type: 'node-path'` settings field: the chosen folder(s) as text, and a
 * "Browse…" dialog over the {@link PathBrowserView} when the host supplies a source for the node.
 * Without a source it is plain text entry. The value keeps the shape the addon already reads: a
 * string, a `string[]`, or one path per line.
 */
import type { ConfigNodePathField } from '@dominevo/types'
import { Trash2 } from 'lucide-react'
import { type JSX, useMemo, useState } from 'react'
import { useNodePathSourceFor } from '../contexts/node-path-source'
import { useUiText } from '../contexts/ui-text'
import {
  appendPath,
  decodePathList,
  encodePathList,
  type PathListStorage,
  removePathAt,
  visiblePathRows,
} from '../headless/path-browser-model'
import { Button } from '../primitives/button'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../primitives/dialog'
import { IconButton } from '../primitives/icon-button'
import { Input } from '../primitives/input'
import { Textarea } from '../primitives/textarea'
import { PathBrowserView } from './path-browser-view'

export interface ConfigNodePathFieldControlProps {
  readonly field: ConfigNodePathField
  readonly value: unknown
  /** The node whose disk is browsed, resolved by the form from `field.node`. */
  readonly nodeId: string
  readonly disabled?: boolean
  readonly onChange: (value: unknown) => void
}

function storageOf(field: ConfigNodePathField): PathListStorage {
  return field.listStorage ?? 'array'
}

export function ConfigNodePathFieldControl({
  field,
  value,
  nodeId,
  disabled,
  onChange,
}: ConfigNodePathFieldControlProps): JSX.Element {
  const t = useUiText()
  const sourceFor = useNodePathSourceFor()
  const source = useMemo(() => sourceFor?.(nodeId) ?? null, [sourceFor, nodeId])
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState('')
  const storage = storageOf(field)
  const stored = field.list ? decodePathList(value, storage) : []
  const rows = visiblePathRows(stored)
  const single = typeof value === 'string' ? value : ''

  if (source === null) {
    // No host source: text entry, in the shape the stored value has.
    return field.list ? (
      <Textarea
        value={storage === 'lines' && typeof value === 'string' ? value : stored.join('\n')}
        onChange={(e) => onChange(encodePathList(e.target.value.split('\n'), storage))}
        disabled={disabled}
        rows={3}
        placeholder={t('uiLibrary.nodePath.linesHint', 'One absolute path per line')}
        className="font-mono text-caption"
      />
    ) : (
      <Input
        value={single}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder={t('uiLibrary.pathBrowser.placeholder', '/absolute/path')}
        className="w-full font-mono"
      />
    )
  }

  const openBrowser = (): void => {
    setPicked(field.list ? '' : single)
    setOpen(true)
  }
  const confirm = (): void => {
    const path = picked.trim()
    if (path !== '') onChange(field.list ? encodePathList(appendPath(stored, path), storage) : path)
    setOpen(false)
  }

  return (
    <div className="space-y-2">
      {field.list ? (
        <ul className="space-y-1">
          {rows.map((row, index) => (
            <li
              key={`${index}:${row}`}
              className="flex items-center gap-2 rounded-md border border-border bg-surface px-2 py-1"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-caption">{row}</span>
              <IconButton
                variant="ghost"
                size="sm"
                icon={Trash2}
                aria-label={t('uiLibrary.nodePath.remove', 'Remove {{path}}', { path: row })}
                disabled={disabled}
                onClick={() => onChange(encodePathList(removePathAt(stored, index), storage))}
              />
            </li>
          ))}
        </ul>
      ) : (
        <Input
          value={single}
          readOnly
          disabled={disabled}
          placeholder={t('uiLibrary.nodePath.none', 'No folder chosen')}
          className="w-full font-mono"
        />
      )}
      <Button variant="outline" size="sm" disabled={disabled} onClick={openBrowser}>
        {field.list
          ? t('uiLibrary.nodePath.add', 'Add folder…')
          : t('uiLibrary.nodePath.browse', 'Browse…')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent width="lg" placement="sheet-on-mobile" scroll="body">
          <DialogHeader>
            <DialogTitle>{t('uiLibrary.nodePath.title', 'Choose a folder')}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <PathBrowserView
              source={source}
              value={field.list ? '' : single}
              onChange={setPicked}
              allowCreate={field.allowCreate ?? false}
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t('uiLibrary.nodePath.cancel', 'Cancel')}
            </Button>
            <Button onClick={confirm} disabled={picked.trim() === ''}>
              {t('uiLibrary.nodePath.select', 'Select')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
