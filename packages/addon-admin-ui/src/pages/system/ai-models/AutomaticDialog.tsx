/**
 * The order of the chat list. Every online model in it is drawn with the address it sends the text
 * to: Save is the administrator's yes to those addresses, and the hub refuses it if one moved.
 */
import { AI_ASSIST_MAX_DESTINATIONS } from '@dominevo/types'
import type { AiAssistPolicyView, AiModelRef } from '@dominevo/types'
import {
  Button,
  IconButton,
  ItemFormDialog,
  ReorderHandle,
  useReorderList,
} from '@dominevo/ui-library'
import { ListOrdered, X } from 'lucide-react'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { chatListOf, obstacleOf, onlineAddressOf, standingOf } from './model-facts'
import type { AiModel } from './model-facts'
import { Cost, obstacleLine, restingLine, ROW, ROWS, TAP, TAP_SQUARE, Where } from './model-parts'
import type { Translate } from './model-parts'
import { policySaveLine } from './save-lines'
import type { AiPolicy } from './use-ai-policy'

export interface AutomaticDialogProps {
  readonly models: readonly AiModel[]
  /** The policy as it was when the dialog was opened: the order is edited on that one. */
  readonly opened: AiAssistPolicyView
  readonly policy: AiPolicy
  readonly onClose: () => void
}

/** Why a model in the list does not answer now, or `null`. */
function passedOver(model: AiModel, t: Translate): string | null {
  const obstacle = obstacleOf(model)
  if (obstacle !== null) return obstacleLine(obstacle, t)
  if (!model.enabled) return t('aiModels.switchedOff', 'Switched off: it is passed over')
  if (standingOf(model, 'chat') !== 'on') {
    return t('aiModels.chatOff', 'Chat is off for it: it is passed over')
  }
  return restingLine(model, t)
}

function About({ model }: { readonly model: AiModel }): ReactElement {
  const { t } = useTranslation()
  const address = onlineAddressOf(model)
  const why = passedOver(model, t)
  return (
    <span className="min-w-0 flex-1 py-1 text-sm">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {model.name}
        <Cost cost={model.cost} />
      </span>
      <span className="block text-xs">
        <Where model={model} />
      </span>
      {address !== null && (
        <span className="block break-words text-xs text-foreground-muted">
          {t('aiModels.sendsTo', 'Sends the text online, through {{address}}', { address })}
        </span>
      )}
      {model.online === true && standingOf(model, 'home-questions') === 'on' && (
        <span className="block text-xs text-foreground-muted">
          {t(
            'aiModels.homeDataToo',
            'Home data goes online too, with each person’s yes. Take it back under "Online models".',
          )}
        </span>
      )}
      {why !== null && <span className="block text-xs text-warning">{why}</span>}
    </span>
  )
}

export function AutomaticDialog({
  models,
  opened,
  policy,
  onClose,
}: AutomaticDialogProps): ReactElement {
  const { t } = useTranslation()
  // One that is gone has no row: it leaves the list with the next save.
  const listOf = (view: AiAssistPolicyView): readonly AiModelRef[] =>
    chatListOf(view).filter((ref) => models.some((model) => model.ref === ref))
  const [ids, setIds] = useState<readonly AiModelRef[]>(() => listOf(opened))
  const [revision, setRevision] = useState(opened.revision)
  const [problem, setProblem] = useState<string | null>(null)
  const list = useReorderList<AiModelRef>({ ids, onReorder: setIds, disabled: policy.saving })
  const listed = ids.flatMap((ref) => models.filter((model) => model.ref === ref))
  const others = models.filter(
    (model) => model.enabled && standingOf(model, 'chat') === 'on' && !ids.includes(model.ref),
  )
  const full = ids.length >= AI_ASSIST_MAX_DESTINATIONS

  const save = async (): Promise<void> => {
    // Exactly the addresses drawn below, by the same rule.
    const shown = listed.filter((model) => onlineAddressOf(model) !== null).map(({ ref }) => ref)
    const outcome = await policy.save({ chat: ids, shown, revision })
    const line = policySaveLine(outcome, models, t)
    if (outcome.status === 'changed' && outcome.view !== null) {
      // Started over from what stands: a model somebody took out must not come back with this order.
      setIds(listOf(outcome.view))
      setRevision(outcome.view.revision)
    }
    if (line === null) onClose()
    else setProblem(line)
  }

  return (
    <ItemFormDialog
      open
      onClose={onClose}
      title={t('aiModels.automaticChat', 'Automatic: Chat')}
      icon={ListOrdered}
      width="lg"
      error={problem}
      testId="ai-automatic-dialog"
      footer={
        <Button className={TAP} disabled={policy.saving} onClick={() => void save()}>
          {t('common.save', 'Save')}
        </Button>
      }
    >
      <p className="text-xs text-foreground-muted">
        {t(
          'aiModels.automaticDialogHint',
          'The first available answers. The answer always says which model it was.',
        )}
      </p>
      {listed.length === 0 ? (
        <p className="text-sm text-foreground-muted">
          {t('aiModels.automaticNone', 'No model in the list: the chat does not answer.')}
        </p>
      ) : (
        <div className={ROWS}>
          {listed.map((model, index) => (
            <div
              key={model.ref}
              data-reorder-row=""
              data-testid={`automatic-row-${model.row.id}`}
              className={`${ROW} gap-2 px-2 ${list.rowClassName(model.ref) ?? ''}`}
            >
              {listed.length > 1 && (
                <ReorderHandle
                  list={list}
                  id={model.ref}
                  name={model.name}
                  className={TAP_SQUARE}
                />
              )}
              <span className="w-5 text-xs tabular-nums text-foreground-muted">{index + 1}.</span>
              <About model={model} />
              <IconButton
                variant="ghost"
                icon={X}
                className={TAP_SQUARE}
                aria-label={t('aiModels.takeOut', 'Take out {{name}}', { name: model.name })}
                onClick={() => setIds(ids.filter((ref) => ref !== model.ref))}
              />
            </div>
          ))}
        </div>
      )}
      {list.liveRegion}
      {others.length > 0 && (
        <>
          <h4 className="text-xs font-medium text-foreground-muted">
            {t('aiModels.leftOut', 'They can, but stay out')}
          </h4>
          <div className={ROWS}>
            {others.map((model) => (
              <div key={model.ref} className={`${ROW} gap-2 px-3`}>
                <About model={model} />
                <Button
                  size="xs"
                  variant="outline"
                  className={TAP}
                  disabled={full || obstacleOf(model) !== null}
                  onClick={() => setIds([...ids, model.ref])}
                >
                  {t('aiModels.addToList', 'Add')}
                </Button>
              </div>
            ))}
          </div>
        </>
      )}
      {models.some((model) => model.online === true) && (
        <p className="text-xs text-foreground-muted">
          {t(
            'aiModels.onlineEnters',
            'An online model is in only if you add it, and each person still has to say yes.',
          )}
        </p>
      )}
    </ItemFormDialog>
  )
}
