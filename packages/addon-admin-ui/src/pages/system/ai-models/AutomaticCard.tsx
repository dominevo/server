/** Which model answers when a person chose none: the hub's chat list, and what follows it. */
import {
  Button,
  DataTable,
  ErrorBox,
  SECTION_BODY,
  SectionCard,
  Skeleton,
} from '@dominevo/ui-library'
import type { DataColumn } from '@dominevo/ui-library'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { askedFor, chatListOf } from './model-facts'
import type { AiModel, ModelAbility, PageAbility } from './model-facts'
import { abilityLabel, TAP } from './model-parts'
import type { PolicyRead } from './use-ai-policy'

export interface AutomaticCardProps {
  readonly read: PolicyRead
  /** `null` = not read: their names are not known, and none is said to be gone. */
  readonly models: readonly AiModel[] | null
  readonly modelsFailed: boolean
  readonly ability: PageAbility | null
  readonly onChoose: () => void
  readonly onRetry: () => void
}

/** The rows a filter leaves: home and changes are the chat model's. */
function rowsFor(ability: PageAbility | null): readonly ModelAbility[] {
  if (ability === null) return ['chat', 'pictures']
  return ability === 'pictures' ? ['pictures'] : ['chat']
}

export function AutomaticCard({
  read,
  models: listed,
  modelsFailed,
  ability,
  onChoose,
  onRetry,
}: AutomaticCardProps): ReactElement | null {
  const { t } = useTranslation()
  if (read.state === 'absent') return null

  const models = listed ?? []
  const chat = read.state === 'answered' ? chatListOf(read.view) : []
  const orderOf = (row: ModelAbility): ReactElement => {
    if (row === 'pictures') {
      const [first] = askedFor('pictures', chat, models)
      return (
        <span className="text-foreground-muted">
          {first === undefined
            ? t('aiModels.photosNobody', 'No model of the Chat list looks at them')
            : t('aiModels.photosFollow', 'Follow Chat: {{name}} looks at them', {
                name: first.name,
              })}
        </span>
      )
    }
    if (chat.length === 0) {
      return (
        <span className="text-foreground-muted">
          {t('aiModels.automaticEmpty', 'No model: it does not show in the app')}
        </span>
      )
    }
    return (
      <span className="flex flex-wrap gap-x-4">
        {chat.map((ref, index) => (
          <span key={ref}>
            {`${String(index + 1)}. ${
              models.find((model) => model.ref === ref)?.name ??
              t('aiModels.goneModel', 'a model that is gone')
            }`}
          </span>
        ))}
      </span>
    )
  }
  const columns: readonly DataColumn<ModelAbility>[] = [
    {
      key: 'ability',
      header: t('aiModels.colFunction', 'Function'),
      mobile: 'primary',
      width: 'sm:w-56',
      notSortableReason: t('aiModels.automaticNotSortable', 'Two rows, always in this order'),
      render: (row) => <span className="text-sm font-medium">{abilityLabel(row, t)}</span>,
    },
    {
      key: 'order',
      header: t('aiModels.colOrder', 'In order'),
      mobile: 'detail',
      nowrap: false,
      notSortableReason: t('aiModels.automaticNotSortable', 'Two rows, always in this order'),
      render: orderOf,
    },
    {
      key: 'choose',
      header: '',
      mobile: 'keep',
      align: 'right',
      notSortableReason: t('ai.actionsNotSortable', 'Row actions'),
      render: (row) =>
        row === 'chat' ? (
          <Button
            size="xs"
            variant="outline"
            className={TAP}
            disabled={models.length === 0}
            onClick={onChoose}
          >
            {t('aiModels.choose', 'Choose')}
          </Button>
        ) : null,
    },
  ]

  return (
    <SectionCard headingId="ai-automatic" title={t('aiModels.automatic', 'Automatic')}>
      <div className={`${SECTION_BODY} space-y-3`}>
        <p className="text-xs text-foreground-muted">
          {t(
            'aiModels.automaticHint',
            'The first available of the list answers. Photos, home and changes follow the Chat model.',
          )}
        </p>
        {(read.state === 'pending' ||
          (read.state === 'answered' && listed === null && !modelsFailed)) && (
          <Skeleton className="h-24 w-full" data-testid="ai-policy-pending" />
        )}
        {read.state === 'failed' && (
          <ErrorBox
            message={t(
              'aiModels.policyFailed',
              'Could not read what people are served with, so it cannot be changed here.',
            )}
            onRetry={onRetry}
          />
        )}
        {read.state === 'answered' && listed === null && modelsFailed && (
          <p className="text-sm text-foreground-muted">
            {t('aiModels.orderUnread', 'The order shows once the models are read.')}
          </p>
        )}
        {read.state === 'answered' && listed !== null && (
          <DataTable
            rows={rowsFor(ability)}
            rowKey={(row) => row}
            minWidthPx={560}
            columns={columns}
          />
        )}
      </div>
    </SectionCard>
  )
}
