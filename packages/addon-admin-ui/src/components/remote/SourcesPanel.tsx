/**
 * The Sources section of the Remote editor (planning#460): the list a media
 * player's source picker offers, declared by the operator — a button is never a
 * source on its own. Edits go through the pure model; nothing is saved here.
 */
import { type RemoteEditorConfig } from './remote-editor-config'
import type { RemoteSource } from '@dominevo/types'
import { REMOTE_STEP_DELAY_MAX_MS, REMOTE_STEP_DELAY_MIN_MS } from '@dominevo/types'
import {
  Badge,
  Button,
  type DataColumn,
  DataTable,
  EmptyState,
  FormField,
  IconButton,
  Input,
  DurationInput,
} from '@dominevo/ui-library'
import { ArrowDown, ArrowUp, ListVideo, Pencil, Plus, Trash2 } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { sourcesByKind } from './media-commands-model'
import { deleteSource, moveSource, setStepDelay, sourceIssues } from './remote-config-model'
import { SourceDialog } from './SourceDialog'
import { issueText } from './source-text'

export interface SourcesPanelProps {
  readonly config: RemoteEditorConfig
  readonly onChange: (update: (prev: RemoteEditorConfig) => RemoteEditorConfig) => void
}

/** One line on what a source IS: its number, or the action it runs. */
function SourceDetail({ source }: { readonly source: RemoteSource }): ReactNode {
  if (source.binding === undefined) return source.number ?? ''
  return `${source.binding.action.cap}.${source.binding.action.method}`
}

type Editing = { readonly source: RemoteSource | null } | null

export function SourcesPanel({ config, onChange }: SourcesPanelProps): ReactNode {
  const { t } = useTranslation()
  const [editing, setEditing] = useState<Editing>(null)
  const issues = useMemo(() => sourceIssues(config), [config])

  const columnsOf = (group: readonly RemoteSource[]): readonly DataColumn<RemoteSource>[] => [
    {
      mobile: 'primary',
      key: 'name',
      header: t('remote.sources.col.name'),
      nowrap: false,
      render: (s) => (
        <div className="space-y-1">
          <span className="font-medium text-foreground">{s.name}</span>
        </div>
      ),
    },
    {
      mobile: 'detail',
      key: 'detail',
      header: t('remote.sources.col.detail'),
      nowrap: false,
      render: (s) => (
        <div className="space-y-0.5">
          <span className="text-foreground-muted">
            <SourceDetail source={s} />
          </span>
          {(issues.bySource.get(config.sources.indexOf(s)) ?? []).map((issue) => (
            <p key={`${issue.field}:${issue.message}`} role="alert" className="text-xs text-danger">
              {issueText(issue, t)}
            </p>
          ))}
        </div>
      ),
    },
    {
      mobile: 'keep',
      key: 'actions',
      header: t('remote.sources.col.actions'),
      align: 'right',
      render: (s, index) => (
        <div className="flex justify-end gap-0.5">
          <IconButton
            icon={ArrowUp}
            size="sm"
            variant="ghost"
            aria-label={t('remote.sources.moveUp')}
            disabled={index === 0}
            onClick={() => onChange((prev) => moveSource(prev, s.id, -1))}
          />
          <IconButton
            icon={ArrowDown}
            size="sm"
            variant="ghost"
            aria-label={t('remote.sources.moveDown')}
            disabled={index === group.length - 1}
            onClick={() => onChange((prev) => moveSource(prev, s.id, 1))}
          />
          <IconButton
            icon={Pencil}
            size="sm"
            variant="ghost"
            aria-label={t('remote.sources.edit')}
            onClick={() => setEditing({ source: s })}
          />
          <IconButton
            icon={Trash2}
            size="sm"
            variant="ghost"
            aria-label={t('remote.sources.delete')}
            onClick={() => onChange((prev) => deleteSource(prev, s.id))}
          />
        </div>
      ),
    },
  ]

  return (
    <section className="space-y-3" data-testid="remote-sources">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium text-foreground">{t('remote.sources.title')}</h3>
          <p className="text-xs text-foreground-muted">{t('remote.sources.hint')}</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          onClick={() => setEditing({ source: null })}
          data-testid="source-add"
        >
          <Plus className="mr-1 h-3 w-3" aria-hidden />
          {t('remote.sources.add')}
        </Button>
      </div>
      {config.sources.length === 0 ? (
        <EmptyState icon={ListVideo} title={t('remote.sources.empty')} />
      ) : (
        <div className="space-y-3">
          {sourcesByKind(config.sources).map((group) => (
            <div key={group.kind} className="space-y-1" data-testid={`sources-${group.kind}`}>
              <h4 className="flex items-center gap-2 text-xs font-semibold uppercase text-foreground-muted">
                {t(`remote.sources.kind.${group.kind}`)}
                <Badge variant="neutral" size="sm">
                  {group.sources.length}
                </Badge>
              </h4>
              <DataTable
                columns={columnsOf(group.sources)}
                rows={group.sources}
                rowKey={(s) => s.id}
                minWidthPx={320}
              />
            </div>
          ))}
        </div>
      )}
      {(config.refusedSources ?? []).length > 0 && (
        <div role="alert" className="space-y-1" data-testid="remote-refused-sources">
          <p className="text-xs font-medium text-danger">{t('remote.sources.refusedTitle')}</p>
          {(config.refusedSources ?? []).map((refused) => (
            <p key={refused.index} className="text-xs text-foreground-muted">
              {t('remote.sources.refusedRow', {
                name: refused.name ?? refused.id ?? `#${refused.index + 1}`,
                reason: refused.reason,
              })}
            </p>
          ))}
        </div>
      )}
      <FormField
        label={t('remote.sources.stepDelay')}
        description={t('remote.sources.stepDelayHint')}
        error={
          issues.stepDelay === null
            ? undefined
            : t('remote.sources.error.stepDelay', {
                min: REMOTE_STEP_DELAY_MIN_MS,
                max: REMOTE_STEP_DELAY_MAX_MS,
              })
        }
      >
        <DurationInput
          aria-label={t('remote.sources.stepDelay')}
          value={Number.isNaN(config.stepDelayMs) ? 0 : config.stepDelayMs / 1000}
          fractional
          min={REMOTE_STEP_DELAY_MIN_MS / 1000}
          max={REMOTE_STEP_DELAY_MAX_MS / 1000}
          testIdPrefix="source-step-delay"
          onChange={(seconds) => onChange((prev) => setStepDelay(prev, Math.round(seconds * 1000)))}
        />
      </FormField>
      {editing !== null && (
        <SourceDialog
          key={editing.source?.id ?? 'new'}
          config={config}
          source={editing.source}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            onChange(() => next)
            setEditing(null)
          }}
        />
      )}
    </section>
  )
}
