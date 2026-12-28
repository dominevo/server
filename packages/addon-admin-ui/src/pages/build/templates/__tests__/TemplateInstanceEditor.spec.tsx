import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type AutomationRecipe,
  AutomationTemplatePayloadSchema,
  type CoreBlock,
  instantiateAutomationTemplate,
} from '@dominevo/types'
import i18n from '../../../../i18n'
vi.mock('../../automation/automation-data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../automation/automation-data')>()),
  useAutomationDevices: () => [],
}))

import { TemplateInstanceEditor } from '../TemplateInstanceEditor'

const PAYLOAD = AutomationTemplatePayloadSchema.parse({
  version: 1,
  body: {
    when: {
      kind: 'device-becomes',
      deviceId: 5,
      cap: 'motion',
      fieldPath: 'detected',
      becomes: true,
    },
    actions: [{ kind: 'wait', seconds: 300 }],
  },
  inputs: [{ kind: 'duration', key: 'delay', label: 'Delay', min: 1, max: 3600 }],
  bindings: [{ kind: 'value', input: 'delay', path: ['actions', 0, 'seconds'] }],
})

function mount(onSave: (input: unknown) => void, initialValues = {}): void {
  render(
    <ConfirmDialogProvider>
      <TemplateInstanceEditor
        templateId="tpl-1"
        templateName="Motion"
        payload={PAYLOAD}
        existing={null}
        currentRecipe={null}
        initialName="Lamp"
        initialValues={initialValues}
        storedProblems={[]}
        saving={false}
        saveError={null}
        onSave={onSave}
        onCancel={vi.fn()}
      />
    </ConfirmDialogProvider>,
  )
}

describe('TemplateInstanceEditor', () => {
  it('shows a problem for a missing required input and does not save', () => {
    const onSave = vi.fn()
    mount(onSave)
    fireEvent.click(screen.getByTestId('template-instance-save'))
    expect(onSave).not.toHaveBeenCalled()
    const expanded = instantiateAutomationTemplate('tpl-1', PAYLOAD, {})
    if (expanded.ok) throw new Error('expected a missing-input problem')
    const detail = expanded.problems.find((p) => p.input === 'delay')?.detail
    expect(detail).toBeTruthy()
    expect(screen.getByText(detail ?? '')).toBeTruthy()
  })

  it('expands the filled inputs and saves the block', () => {
    const onSave = vi.fn()
    mount(onSave, { delay: 60 })
    fireEvent.click(screen.getByTestId('template-instance-save'))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ name: 'Lamp' })
  })
})

/** The steps name a part of the engine that newer code cannot reach. */
const LOST_BODY: AutomationRecipe = {
  when: { kind: 'manual' },
  actions: [
    { kind: 'wait', seconds: 1 },
    { kind: 'code', code: "await readField(7, 'switch', 'on')" },
  ],
}
const FINE_BODY: AutomationRecipe = {
  when: { kind: 'manual' },
  actions: [{ kind: 'wait', seconds: 1 }],
}

function openStored(
  body: AutomationRecipe,
  templateBody: AutomationRecipe | null,
): ReturnType<typeof vi.fn> {
  const onSave = vi.fn()
  const existing: CoreBlock = {
    id: 'blk',
    name: 'Lamp',
    code: 'an earlier generator wrote this',
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'u',
    status: 'running',
    lastChangedAt: 1,
  }
  render(
    <ConfirmDialogProvider>
      <TemplateInstanceEditor
        templateId="tpl-1"
        templateName={templateBody === null ? null : 'Motion'}
        payload={
          templateBody === null
            ? null
            : AutomationTemplatePayloadSchema.parse({
                version: 1,
                body: templateBody,
                inputs: [],
                bindings: [],
              })
        }
        existing={existing}
        currentRecipe={{ ...body, template: { templateId: 'tpl-1', values: {} } }}
        initialName="Lamp"
        initialValues={{}}
        storedProblems={[]}
        saving={false}
        saveError={null}
        onSave={onSave}
        onCancel={vi.fn()}
      />
    </ConfirmDialogProvider>,
  )
  return onSave
}

describe('TemplateInstanceEditor with a step that seems to use a lost name', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('warns beside Save with the step and the word, and still saves', () => {
    const onSave = openStored(FINE_BODY, LOST_BODY)
    const warning = screen.getByTestId('automation-lost-names')
    expect(warning).toHaveTextContent('Step 2')
    expect(warning).toHaveTextContent('readField')
    fireEvent.click(screen.getByTestId('template-instance-save'))
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('says it in Italian too', async () => {
    await i18n.changeLanguage('it')
    openStored(FINE_BODY, LOST_BODY)
    expect(screen.getByTestId('automation-lost-names')).toHaveTextContent('Il passo 2')
  })

  it('convert warns in its question and does not promise that nothing changes', async () => {
    // the template is fine: only what convert keeps has the step
    const onSave = openStored(LOST_BODY, FINE_BODY)
    expect(screen.queryByTestId('automation-lost-names')).toBeNull()
    fireEvent.click(screen.getByTestId('template-instance-convert'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('automation-lost-names')).toHaveTextContent('readField')
    expect(dialog).not.toHaveTextContent('keeps running as it is')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Convert to a free automation' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
  })

  it('a template that is gone: the only choice left, convert, is warned about in the form', () => {
    openStored(LOST_BODY, null)
    expect(screen.getByTestId('automation-lost-names')).toHaveTextContent('readField')
  })

  it('with no such step convert promises that it keeps running, and nothing warns', async () => {
    openStored(FINE_BODY, FINE_BODY)
    fireEvent.click(screen.getByTestId('template-instance-convert'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('keeps running as it is')
    expect(screen.queryByTestId('automation-lost-names')).toBeNull()
  })
})
