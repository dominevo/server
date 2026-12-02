import { buildLibPreset } from '../../tools/build/vite-lib.preset.ts'

export default buildLibPreset({
  entries: {
    index: 'src/index.ts',
    'media-library.addon': 'src/media-library.addon.ts',
  },
  externals: 'self-contained',
})
