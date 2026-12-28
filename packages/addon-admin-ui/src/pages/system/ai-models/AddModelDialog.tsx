/**
 * A model added by hand: where it runs, the name its server knows it by, and what it can do. The
 * server is asked first; what it does not say the administrator declares, and a declared function
 * stays off until its test passes.
 */
import type { AiModelRef, LlmProvider, LlmProviderCatalogEntry } from '@dominevo/types'
import { ManagedModelRefSchema } from '@dominevo/types'
import {
  Button,
  Checkbox,
  ErrorBox,
  FormField,
  Input,
  ItemFormDialog,
  Select,
  Skeleton,
  Switch,
  useSystem,
} from '@dominevo/ui-library'
import { useMutation } from '@tanstack/react-query'
import { Loader2, Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AI_ADDON_ID } from '../ai-page.helpers'
import { entryOfType, useProviderCatalog, useProviders } from '../ai-provider-queries'
import { providerWidget } from '../ai-provider-widgets'
import type { ModelSelection } from '../ai-provider-widgets'
import { readingOf } from './add-model'
import type { Choices, Reading } from './add-model'
import { costOf, HOME_ABILITIES, isHomeAbility } from './model-facts'
import type { PageAbility } from './model-facts'
import { AbilityRow, abilityLabel, abilityMeaning, costLabel, ROWS, TAP } from './model-parts'
import type { Translate } from './model-parts'
import type { AiPolicy } from './use-ai-policy'
import { useCreateModel } from './use-create-model'

export interface AddModelDialogProps {
  readonly policy: AiPolicy
  readonly onClose: () => void
  /** The record exists. `complete` is false when a function or a permission did not get through. */
  readonly onCreated: (ref: AiModelRef, outcome: AddOutcome) => void
}

export interface AddOutcome {
  readonly complete: boolean
  /** Home was asked for, and waits: the model turned out to be online. */
  readonly homeWaits: boolean
  readonly test: boolean
}

const NOTHING_CHOSEN: Choices = {
  chat: true,
  pictures: false,
  'home-questions': false,
  'home-changes': false,
}
const NO_FUNCTIONS: Choices = { ...NOTHING_CHOSEN, chat: false }

/** Only a vendor's account is known to be online before its model exists. */
function providerLabel(
  provider: LlmProvider,
  entry: LlmProviderCatalogEntry | undefined,
  t: Translate,
): string {
  const cost = costOf(provider, entry?.cloud === true ? true : null)
  return cost === null ? provider.name : `${provider.name} (${costLabel(cost, t).toLowerCase()})`
}

function nodeOf(provider: LlmProvider): Record<string, unknown> {
  const node = provider.providerConfig['nodeId']
  return typeof node === 'string' ? { nodeId: node } : {}
}

interface GroupProps {
  readonly title: string
  readonly children: ReactNode
}

function Group({ title, children }: GroupProps): ReactElement {
  return (
    <div className="space-y-1.5">
      <h4 className="text-xs font-medium text-foreground-muted">{title}</h4>
      <div className={ROWS}>{children}</div>
    </div>
  )
}

interface FunctionsProps {
  /** What somebody who knows the model says: drawn as switches, on from the start. */
  readonly told: readonly PageAbility[]
  /** What nobody says: the administrator ticks it. */
  readonly asked: readonly PageAbility[]
  readonly choices: Choices
  readonly onChoose: (ability: PageAbility, on: boolean) => void
}

