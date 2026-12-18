/**
 * The file the remote remembers (`RemoteEditorConfig.irLibraryFile`), read back from the
 * library: it feeds the suggestion for the selected key (the file's command for
 * that role, with Test and Use) and the "file in use" footer with Change. A file
 * that cannot be read just now is said so; it is never silently absent.
 */
import { type RemoteEditorConfig } from './remote-editor-config'
import type { IrLibraryCommandOut, IrLibraryFormat, RemoteBinding } from '@dominevo/types'
import { Badge, Button, useIrLibraryDescribe, useIrLibraryReadFile } from '@dominevo/ui-library'
import { Sparkles } from 'lucide-react'
import { type ReactNode, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { commandNameFor, draftBindingFor, libraryDraft, libraryMatches } from './ir-library-model'
import type { BindableRole } from './remote-config-model'
import { useLibraryTest } from './use-library-test'

export interface LibraryInUseProps {
  readonly config: RemoteEditorConfig
  readonly role: BindableRole
  readonly roles: readonly BindableRole[]
  /** Where the remembered file's codes are sent; null until a transmitter is picked. */
  readonly transmitterId: number | null
}

interface InUse {
  readonly status: 'none' | 'loading' | 'unknown' | 'ready'
  readonly name: string
  readonly path: string
  readonly commands: readonly IrLibraryCommandOut[]
  /** The source's file format; unknown until the source answered. */
  readonly format: IrLibraryFormat | null
}

function useInUse(config: RemoteEditorConfig): InUse {
  const ref = config.irLibraryFile
  const sources = useIrLibraryDescribe({}, { enabled: ref !== null })
  const source = sources.data?.find((s) => s.id === ref?.sourceId)
  const read = useIrLibraryReadFile(
    {
      sourceId: ref?.sourceId ?? '',
      addonId: source?.addonId ?? '',
      fileId: ref?.fileId ?? '',
    },
    { enabled: ref !== null && source?.status === 'ok' },
  )
  if (ref === null) return { status: 'none', name: '', path: '', commands: [], format: null }
  const fallback = ref.fileId.split('/').pop() ?? ref.fileId
  if (read.data?.status === 'ok') {
    return {
      status: 'ready',
      name: read.data.name,
      path: ref.fileId,
      commands: read.data.commands,
      format: source?.format ?? null,
    }
  }
  // Unknown only once something ANSWERED badly; an unanswered query is still loading.
  const answered =
    sources.data !== undefined &&
    (source === undefined ||
      source.status === 'failed' ||
      read.data?.status === 'failed' ||
      read.status === 'error')
  return {
    status: answered ? 'unknown' : 'loading',
    name: fallback,
    path: ref.fileId,
    commands: [],
    format: source?.format ?? null,
  }
}

export function LibrarySuggestion({
  config,
  role,
  transmitterId,
  onUse,
}: Omit<LibraryInUseProps, 'roles'> & {
  readonly onUse: (binding: RemoteBinding) => void
}): ReactNode {
  const { t } = useTranslation()
  const inUse = useInUse(config)
  const test = useLibraryTest()
  const ref = config.irLibraryFile
  const found = useMemo(() => {
    const format = inUse.format
    if (inUse.status !== 'ready' || ref === null || transmitterId === null || format === null) {
      return null
    }
    const draft = libraryDraft(format, inUse.commands, transmitterId)
    const binding = draftBindingFor(draft, role)
    if (binding === undefined) return null
    return { binding, name: commandNameFor(format, inUse.commands, role) }
  }, [inUse, ref, role, transmitterId])
  if (found === null) return null
  const result = test.results['suggestion']
  return (
    <section
      className="space-y-2 rounded border border-warning/40 bg-warning/10 p-3"
      data-testid="library-suggestion"
    >
      <p className="flex items-center gap-2 text-xs text-warning">
        <Sparkles className="h-4 w-4" aria-hidden />
        {t('remote.panel.suggested')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {t('remote.panel.suggestedLine', { name: found.name ?? inUse.name, file: inUse.name })}
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={test.pending !== null}
          onClick={() => test.run('suggestion', found.binding)}
          data-testid="library-suggestion-test"
        >
          {t('remote.library.test')}
        </Button>
        <Button size="sm" onClick={() => onUse(found.binding)} data-testid="library-suggestion-use">
          {t('remote.library.use')}
        </Button>
      </div>
      {result !== undefined && (
        <p role="status" className="text-xs text-foreground-muted">
          {result}
        </p>
      )}
    </section>
  )
}

export function LibraryFileInUse({
  config,
  roles,
  transmitterId,
  onChange,
}: Omit<LibraryInUseProps, 'role'> & { readonly onChange: () => void }): ReactNode {
  const { t } = useTranslation()
  const inUse = useInUse(config)
  const ref = config.irLibraryFile
  const bound = useMemo(() => {
    const format = inUse.format
    if (inUse.status !== 'ready' || ref === null || transmitterId === null || format === null) {
      return 0
    }
    const draft = libraryDraft(format, inUse.commands, transmitterId)
    return libraryMatches(draft, roles, config, false).filter(
      (m) => config.bindings[m.role] !== undefined,
    ).length
  }, [inUse, ref, roles, config, transmitterId])
  if (inUse.status === 'none') return null
  return (
    <div
      className="flex items-center gap-2 rounded border border-border bg-background px-3 py-2 text-xs"
      data-testid="library-in-use"
    >
      <span className="text-foreground-muted">{t('remote.panel.fileInUse')}</span>
      <span className="min-w-0 flex-1 truncate text-foreground">
        {inUse.status === 'ready'
          ? t('remote.panel.fileInUseSummary', {
              name: inUse.name,
              count: inUse.commands.length,
              bound,
            })
          : inUse.status === 'unknown'
            ? t('remote.panel.fileInUseUnknown', { name: inUse.name })
            : inUse.name}
      </span>
      {inUse.status === 'unknown' && (
        <Badge variant="warning">{t('remote.library.coverageUnknown')}</Badge>
      )}
      <Button size="sm" variant="ghost" onClick={onChange} data-testid="library-in-use-change">
        {t('commands.change')}
      </Button>
    </div>
  )
}
