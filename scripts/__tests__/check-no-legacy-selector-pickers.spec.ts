import { describe, expect, it } from 'vitest'
import { findViolations } from '../check-no-legacy-selector-pickers.js'

describe('check-no-legacy-selector-pickers', () => {
  it('accepts the unified pickers', () => {
    expect(
      findViolations([
        {
          path: 'packages/addon-admin-ui/src/pages/a.tsx',
          text: "import { CommandPicker } from '../components/device-do-action/CommandPicker'\nimport { CommandField } from '@dominevo/ui-library'\n",
        },
      ]),
    ).toEqual([])
  })

  it('refuses each deleted picker, by module or by name', () => {
    const texts = [
      "import { ActionPicker } from '../components/device-do-action/ActionPicker'\n",
      "import { DeviceActionPicker } from '@dominevo/ui-library'\n",
      "import { x } from './source-selector/source-selector-columns'\n",
      "import { y } from './source-selector-steps'\n",
    ]
    for (const text of texts) {
      expect(findViolations([{ path: 'packages/addon-admin-ui/src/b.tsx', text }])).toHaveLength(1)
    }
  })

  it('refuses a re-export and a dynamic import of a deleted picker', () => {
    const texts = [
      "export { DeviceActionPicker } from '@dominevo/ui-library'\n",
      "export * from './ActionPicker'\n",
      "const lazy = () => import('./source-selector-columns')\n",
    ]
    for (const text of texts) {
      expect(findViolations([{ path: 'packages/addon-admin-ui/src/c.tsx', text }])).toHaveLength(1)
    }
  })
})
