/**
 * Every href of the customization UI (D676), in ONE place — a link spelled in
 * two components is two links that drift. These are react-router paths,
 * resolved against `routerBasename()`, never fetched.
 */
import { DEVICE_CUSTOMIZE_TAB_ID } from '@dominevo/types'

export const CUSTOMIZE_TAB_ID = DEVICE_CUSTOMIZE_TAB_ID

export const NEW_COMPOSITION_PATH = '/automations/compositions/new' // hub-path-ok: react-router path
export const COMPOSITION_EDITOR_ROUTE = '/automations/compositions/:blockId' // hub-path-ok: router pattern
/** `/automations` with the Custom Device tab selected (compositions list). */
export const BUILD_CUSTOM_DEVICE_PATH = '/automations?tab=custom-device' // hub-path-ok: react-router path

/** The device page and its Customize tab: built ONLY by `@dominevo/types` (guard `check-device-path-single-builder`). */
export { devicePath, customizeDevicePath as customizePath } from '@dominevo/types'

export function compositionEditorPath(blockId: string): string {
  return `/automations/compositions/${encodeURIComponent(blockId)}` // hub-path-ok: react-router path
}

/** Query keys a create link sets on the Build-your-self dialog. */
export const CREATE_TEMPLATE_PARAM = 'template'
export const CREATE_TERMINAL_PARAM = 'terminalId'

/** Build-your-self, opened on the Terminal camera template with this terminal picked. */
export function terminalCameraCreatePath(terminalId: string): string {
  const params = new URLSearchParams({
    tab: 'custom-device',
    new: 'helper',
    [CREATE_TEMPLATE_PARAM]: 'terminal',
    [CREATE_TERMINAL_PARAM]: terminalId,
  })
  return `/automations?${params.toString()}` // hub-path-ok: react-router path
}
