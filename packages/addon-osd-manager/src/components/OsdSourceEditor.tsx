import { useMemo, type ReactNode } from 'react'
import { DeviceTemplateField, Select } from '@dominevo/ui-library'
import type { OsdNamedTemplate, OsdSource } from '@dominevo/types'
import { useT } from '../i18n/index.js'
import { choiceOfSource, sourceOfChoice, type OsdSourceChoice } from '../ui/osd-page-model.js'

function isSourceChoice(value: string): value is OsdSourceChoice {
  return value === 'none' || value === 'namedTemplate' || value === 'value'
}

interface OsdSourceEditorProps {
  readonly deviceId: number
  readonly source: OsdSource
  readonly templates: readonly OsdNamedTemplate[]
  readonly onChange: (next: OsdSource) => void
  /** Suffix of the field ids: a slot id, or `virtual-<layer id>`. */
  readonly fieldKey: string
  /** Test id of the value field. */
  readonly valueTestId: string
}

/** The source choice and the control that choice needs: shared by a slot and a virtual layer. */
export function OsdSourceEditor({
  deviceId,
  source,
  templates,
  onChange,
  fieldKey,
  valueTestId,
}: OsdSourceEditorProps): ReactNode {
  const { t } = useT()
  const choice = choiceOfSource(source)

  const choiceOptions = useMemo(
    () => [
      { value: 'none', label: t('source.choice.none') },
      { value: 'namedTemplate', label: t('source.choice.namedTemplate') },
      { value: 'value', label: t('source.choice.value') },
    ],
    [t],
  )
  const templateOptions = useMemo(
    () => templates.map((tpl) => ({ value: tpl.id, label: tpl.name || tpl.id })),
    [templates],
  )

  return (
    <div className="space-y-2" data-testid="osd-layer-body">
      <Select
        id={`osd-source-choice-${fieldKey}`}
        aria-label={t('source.label')}
        value={choice}
        options={choiceOptions}
        onChange={(e) => {
          const next = e.target.value
          if (!isSourceChoice(next)) return
          onChange(sourceOfChoice(next, source, templates))
        }}
      />

      {choice === 'none' ? (
        <p className="text-xs text-foreground-subtle" data-testid="osd-source-none-hint">
          {t('source.noneHint')}
        </p>
      ) : null}

      {choice === 'namedTemplate' ? (
        <div>
          {templateOptions.length === 0 ? (
            <p className="text-xs text-foreground-muted">{t('source.noTemplates')}</p>
          ) : (
            <Select
              id={`osd-source-template-${fieldKey}`}
              aria-label={t('source.namedTemplate')}
              value={source.kind === 'template' ? source.templateId : ''}
              options={templateOptions}
              onChange={(e) => onChange({ kind: 'template', templateId: e.target.value })}
            />
          )}
        </div>
      ) : null}

      {choice === 'value' ? (
        <DeviceTemplateField
          label={t('source.text')}
          value={source.kind === 'static' ? source.text : ''}
          onChange={(text) => onChange({ kind: 'static', text })}
          accepts="any"
          multiline
          thisDevice={{ deviceId }}
          testId={valueTestId}
        />
      ) : null}
    </div>
  )
}
