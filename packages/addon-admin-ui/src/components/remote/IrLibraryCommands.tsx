/**
 * Step two: the commands of one library file. The command the file offers for
 * the selected key comes first, then every command with the key that already
 * sends the same code. "Use" binds a command to the key; "Bind all matching
 * keys" fills every free key the file serves, the way a whole-file import
 * would. Nothing is written here: the dialog's draft takes the bindings and its
 * Keep / the tab's Save writes them.
 */
import { type RemoteEditorConfig } from './remote-editor-config'
import type {
  IrLibraryCommandOut,
  IrLibraryFileRef,
  RemoteBinding,
  SmartIrDraft,
} from '@dominevo/types'
import {
  Button,
  Checkbox,
  DataTable,
  ErrorBox,
  Input,
  TABLE_SCROLL_MAX_H,
  useIrLibraryReadFile,
} from '@dominevo/ui-library'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { summarizeBinding } from './binding-summary'
import type { LibraryFile } from './IrLibraryFiles'
import {
  bindAllDraft,
  bindingOfLibraryCommand,
  boundRoleOf,
  commandNameFor,
  draftBindingFor,
  libraryDraft,
  type LibraryMatch,
  libraryMatches,
  skippedOf,
} from './ir-library-model'
import { libraryErrorText } from './ir-library-text'
import type { BindableRole } from './remote-config-model'
import { useLibraryTest } from './use-library-test'

export interface IrLibraryCommandsProps {
  readonly target: LibraryFile
  /** The key the code is for. */
  readonly role: BindableRole
  readonly roleLabel: string
  readonly roles: readonly BindableRole[]
  readonly roleLabelOf: (role: string) => string
  readonly config: RemoteEditorConfig
  readonly transmitterId: number
  readonly onUse: (match: LibraryMatch, remember: IrLibraryFileRef | null) => void
  readonly onBindAll: (draft: SmartIrDraft, remember: IrLibraryFileRef | null) => void
}

interface Row {
  readonly command: IrLibraryCommandOut
  readonly binding: RemoteBinding | undefined
}

function CommandActions({
  row,
  test,
  onUse,
}: {
  readonly row: Row
  readonly test: ReturnType<typeof useLibraryTest>
  readonly onUse: (binding: RemoteBinding) => void
}): ReactNode {
  const { t } = useTranslation()
  const { binding } = row
  return (
    <span className="flex justify-end gap-1">
      <Button
        size="sm"
        variant="outline"
        disabled={test.pending !== null}
        onClick={() =>
          binding === undefined
            ? test.say(row.command.name, t('remote.library.unusable'))
            : test.run(row.command.name, binding)
        }
        data-testid={`library-test-${row.command.name}`}
      >
        {t('remote.library.test')}
      </Button>
      <Button
        size="sm"
        variant="outline"
        onClick={() =>
          binding === undefined
            ? test.say(row.command.name, t('remote.library.unusable'))
            : onUse(binding)
        }
        data-testid={`library-use-${row.command.name}`}
      >
        {t('remote.library.use')}
      </Button>
    </span>
  )
}