function Functions({ told, asked, choices, onChoose }: FunctionsProps): ReactElement {
  const { t } = useTranslation()
  const noteOf = (ability: PageAbility): string => {
    if (!choices[ability]) return abilityMeaning(ability, t)
    return isHomeAbility(ability)
      ? t('aiModels.onAtHome', 'On as soon as you save, if the model runs at home')
      : t('aiModels.onAfterTest', 'Goes on when its test passes')
  }
  return (
    <>
      {told.length > 0 && (
        <Group title={t('aiModels.serverSays', 'The server says so')}>
          {told.map((ability) => (
            <AbilityRow key={ability} ability={ability} note={abilityMeaning(ability, t)}>
              <Switch
                aria-label={abilityLabel(ability, t)}
                checked={choices[ability]}
                onCheckedChange={(on) => onChoose(ability, on)}
              />
            </AbilityRow>
          ))}
        </Group>
      )}
      {asked.length > 0 && (
        <Group
          title={
            told.length > 0
              ? t('aiModels.serverSilent', 'The server does not say. What can it do?')
              : t('aiModels.whatCanIt', 'What can it do?')
          }
        >
          {asked.map((ability) => (
            <AbilityRow key={ability} ability={ability} note={noteOf(ability)}>
              <Checkbox
                aria-label={t('aiModels.canDo', '{{ability}}: it can', {
                  ability: abilityLabel(ability, t),
                })}
                checked={choices[ability]}
                disabled={ability === 'home-changes' && !choices['home-questions']}
                onChange={(e) => onChoose(ability, e.target.checked)}
              />
            </AbilityRow>
          ))}
        </Group>
      )}
    </>
  )
}

/** What the reading found, when it is not simply the functions of the model. */
function readingNote(reading: Reading, t: Translate): string | null {
  switch (reading.kind) {
    case 'silent':
      return t(
        'aiModels.knownSilent',
        'The server knows the model, but does not say what it can do. You say it.',
      )
    case 'not-listed':
      return t(
        'aiModels.notListed',
        'The server has no model with this name now. Check it, or say what it can do.',
      )
    case 'unlisted-server':
      return t(
        'aiModels.serverHasNoList',
        'This server has no list of its models. Say what this one can do.',
      )
    case 'told':
    case 'failed':
      return null
  }
}

function failureTitle(reading: Extract<Reading, { kind: 'failed' }>, t: Translate): string {
  return reading.why === 'network'
    ? t('aiModels.serverSilentTitle', 'The server does not answer')
    : reading.why === 'auth'
      ? t('aiModels.keyRefused', 'The service refused the key')
      : t('aiModels.serverRefused', 'The server refused the question')
}

export function AddModelDialog({
  policy,
  onClose,
  onCreated,
}: AddModelDialogProps): ReactElement {
  const { t } = useTranslation()
  const providers = useProviders()
  const catalog = useProviderCatalog()
  const title = t('aiModels.add', 'Add model')
  if (providers.data === undefined || catalog.data === undefined) {
    const failed = providers.isError || catalog.isError
    return (
      <ItemFormDialog open onClose={onClose} title={title} icon={Plus} width="lg">
        {failed ? (
          <ErrorBox
            message={t('ai.providersFailed', 'Could not load providers.')}
            onRetry={() => {
              void providers.refetch()
              void catalog.refetch()
            }}
          />
        ) : (
          <Skeleton className="h-24 w-full" />
        )}
      </ItemFormDialog>
    )
  }
  const [first] = providers.data
  if (first === undefined) {
    return (
      <ItemFormDialog open onClose={onClose} title={title} icon={Plus} width="lg">
        <ErrorBox
          variant="warning"
          message={t(
            'ai.noProviderForProfile',
            'Add a provider first (Providers tab): a model runs on one.',
          )}
        />
      </ItemFormDialog>
    )
  }
  return (
    <AddModelForm
      first={first}
      providers={providers.data}
      catalog={catalog.data}
      policy={policy}
      onClose={onClose}
      onCreated={onCreated}
    />
  )
}

interface AddModelFormProps extends AddModelDialogProps {
  readonly first: LlmProvider
  readonly providers: readonly LlmProvider[]
  readonly catalog: readonly LlmProviderCatalogEntry[]
}

