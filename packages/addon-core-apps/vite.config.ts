import { buildLibPreset } from '../../tools/build/vite-lib.preset.ts'

export default buildLibPreset({
  entries: {
    index: 'src/index.ts',
    'core-apps.addon': 'src/core-apps.addon.ts',
  },
  externals: 'self-contained',
})
