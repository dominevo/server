import { buildLibPreset } from '../../tools/build/vite-lib.preset.ts'

/** `ssh2` stays a runtime resolve: it is in the preset's native set (optional accelerators). */
export default buildLibPreset({
  entries: {
    index: 'src/index.ts',
    'net-tools.addon': 'src/net-tools.addon.ts',
  },
  externals: 'self-contained',
})
