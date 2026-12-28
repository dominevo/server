/**
 * What one model may do, one row per function, saved together. An ability that was never proved has
 * a button to its test in the place of the switch. For a model online the home is decided on the
 * page, next to where the data goes.
 */
import {
  Button,
  ItemFormDialog,
  Switch,
  useConfirm,
  useSystem,
} from '@dominevo/ui-library'
import { Settings2, Sparkles, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { ModelConnection } from './ModelConnection'
import { HOME_ABILITIES, isHomeAbility, MODEL_ABILITIES, standingOf } from './model-facts'
import type { AiModel, HomeAbility, ModelAbility, PageAbility, Standing } from './model-facts'
import { AbilityRow, abilityLabel, abilityMeaning, Cost, Resting, ROWS, TAP, Where } from './model-parts'
import type { Translate } from './model-parts'
import { policySaveLine } from './save-lines'
import type { AiPolicy } from './use-ai-policy'

export interface ModelDialogProps {
  readonly model: AiModel
  readonly models: readonly AiModel[]
  readonly policy: AiPolicy
  /** What a deletion takes with it, for the question; `null` = nothing. */
  readonly deleteNote: string | null
  readonly onClose: () => void
  readonly onTest: (model: AiModel, ability: ModelAbility) => void
  readonly onSettings: (model: AiModel) => void
  /** The records changed: read them again. */
  readonly onChanged: () => Promise<void>
}

type Draft = Readonly<Partial<Record<PageAbility, boolean>>>

const isOn = (model: AiModel, draft: Draft, ability: PageAbility): boolean =>
  draft[ability] ?? standingOf(model, ability) === 'on'

function noteOf(model: AiModel, ability: PageAbility, standing: Standing, t: Translate): string {
  if (standing === 'untested') return t('aiModels.notTested', 'Not tested yet')
  if (standing === 'failed') {
    return t('aiModels.failedNote', 'The last test failed: it stays off until one passes')
  }
  if (ability === 'pictures' && model.nodeSaysPictures) {
    return t('aiModels.nodeSays', 'The machine it runs on says whether it can')
  }
  if (standing === 'absent') {
    return t('aiModels.nobodySays', 'Not known: a test finds out')
  }
  if (model.online === true && isHomeAbility(ability)) {
    return standingOf(model, 'home-questions') === 'on'
      ? ability === 'home-questions'
        ? t('aiModels.homeAllowed', 'Allowed under "Online models"')
        : abilityMeaning(ability, t)
      : t('aiModels.homeNeedsYes', 'Needs the permission for home data')
  }
  return abilityMeaning(ability, t)
}

export function ModelDialog({
  model,
  models,
  policy,
  deleteNote,
  onClose,
  onTest,
  onSettings,
  onChanged,
}: ModelDialogProps): ReactElement {
  const { t } = useTranslation()
  const system = useSystem()
  const confirm = useConfirm()
  const [draft, setDraft] = useState<Draft>({})
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const abilities: readonly PageAbility[] =
    model.features === null ? MODEL_ABILITIES : [...MODEL_ABILITIES, ...HOME_ABILITIES]
  const changed = abilities.filter(
    (ability) =>
      draft[ability] !== undefined && draft[ability] !== (standingOf(model, ability) === 'on'),
  )

  const set = (ability: PageAbility, on: boolean): void => {
    setProblem(null)
    // Who may not read the home proposes no change in it.
    setDraft((prev) => ({
      ...prev,
      [ability]: on,
      ...(ability === 'home-questions' && !on ? { 'home-changes': false } : {}),
    }))
  }

  /** One ability at the hub; the sentence is why it did not change. */
  const declare = async (ability: ModelAbility): Promise<string | null> => {
    const answer = await system.trpcClient.llm.declareAbility
      .mutate({
        addonId: model.row.addonId,
        profileId: model.row.id,
        ability,
        on: isOn(model, draft, ability),
      })
      .catch(() => null)
    if (answer === null) {
      return t('aiModels.notSaved', 'Not saved: the hub did not answer. Try again.')
    }
    if (answer.status === 'saved') return null
    const name = abilityLabel(ability, t)
    switch (answer.reason) {
      case 'test-needed':
        return t('aiModels.testNeeded', '{{ability}} goes on only after its test passes.', {
          ability: name,
        })
      case 'profile-missing':
        return t('aiModels.refusedMissing', 'Not saved: {{names}} is no longer there.', {
          names: model.name,
        })
      case 'node-reports-it':
        return t('aiModels.nodeSays', 'The machine it runs on says whether it can')
    }
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setProblem(null)
    const wrong: string[] = []
    // The home first: a permission taken away is gone whatever becomes of the rest.
    if (changed.some(isHomeAbility)) {
      const words: readonly HomeAbility[] = HOME_ABILITIES.filter(
        // The questions may have been taken back meanwhile, and the changes go with them.
        (one) => isOn(model, draft, one) && isOn(model, draft, 'home-questions'),
      )
      const line = policySaveLine(await policy.save({ home: { [model.ref]: words } }), models, t)
      if (line !== null) wrong.push(line)
    } else if (model.features === null && HOME_ABILITIES.some((one) => one in draft)) {
      // Edited, and then the permissions could not be read any more: the edit stays in hand.
      wrong.push(t('aiModels.homeUnread', 'What it may do in the home could not be read.'))
    }
    for (const ability of MODEL_ABILITIES.filter((one) => changed.includes(one))) {
      const line = await declare(ability)
      if (line !== null) wrong.push(line)
    }
    await onChanged()
    setSaving(false)
    if (wrong.length === 0) onClose()
    else setProblem(wrong.join(' '))
  }

  const remove = async (): Promise<void> => {
    const removed = await confirm({
      title: t('providerInstances.deleteTitle', 'Delete {{name}}?', { name: model.name }),
      message: [
        t('aiModels.deleteMessage', 'The model leaves the hub’s list. Its files are not touched.'),
        ...(deleteNote === null ? [] : [deleteNote]),
      ].join(' '),
      confirmLabel: t('common.delete', 'Delete'),
      variant: 'danger',
      action: async () => {
        await system.trpcClient.integrationInstances.deleteInstance.mutate({
          addonId: model.row.addonId,
          id: model.row.id,
        })
        await onChanged()
      },
    })
    if (removed) onClose()
  }

  const control = (ability: PageAbility): ReactElement | null => {
    const standing = standingOf(model, ability)
    const label = abilityLabel(ability, t)
    if (ability === 'pictures' && model.nodeSaysPictures) {
      return (
        <span className="text-xs text-foreground-muted">
          {standing === 'on' ? t('aiModels.isOn', 'On') : t('aiModels.off', 'Off')}
        </span>
      )
    }
    if (!isHomeAbility(ability) && standing !== 'on' && standing !== 'off') {
      return (
        <Button
          size="xs"
          variant="outline"
          className={TAP}
          // The row is its label, and would name the button after the function alone.
          aria-label={t('aiModels.testOne', 'Test {{ability}}', { ability: label })}
          // Leaving with edits in hand would lose them.
          disabled={changed.length > 0}
          onClick={() => onTest(model, ability)}
        >
          {t('aiModels.runTest', 'Test')}
        </Button>
      )
    }
    const homeOnline = model.online === true && ability === 'home-questions'
    const noHome = ability === 'home-changes' && !isOn(model, draft, 'home-questions')
    return (
      <Switch
        aria-label={label}
        checked={isOn(model, draft, ability)}
        disabled={homeOnline || noHome || standing === 'absent'}
        onCheckedChange={(on) => set(ability, on)}
      />
    )
  }

  return (
    <ItemFormDialog
      open
      onClose={onClose}
      title={model.name}
      icon={Sparkles}
      width="lg"
      error={problem}
      testId="ai-model-dialog"
      footer={
        <>
          <Button
            className={`${TAP} mr-auto`}
            variant="ghost"
            disabled={saving}
            onClick={() => void remove()}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t('common.delete', 'Delete')}
          </Button>
          <Button
            className={TAP}
            variant="outline"
            disabled={saving || changed.length > 0}
            onClick={() => onSettings(model)}
          >
            <Settings2 className="h-3.5 w-3.5" />
            {t('aiModels.settings', 'Settings')}
          </Button>
          <Button
            className={TAP}
            disabled={saving || changed.length === 0}
            onClick={() => void save()}
          >
            {t('common.save', 'Save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Where model={model} />
        <Cost cost={model.cost} />
        <Resting model={model} />
        {model.modelId !== '' && model.modelId !== model.name && (
          <span className="break-all font-mono text-foreground-subtle">{model.modelId}</span>
        )}
      </div>
      <div className={ROWS}>
        {abilities.map((ability) => (
          <AbilityRow
            key={ability}
            ability={ability}
            note={noteOf(model, ability, standingOf(model, ability), t)}
          >
            {control(ability)}
          </AbilityRow>
        ))}
      </div>
      <ModelConnection model={model} />
      {policy.read.state === 'failed' && (
        <p className="text-xs text-warning">
          {t('aiModels.homeUnread', 'What it may do in the home could not be read.')}
        </p>
      )}
    </ItemFormDialog>
  )
}
