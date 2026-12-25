/** One device just added: its name and the integration the hub put it under (D1256). */
import { Check } from 'lucide-react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'

export interface AddedDevice {
  readonly id: number
  readonly name: string
  /** `null`: an addon whose devices have no integration. */
  readonly integration: { readonly name: string; readonly created: boolean } | null
}

export function AddedDeviceLine({ device }: { readonly device: AddedDevice }): ReactElement {
  const { t } = useTranslation()
  const { name, integration } = device
  const text =
    integration === null
      ? t('integrations.discoveryProposals.added', '{{name}} was added.', { name })
      : integration.created
        ? t(
            'integrations.discoveryProposals.addedToNew',
            '{{name}} was added. The integration {{integration}} was created for it.',
            { name, integration: integration.name },
          )
        : t(
            'integrations.discoveryProposals.addedTo',
            '{{name}} was added to the integration {{integration}}.',
            { name, integration: integration.name },
          )
  return (
    <p role="status" className="flex items-start gap-2 text-xs text-foreground">
      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
      <span className="min-w-0 break-words">{text}</span>
    </p>
  )
}
