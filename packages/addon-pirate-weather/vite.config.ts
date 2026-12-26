import { buildLibPreset } from '../../tools/build/vite-lib.preset.ts'

export default buildLibPreset({
  entries: {
    index: 'src/index.ts',
    'pirate-weather.addon': 'src/pirate-weather.addon.ts',
  },
  externals: 'self-contained',
})
