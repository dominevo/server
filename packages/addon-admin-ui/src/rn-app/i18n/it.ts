import { DEVICES_IT } from './strings/devices.js'
import { FORM_IT } from './strings/form.js'
import { HOME_IT } from './strings/home.js'
import { INTEGRATIONS_IT } from './strings/integrations.js'
import { SETTINGS_IT } from './strings/settings.js'
import { SHELL_IT } from './strings/shell.js'
import { SYSTEM_IT } from './strings/system.js'
import type { AdminCatalog } from './translate.js'

export const IT: AdminCatalog = {
  locale: 'it',
  strings: {
    ...SHELL_IT,
    ...HOME_IT,
    ...DEVICES_IT,
    ...INTEGRATIONS_IT,
    ...SYSTEM_IT,
    ...SETTINGS_IT,
    ...FORM_IT,
  },
}
