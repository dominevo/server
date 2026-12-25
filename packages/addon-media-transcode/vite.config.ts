import { buildLibPreset } from '../../tools/build/vite-lib.preset.ts'

export default buildLibPreset({
  entries: {
    index: 'src/index.ts',
    'media-transcode.addon': 'src/media-transcode.addon.ts',
  },
  externals: 'self-contained',
})