function AddModelForm({
  first,
  providers,
  catalog,
  policy,
  onClose,
  onCreated,
}: AddModelFormProps): ReactElement {
  const { t } = useTranslation()
  const system = useSystem()
  const create = useCreateModel(policy)
  const [providerId, setProviderId] = useState(first.id)
  const [typed, setTyped] = useState('')
  const [picked, setPicked] = useState<ModelSelection>({ id: '', supportsVision: false })
  const [modelRef, setModelRef] = useState<unknown>(undefined)
  const [edits, setEdits] = useState<Partial<Choices>>({})
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const provider = providers.find(({ id }) => id === providerId) ?? first
  const entry = entryOfType(catalog, provider.providerType)
  const widgetId = entry?.providerWidgets?.find(({ placement }) => placement === 'model')?.id
  const Widget = widgetId === undefined ? null : providerWidget(widgetId)

  const listing = useMutation({
    mutationFn: (id: string) =>
      system.trpcClient.llm.listModels.mutate({ addonId: AI_ADDON_ID, providerId: id }),
  })
  // An answer about the server chosen before says nothing of this one.
  const answer = listing.variables === provider.id ? listing.data : undefined
  const unanswered = listing.variables === provider.id && listing.isError
  const name = typed.trim()
  const reading: Reading | null = unanswered
    ? { kind: 'failed', why: 'network', message: '' }
    : answer === undefined
      ? null
      : readingOf(answer, name, entry?.modelCatalog === 'static')

  const sees = Widget !== null ? picked.supportsVision : reading?.kind === 'told' && reading.sees
  // A model carried by the machine itself: the machine says what it can do.
  const nodeSays = entry?.visionEditable === false
  // Of the models a machine runs, the hub knows the ones of its own list.
  const pickedRef = ManagedModelRefSchema.safeParse(modelRef)
  const known =
    nodeSays ||
    (Widget !== null
      ? pickedRef.success && pickedRef.data.kind === 'catalog'
      : reading?.kind === 'told')
  const told: readonly PageAbility[] = known ? (sees ? ['chat', 'pictures'] : ['chat']) : []
  // A vendor's model is online for sure: its home is decided where the page says where it goes.
  const vendor = entry?.cloud === true
  const homeAsked = !vendor && policy.read.state === 'answered' ? HOME_ABILITIES : []
  const asked: readonly PageAbility[] = [
    ...(known ? [] : (['chat', 'pictures'] as const)),
    ...homeAsked,
  ]
  const choices: Choices = { ...NOTHING_CHOSEN, pictures: sees, ...edits }
  const failed = Widget === null && reading?.kind === 'failed'
  const ready = Widget !== null ? picked.id !== '' : name !== '' && reading !== null

  const save = async (test: boolean): Promise<void> => {
    setSaving(true)
    setProblem(null)
    const model = Widget !== null ? picked.id : name
    const label =
      reading?.kind === 'told' || reading?.kind === 'silent' ? reading.model.label : undefined
    const outcome = await create({
      name: label ?? model,
      values: {
        providerId: provider.id,
        model,
        ...(modelRef !== undefined ? { modelRef } : {}),
      },
      choices: failed ? NO_FUNCTIONS : choices,
    })
    setSaving(false)
    if (outcome.status === 'failed') setProblem(outcome.message)
    else {
      const { ref, complete, homeWaits } = outcome
      onCreated(ref, { complete, homeWaits, test })
    }
  }

  const pickProvider = (id: string): void => {
    setProviderId(id)
    setPicked({ id: '', supportsVision: false })
    setModelRef(undefined)
    setEdits({})
  }

  const note = reading === null || name === '' ? null : readingNote(reading, t)
  const listed = reading?.kind === 'not-listed' ? reading.listed : []

  return (
    <ItemFormDialog
      open
      onClose={onClose}
      title={t('aiModels.add', 'Add model')}
      icon={Plus}
      width="lg"
      error={problem}
      testId="ai-add-model-dialog"
      footer={
        !ready ? (
          <Button className={TAP} disabled>
            {t('common.save', 'Save')}
          </Button>
        ) : failed ? (
          <Button
            className={TAP}
            variant="outline"
            disabled={saving}
            onClick={() => void save(false)}
          >
            {t('aiModels.saveWithout', 'Save without functions')}
          </Button>
        ) : (
          <>
            <Button
              className={TAP}
              variant="outline"
              disabled={saving}
              onClick={() => void save(false)}
            >
              {t('common.save', 'Save')}
            </Button>
            <Button className={TAP} disabled={saving} onClick={() => void save(true)}>
              {t('aiModels.saveAndTest', 'Save and test')}
            </Button>
          </>
        )
      }
    >
      <FormField label={t('aiModels.colWhere', 'Where it runs')}>
        <Select
          aria-label={t('aiModels.colWhere', 'Where it runs')}
          className="max-sm:h-10"
          value={provider.id}
          onChange={(e) => pickProvider(e.target.value)}
          options={providers.map((one) => ({
            value: one.id,
            label: providerLabel(one, entryOfType(catalog, one.providerType), t),
          }))}
        />
      </FormField>
      {Widget !== null ? (
        <Widget
          providerConfig={{
            ...nodeOf(provider),
            ...(modelRef !== undefined ? { model: modelRef } : {}),
          }}
          onProviderConfigChange={(next) => setModelRef(next['model'])}
          model={picked}
          onModelChange={setPicked}
        />
      ) : (
        <FormField
          label={t('aiModels.serverName', 'Name of the model on the server')}
          {...(reading === null
            ? {
                description: t(
                  'aiModels.serverNameHint',
                  'Write it as it is on the server: any model will do. "Read" with no name lists what is there.',
                ),
              }
            : {})}
        >
          <div className="flex gap-2">
            <Input
              aria-label={t('aiModels.serverName', 'Name of the model on the server')}
              className="max-sm:h-10"
              placeholder={t('aiModels.serverNameExample', 'model-name')}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value)
                setEdits({})
              }}
            />
            <Button
              size="sm"
              variant="secondary"
              className={TAP}
              disabled={listing.isPending}
              onClick={() => listing.mutate(provider.id)}
            >
              {listing.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {t('aiModels.read', 'Read')}
            </Button>
          </div>
        </FormField>
      )}
      {listed.length > 0 && (
        <FormField label={t('aiModels.onServer', 'Models on this server')}>
          <Select
            aria-label={t('aiModels.onServer', 'Models on this server')}
            className="max-sm:h-10"
            value=""
            onChange={(e) => {
              setTyped(e.target.value)
              setEdits({})
            }}
            options={[
              { value: '', label: t('aiModels.pickOne', 'Choose one') },
              ...listed.map((one) => ({ value: one.id, label: one.label ?? one.id })),
            ]}
          />
        </FormField>
      )}
      {Widget === null && reading?.kind === 'failed' && (
        <ErrorBox
          title={failureTitle(reading, t)}
          message={
            <>
              {t(
                'aiModels.saveAnyway',
                'You can save it all the same: its functions stay off until you test them.',
              )}
              {/* A server that is silent has nothing to add to the title. */}
              {reading.why !== 'network' && reading.message !== '' && (
                <span className="mt-1 block break-words">{reading.message}</span>
              )}
            </>
          }
          onRetry={() => listing.mutate(provider.id)}
        />
      )}
      {note !== null && <p className="text-xs text-warning">{note}</p>}
      {ready && !failed && (
        <Functions
          told={told}
          asked={asked}
          choices={choices}
          onChoose={(ability, on) =>
            setEdits((prev) => ({
              ...prev,
              [ability]: on,
              ...(ability === 'home-questions' && !on ? { 'home-changes': false } : {}),
            }))
          }
        />
      )}
      {ready && !failed && vendor && (
        <p className="text-xs text-foreground-muted">
          {t(
            'aiModels.homeLater',
            'Home data goes to it only if you allow it under "Online models".',
          )}
        </p>
      )}
    </ItemFormDialog>
  )
}
