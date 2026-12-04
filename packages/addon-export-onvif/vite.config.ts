import { buildLibPreset } from '../../tools/build/vite-lib.preset.ts'

export default buildLibPreset({
  entries: {
    index: 'src/index.ts',
    'export-onvif.addon': 'src/export-onvif.addon.ts',
  },
  externals: 'self-contained',
})
