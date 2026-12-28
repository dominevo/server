/**
 * AI -> Profiles: the models people can use, and for what. One list, the order Automatic asks them
 * in, what concerns the ones online, the defaults of the hub's own features and the activity log of
 * what serves them. The limits and the defaults share one Save / Discard; every dialog saves its own piece.
 */
import type { AiAssistPolicyView } from '@dominevo/types'
import {
  Button,
  EmptyState,
  ErrorBox,
  FormSaveBar,
  PageHeaderActions,
  pushToast,
  Skeleton,
  STACK_GAP,
  useItemFormUrl,
} from '@dominevo/ui-library'
import { Plus, Sparkles } from 'lucide-react'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { InstanceEditorDialog } from '../../../components/instances/InstanceEditorDialog'
import { ProviderActivity } from '../../../components/instances/InstancesTable'
import { AiDefaultsCard, useDefaultsDraft } from '../AiDefaultsCard'
import { defaultsReadOf, defaultsUsing, useAiDefaults } from '../ai-default-problem'
import { AddModelDialog } from './AddModelDialog'
import type { AddOutcome } from './AddModelDialog'
import { AutomaticCard } from './AutomaticCard'
import { AutomaticDialog } from './AutomaticDialog'
import { chatListOf } from './model-facts'
import type { AiModel, ModelAbility, PageAbility } from './model-facts'
import { ModelDialog } from './ModelDialog'
import { ModelsCard } from './ModelsCard'
import { TAP } from './model-parts'
import {
  limitIsWrong,
  NO_ONLINE_DRAFT,
  onlineEdits,
  OnlineModelsCard,
  onlinePatch,
} from './OnlineModelsCard'
import type { OnlineDraft } from './OnlineModelsCard'
import { policySaveLine } from './save-lines'
import { testUrl } from './test-start'
import type { TestStart } from './test-start'
import { useAiModels, useRefreshModels } from './use-ai-models'

/** The dialogs' URL keys, dropped on leaving the tab. */
export const MODEL_PARAMS = ['instance', 'instance-new'] as const

function useDeleteNote(): (model: AiModel) => string | null {
  const { t } = useTranslation()
  const read = defaultsReadOf(useAiDefaults())
  return (model) => {
    if (read.state !== 'answered') {
      return t(
        'ai.deleteDefaultsUnknown',
        'Whether it is a default is not known: the defaults were not read. What relies on it would get no answer.',
      )
    }
    const names = defaultsUsing(read.defaults, model.row.id, t)
    return names.length === 0
      ? null
      : t(
          'aiModels.deleteUsedBy',
          'It is the default for: {{names}}. What relies on it gets no answer until you choose another model.',
          { names: names.join(', ') },
        )
  }
}

