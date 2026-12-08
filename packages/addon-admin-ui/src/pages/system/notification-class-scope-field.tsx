/**
 * A rule's detection-class scope as ONE field (D641): the scope pre-selector
 * (`RuleScopeSelector`) over the SAME selection shell the devices use — the
 * class taxonomy (`class-picker-items.ts`) grouped by category, searchable,
 * the picked classes in a tray with a remove, All/None per category.
 *
 * `conditions.classes` is Only, `conditions.classesExclude` is Except; the two
 * catalog rows (wire ids, unchanged) render here as one field.
 *
 * The groups ARE the taxonomy categories. A stored class the taxonomy does not
 * list is a removable row ("not in the class list"), never dropped (D49). A hub with no taxonomy keeps the free-text input.
 */

import type { NcTaxonomy } from '@dominevo/types'
import { useMemo } from 'react'
import { useScopeItems } from '@dominevo/ui-library'
import { classGroupOf, classPickerItems } from './class-picker-items'
import { TagListField } from './notification-condition-widgets'
import type { RuleScopeDraft } from './rule-scope-model'
import { RuleScopeSelector } from './RuleScopeSelector'
import { useTranslation } from 'react-i18next'

export interface ClassScopeFieldProps {
  readonly taxonomy: NcTaxonomy | undefined
  readonly scope: RuleScopeDraft<string>
  readonly onChange: (next: RuleScopeDraft<string>) => void
  /** The hub serves `classesExclude` for this rule (D641). */
  readonly exceptOffered: boolean
}

export function ClassScopeField({
  taxonomy,
  scope,
  onChange,
  exceptOffered,
}: ClassScopeFieldProps) {
  const { t } = useTranslation()
  const items = useMemo(() => classPickerItems(taxonomy), [taxonomy])
  const listItems = useScopeItems(items ?? [], { groupOf: classGroupOf })
  const labels = useMemo(() => new Map((items ?? []).map((item) => [item.id, item.name])), [items])
  return (
    <RuleScopeSelector
      draft={scope}
      onChange={onChange}
      exceptOffered={exceptOffered}
      plural="classes"
      describe={(id) => labels.get(id) ?? id}
      testId="rule-class-scope"
      pick={() =>
        items === null
          ? {
              kind: 'custom',
              render: (value, change) => (
                <TagListField
                  value={value}
                  placeholder={t('system.notificationClassScopeField.addValue', 'Add value…')}
                  onChange={change}
                />
              ),
            }
          : {
              kind: 'list',
              list: {
                items: listItems,
                listState: 'answered',
                emptyMeansAll: true,
                noun: 'class',
                testId: 'class-picker',
              },
            }
      }
    />
  )
}