export function IrLibraryCommands({
  target,
  role,
  roleLabel,
  roles,
  roleLabelOf,
  config,
  transmitterId,
  onUse,
  onBindAll,
}: IrLibraryCommandsProps): ReactNode {
  const { t } = useTranslation()
  const { source, file } = target
  const read = useIrLibraryReadFile({
    sourceId: source.id,
    addonId: source.addonId,
    fileId: file.fileId,
  })
  const test = useLibraryTest()
  const [filter, setFilter] = useState('')
  const [remember, setRemember] = useState(true)
  const { format } = source
  const commands = useMemo(
    () => (read.data?.status === 'ok' ? read.data.commands : []),
    [read.data],
  )
  const draft = useMemo(
    () => libraryDraft(format, commands, transmitterId),
    [format, commands, transmitterId],
  )
  const rows = useMemo<readonly Row[]>(
    () =>
      commands.map((command) => ({
        command,
        binding: bindingOfLibraryCommand(command, transmitterId),
      })),
    [commands, transmitterId],
  )
  const ref: IrLibraryFileRef | null = remember
    ? { sourceId: source.id, fileId: file.fileId }
    : null

  if (read.data?.status === 'failed') {
    return (
      <ErrorBox
        title={t('remote.library.unreadable')}
        message={libraryErrorText(t, read.data.error)}
        onRetry={() => void read.refetch()}
      />
    )
  }
  if (read.status === 'error') {
    return (
      <ErrorBox
        title={t('remote.library.unreadable')}
        message={read.error?.message ?? ''}
        onRetry={() => void read.refetch()}
      />
    )
  }
  if (read.data === undefined) {
    return (
      <p role="status" className="text-xs text-foreground-subtle">
        {t('remote.library.loading')}
      </p>
    )
  }

  const suggestion = draftBindingFor(draft, role)
  const suggestedName = commandNameFor(format, commands, role)
  const all = bindAllDraft(draft, roles, config)
  const free = libraryMatches(draft, roles, config, true)
  const added = all.customButtons.length
  const skipped = skippedOf(read.data.skipped, draft)
  const needle = filter.trim().toLowerCase()
  const shown =
    needle === '' ? rows : rows.filter((r) => r.command.name.toLowerCase().includes(needle))
  const bindToKey = (binding: RemoteBinding): void => onUse({ role: role.role, binding }, ref)
  const suggestionTest = test.results['suggestion']

  return (
    <div className="space-y-3" data-testid="library-commands">
      <Input
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder={t('remote.library.filter')}
        aria-label={t('remote.library.filter')}
        data-testid="library-filter"
      />
      {suggestion !== undefined && (
        <section className="space-y-1" data-testid="library-suggested">
          <h4 className="text-xs text-warning">
            {t('remote.library.suggestedFor', { name: roleLabel })}
          </h4>
          <div className="flex flex-wrap items-center gap-2 rounded border border-warning/50 bg-warning/10 p-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">
                {suggestedName ?? roleLabel}
              </p>
              <p className="text-xs text-foreground-muted">
                {t('remote.panel.codeRaw', {
                  count: summarizeBinding(suggestion.action).timings ?? 0,
                })}
              </p>
            </div>
            {suggestionTest !== undefined && (
              <p role="status" className="text-xs text-foreground-muted">
                {suggestionTest}
              </p>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={test.pending !== null}
              onClick={() => test.run('suggestion', suggestion)}
              data-testid="library-suggested-test"
            >
              {suggestionTest === undefined
                ? t('remote.library.test')
                : t('remote.library.testAgain')}
            </Button>
            <Button
              size="sm"
              onClick={() => bindToKey(suggestion)}
              data-testid="library-suggested-use"
            >
              {t('remote.library.useForKey')}
            </Button>
          </div>
        </section>
      )}
      <h4 className="text-xs text-foreground-muted">{t('remote.library.allCommands')}</h4>
      <DataTable
        rows={shown}
        rowKey={(r) => r.command.name}
        maxBodyHeight={TABLE_SCROLL_MAX_H}
        emptyMessage={t('remote.library.noCommands')}
        columns={[
          {
            key: 'command',
            header: t('remote.library.colCommand'),
            mobile: 'primary',
            nowrap: false,
            render: (r) => (
              <span className="block min-w-0">
                <span className="block truncate text-sm text-foreground">{r.command.name}</span>
                {test.results[r.command.name] !== undefined && (
                  <span role="status" className="block text-caption text-foreground-muted">
                    {test.results[r.command.name]}
                  </span>
                )}
              </span>
            ),
          },
          {
            key: 'code',
            header: t('remote.library.colCode'),
            mobile: 'detail',
            render: (r) =>
              r.binding === undefined
                ? '—'
                : t('remote.panel.codeRaw', {
                    count: summarizeBinding(r.binding.action).timings ?? 0,
                  }),
          },
          {
            key: 'bound',
            header: t('remote.library.colBoundTo'),
            mobile: 'detail',
            render: (r) => {
              const bound = r.binding === undefined ? null : boundRoleOf(config, r.binding)
              return bound === null ? '—' : roleLabelOf(bound)
            },
          },
          {
            key: 'actions',
            header: '',
            mobile: 'keep',
            align: 'right',
            render: (r) => <CommandActions row={r} test={test} onUse={bindToKey} />,
          },
        ]}
      />
      {skipped.length > 0 && (
        <section className="space-y-1" data-testid="library-skipped">
          <h4 className="text-xs text-foreground-muted">
            {t('remote.library.skipped', { count: skipped.length })}
          </h4>
          <ul className="space-y-0.5 text-caption text-foreground-muted">
            {skipped.map((s) => (
              <li key={s.name}>
                {t('remote.library.skippedLine', { name: s.name, reason: s.reason })}
              </li>
            ))}
          </ul>
        </section>
      )}
      {added > 0 && (
        <p className="text-xs text-foreground-muted" data-testid="library-adds">
          {t('remote.library.bindAllAdds', { count: added })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-xs text-foreground-muted">
          <Checkbox
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            data-testid="library-remember"
          />
          {t('remote.library.remember')}
        </label>
        <span className="flex-1" />
        <Button
          size="sm"
          variant="outline"
          disabled={free.length === 0 && added === 0}
          onClick={() => onBindAll(all, ref)}
          data-testid="library-bind-all"
        >
          {t('remote.library.bindAll', { count: free.length })}
        </Button>
      </div>
    </div>
  )
}
