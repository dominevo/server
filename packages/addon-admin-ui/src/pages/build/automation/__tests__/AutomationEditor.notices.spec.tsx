/**
 * What stands beside Save: a suspected lost name warns and stops nothing; a recipe no code can be
 * generated for says why next to the disabled Save, not only in the closed code panel.
 */
import type { AutomationRecipe, CoreBlock, CoreBlockInput } from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../../i18n'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useCoreBlocksGetTraces: () => ({ data: { traces: [], lastError: null }, error: null }),
  useSystemGetSiteLocation: () => ({ data: undefined }),
}))
vi.mock('../automation-data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../automation-data')>()),
  useAutomationDevices: () => [],
}))
vi.mock('../service-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../service-catalog')>()),
  useServiceCatalog: () => ({ status: 'loading' }),
}))
vi.mock('../ActionList', () => ({ ActionList: () => null }))
vi.mock('../WhenTree', () => ({ WhenTree: () => null }))

import { AutomationEditor } from '../AutomationEditor'

const STORED: CoreBlock = {
  id: 'blk',
  name: 'Evening lights',
  code: 'stored',
  enabled: true,
  createdAt: 1,
  updatedAt: 1,
  createdBy: 'u',
  status: 'running',
  lastChangedAt: 1,
}

function open(recipe: AutomationRecipe): {
  readonly onSave: ReturnType<typeof vi.fn<(input: CoreBlockInput) => void>>
} {
  const onSave = vi.fn<(input: CoreBlockInput) => void>()
  render(
    <MemoryRouter>
      <ConfirmDialogProvider>
        <AutomationEditor
          existing={STORED}
          title="Edit"
          initialRecipe={recipe}
          saving={false}
          saveError={null}
          ejecting={false}
          onSave={onSave}
          onEject={vi.fn()}
          onCancel={vi.fn()}
        />
      </ConfirmDialogProvider>
    </MemoryRouter>,
  )
  return { onSave }
}

const saveButton = (): HTMLElement => screen.getByRole('button', { name: /^(save|salva)$/i })

const LOST: AutomationRecipe = {
  when: { kind: 'manual' },
  actions: [
    { kind: 'wait', seconds: 1 },
    { kind: 'code', code: "await readField(7, 'switch', 'on')" },
  ],
}

const NO_CODE: AutomationRecipe = {
  when: {
    kind: 'device-is',
    deviceId: 7,
    cap: 'temperature-sensor',
    fieldPath: 'value',
    operator: 'gt',
    value: { value: 20, unit: 'kWh' },
  },
  actions: [{ kind: 'wait', seconds: 1 }],
}

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('AutomationEditor notices', () => {
  it('a suspected lost name is a warning with the step and the word, and Save still saves', () => {
    const { onSave } = open(LOST)
    const warning = screen.getByTestId('automation-lost-names')
    expect(warning).toHaveTextContent('Step 2')
    expect(warning).toHaveTextContent('readField')
    expect(saveButton()).toBeEnabled()
    fireEvent.click(saveButton())
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0]?.[0].code).toContain('readField')
  })

  it('the warning is in the person’s language', async () => {
    await i18n.changeLanguage('it')
    open(LOST)
    expect(screen.getByTestId('automation-lost-names')).toHaveTextContent('Il passo 2')
  })

  it('a step that names nothing lost has no warning', () => {
    open({ ...LOST, actions: [{ kind: 'code', code: 'await sleep(5)' }] })
    expect(screen.queryByTestId('automation-lost-names')).toBeNull()
    expect(saveButton()).toBeEnabled()
  })

  it('a recipe no code can be generated for says why beside the disabled Save', () => {
    open(NO_CODE)
    expect(saveButton()).toBeDisabled()
    expect(screen.getByTestId('automation-no-code')).toHaveTextContent('it takes no unit')
  })
})
