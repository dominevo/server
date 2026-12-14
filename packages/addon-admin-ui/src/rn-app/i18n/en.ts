import { DEVICES_EN } from './strings/devices.js'
import { FORM_EN } from './strings/form.js'
import { HOME_EN } from './strings/home.js'
import { INTEGRATIONS_EN } from './strings/integrations.js'
import { SETTINGS_EN } from './strings/settings.js'
import { SHELL_EN } from './strings/shell.js'
import { SYSTEM_EN } from './strings/system.js'
import type { AdminCatalog } from './translate.js'

/** English: the fallback every other catalog is checked against. One strings file per section. */
export const EN: AdminCatalog = {
  locale: 'en',
  strings: {
    ...SHELL_EN,
    ...HOME_EN,
    ...DEVICES_EN,
    ...INTEGRATIONS_EN,
    ...SYSTEM_EN,
    ...SETTINGS_EN,
    ...FORM_EN,
  },
}