export function ModelsSection(): ReactElement {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const data = useAiModels()
  const refresh = useRefreshModels()
  const deleteNote = useDeleteNote()
  const defaults = useDefaultsDraft()
  const form = useItemFormUrl({ editKey: MODEL_PARAMS[0], newKey: MODEL_PARAMS[1], push: true })
  const [ability, setAbility] = useState<PageAbility | null>(null)
  /** The policy as it was when the order's dialog was opened; `null` = closed. */
  const [ordering, setOrdering] = useState<AiAssistPolicyView | null>(null)
  const [settings, setSettings] = useState<AiModel | null>(null)
  const [draft, setDraft] = useState<OnlineDraft>(NO_ONLINE_DRAFT)
  const [notice, setNotice] = useState<string | null>(null)
  const [activityOf, setActivityOf] = useState<string | null>(null)

  const { models, policy } = data
  const view = policy.read.state === 'answered' ? policy.read.view : null

  const startTests = (ref: string, abilities: readonly ModelAbility[]): void => {
    const state: TestStart = { startTests: abilities }
    // The dialog is a history entry of its own: Back returns to the list, not to it.
    void navigate(testUrl(ref), { state, replace: true })
  }
  const created = (ref: string, { complete, homeWaits, test }: AddOutcome): void => {
    void refresh()
    if (!complete) {
      pushToast({
        title: t('aiModels.add', 'Add model'),
        message: t(
          'aiModels.savedInPart',
          'The model was saved, but not all its functions: open it and check them.',
        ),
        severity: 'critical',
      })
    }
    if (homeWaits) {
      pushToast({
        title: t('aiModels.add', 'Add model'),
        message: t(
          'aiModels.homeWaits',
          'This model is online, so Home is off for it. Allow it under "Online models".',
        ),
        severity: 'warning',
      })
    }
    if (test) startTests(ref, ['chat', 'pictures'])
    else form.close()
  }

  // What was read stays on the page when a later read fails: a dialog open over it keeps its edits.
  const modelsRead = data.state === 'ready' || models.length > 0
  const state = form.state
  const open = state.mode === 'edit' ? models.find(({ ref }) => ref === state.id) : undefined
  const chat = view === null ? null : chatListOf(view)
  const online = view === null ? 0 : onlineEdits(draft, view, models)
  const holder = data.holders.find(({ addonId }) => addonId === settings?.row.addonId)
  const record = holder?.instances.find(({ id }) => id === settings?.row.id)

  const save = async (): Promise<void> => {
    setNotice(null)
    const lines: string[] = []
    if (view !== null && online > 0) {
      const line = policySaveLine(await policy.save(onlinePatch(draft, view, models)), models, t)
      if (line === null) setDraft(NO_ONLINE_DRAFT)
      else lines.push(line)
    }
    const refused = await defaults.save()
    if (refused !== null) lines.push(refused)
    setNotice(lines.length === 0 ? null : lines.join(' '))
  }

  return (
    <div className={STACK_GAP}>
      <PageHeaderActions>
        <Button size="sm" className={TAP} onClick={form.openNew}>
          <Plus className="h-3.5 w-3.5" />
          {t('aiModels.add', 'Add model')}
        </Button>
      </PageHeaderActions>
      {data.state === 'error' && (
        <ErrorBox
          title={t('aiModels.listFailed', 'The models could not be read')}
          message={data.error ?? t('aiModels.noAnswer', 'The hub did not answer.')}
          onRetry={data.refetch}
        />
      )}
      {data.state === 'pending' && !modelsRead && (
        <Skeleton className="h-60 w-full" data-testid="ai-models-pending" />
      )}
      {data.state === 'ready' && models.length === 0 && (
        <EmptyState
          icon={Sparkles}
          title={t('aiModels.none', 'No model')}
          description={t(
            'aiModels.noneHint',
            'Add one, or install one on a machine of yours from Runtimes. Until then the chat does not answer.',
          )}
          action={
            <Button
              size="sm"
              variant="outline"
              className={TAP}
              onClick={() => void navigate('/system/ai?tab=runtimes')}
            >
              {t('aiModels.goToRuntimes', 'Go to Runtimes')}
            </Button>
          }
        />
      )}
      {models.length > 0 && (
        <ModelsCard
          models={models}
          chat={chat}
          ability={ability}
          onAbility={setAbility}
          onOpen={(model) => form.openEdit(model.ref)}
          onAdd={form.openNew}
          onSwitched={() => void refresh()}
        />
      )}
      <AutomaticCard
        read={policy.read}
        models={modelsRead ? models : null}
        modelsFailed={data.state === 'error'}
        ability={ability}
        onChoose={() => setOrdering(view)}
        onRetry={policy.refetch}
      />
      {view !== null && (
        <OnlineModelsCard
          view={view}
          models={models}
          draft={draft}
          onDraft={(next) => {
            setNotice(null)
            setDraft(next)
          }}
        />
      )}
      <AiDefaultsCard defaults={defaults} />
      <ProviderActivity
        rows={models.map(({ row }) => row)}
        selected={activityOf}
        onSelect={setActivityOf}
      />
      <FormSaveBar
        pendingCount={online + defaults.pendingCount}
        saving={policy.saving || defaults.saving}
        discardLabel={t('common.cancel', 'Cancel')}
        onSave={() => void save()}
        onDiscard={() => {
          setNotice(null)
          setDraft(NO_ONLINE_DRAFT)
          defaults.discard()
        }}
        {...(online > 0 && limitIsWrong(draft)
          ? {
              problem: t('aiModels.limitWrong', 'The daily limit is a whole number from 1000 up.'),
            }
          : {})}
        {...(notice !== null ? { notice } : {})}
      />

      {form.state.mode === 'new' && (
        <AddModelDialog policy={policy} onClose={form.close} onCreated={created} />
      )}
      {ordering !== null && (
        <AutomaticDialog
          models={models}
          opened={ordering}
          policy={policy}
          onClose={() => setOrdering(null)}
        />
      )}
      {open !== undefined && settings === null && (
        <ModelDialog
          key={open.ref}
          model={open}
          models={models}
          policy={policy}
          deleteNote={deleteNote(open)}
          onClose={form.close}
          onTest={(model, one) => startTests(model.ref, [one])}
          onSettings={setSettings}
          onChanged={refresh}
        />
      )}
      {settings !== null && holder !== undefined && record !== undefined && (
        <InstanceEditorDialog
          addonId={settings.row.addonId}
          providerName={settings.row.providerName}
          description={holder.description}
          instance={record}
          onClose={() => setSettings(null)}
          onSaved={() => void refresh()}
        />
      )}
    </div>
  )
}
