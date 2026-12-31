/**
 * The one cluster setting of the shared automation host (D1339), and the way back: off, every
 * automation has a process of its own again from the next converge. Nothing stored changes.
 */
import type { ConfigSection } from '@dominevo/types'
import { z } from 'zod'

export const SharedHostSettingsSchema: z.ZodObject<{
  sharedAutomationHost: z.ZodOptional<z.ZodBoolean>
}> = z.object({ sharedAutomationHost: z.boolean().optional() })

export const SHARED_HOST_SETTINGS_SECTION: ConfigSection = {
  id: 'automation-host',
  title: 'Automations',
  titleKey: 'server:globalSettings.s_automation_host.title',
  description: 'How the automations made in the app run on the hub.',
  descriptionKey: 'server:globalSettings.s_automation_host.description',
  fields: [
    {
      key: 'sharedAutomationHost',
      type: 'boolean',
      label: 'Run links and automations in one process',
      labelKey: 'server:globalSettings.s_automation_host.shared.label',
      description:
        'On: device links and the automations made in the editor share one process. One that fails stops alone. Off: each has a process of its own, which uses more memory. Scripts and automations with a code step always have their own.',
      descriptionKey: 'server:globalSettings.s_automation_host.shared.description',
      default: true,
    },
  ],
}

/** On unless the operator switched it off. */
export function sharedHostEnabled(stored: z.infer<typeof SharedHostSettingsSchema>): boolean {
  return stored.sharedAutomationHost !== false
}
