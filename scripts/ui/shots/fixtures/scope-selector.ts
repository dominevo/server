/**
 * The scope selector (all, or only some): the notification rule editor's
 * Devices tab (`/notifications?tab=rules&rule=rule-door&editTab=devices`, step
 * `click:[data-testid=scope-mode-only]`). Load it with `areas` (the devices)
 * and `notification-rules`. Every device answers the rule's compatibility read,
 * so the list is the fleet; the second read is the template catalog the editor
 * wants before it draws the tab. Invented data only.
 */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'scope-selector',
  description:
    'Scope selector: all eleven devices of the areas fixture are compatible with the rule',
  handlers: {
    'deviceManager.listDeviceIdsByCaps': [201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 211],
    'notificationRules.getTemplateCatalog': { vars: [] },
    'preferences.get': {},
  },
})
