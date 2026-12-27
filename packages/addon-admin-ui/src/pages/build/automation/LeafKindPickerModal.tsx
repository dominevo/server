/**
 * The one condition-kind modal of the automation editor: "Add row" in the
 * trigger tree, "Add condition" in a step's guard and "Change type" on a row
 * all open this, so the labels, categories and disabled reasons are written
 * once. The searching, ranking and grouping are the library's.
 */
import type {
  AutomationLeafCategory,
  AutomationLeafContext,
  AutomationLeafKind,
} from '@dominevo/types'
import { leafCatalogEntry } from '@dominevo/types'
import { ConditionKindPicker, type KindDisabledReason, type KindTexts } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n/index'
import { useConditionLimits } from './condition-limits'
import { LEAF_KINDS, leafKindDescription, leafKindExample, leafKindLabel } from './recipe-parts'
import { useInsideAutomation } from './trigger-rows-context'

/** Kinds that read the run's trigger: meaningless where no trigger exists. */
const NEEDS_A_TRIGGER: readonly AutomationLeafKind[] = ['triggered-by']

/** Kinds this editor shows but cannot fill in yet: offered, they would only make a row the hub refuses. */
const NOT_EDITED_HERE: readonly AutomationLeafKind[] = ['service-is']

export interface LeafKindPickerModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly mode: 'add' | 'change'
  readonly context: AutomationLeafContext
  readonly underNot: boolean
  readonly treeFull: boolean
  /** The kind of the row being changed (`change` mode): highlighted when the modal opens. */
  readonly current?: AutomationLeafKind
  readonly onPick: (kind: AutomationLeafKind) => void
}

function textsOf(kind: AutomationLeafKind): KindTexts {
  return {
    label: leafKindLabel(kind),
    description: leafKindDescription(kind),
    example: leafKindExample(kind),
  }
}

/** Where a value cannot be asked to have held, its texts do not speak of a duration. */
function textsOfNow(kind: AutomationLeafKind): KindTexts {
  if (kind !== 'device-is') return textsOf(kind)
  const { i18nKey } = leafCatalogEntry(kind)
  return {
    label: leafKindLabel(kind),
    description: i18n.t(`${i18nKey}.descriptionNow`),
    example: i18n.t(`${i18nKey}.exampleNow`),
  }
}

export function LeafKindPickerModal({
  open,
  onOpenChange,
  mode,
  context,
  underNot,
  treeFull,
  current,
  onPick,
}: LeafKindPickerModalProps) {
  const { t } = useTranslation()
  const insideAutomation = useInsideAutomation()
  const { kinds, holds } = useConditionLimits()
  const hidden = [
    ...NOT_EDITED_HERE,
    ...(insideAutomation ? [] : NEEDS_A_TRIGGER),
    ...(kinds ? LEAF_KINDS.filter((kind) => !kinds.includes(kind)) : []),
  ]
  return (
    <ConditionKindPicker
      open={open}
      onOpenChange={onOpenChange}
      title={
        mode === 'add'
          ? t('automation.leafPicker.title', 'Add a row')
          : t('automation.leafPicker.changeTitle', 'Change the row type')
      }
      context={context}
      underNot={underNot}
      treeFull={treeFull}
      {...(mode === 'change' && current !== undefined ? { current } : {})}
      hidden={hidden}
      recentKey={`automation-${context}`}
      textsOf={holds ? textsOf : textsOfNow}
      categoryLabelOf={(category: AutomationLeafCategory) =>
        t(`automation.leafPicker.category.${category}`)
      }
      reasonOf={(reason: KindDisabledReason) => t(`automation.leafPicker.reason.${reason}`)}
      onPick={(kind) => {
        onPick(kind)
        onOpenChange(false)
      }}
    />
  )
}
