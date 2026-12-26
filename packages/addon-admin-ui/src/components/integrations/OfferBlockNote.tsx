/** The line under a found device that cannot be added: what it already is, or which integration is off. */
import { devicePath } from '@dominevo/types'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { OfferBlock } from './offer-block'

interface OfferBlockNoteProps {
  readonly block: OfferBlock
  /** Leaves the modal before the link navigates. */
  readonly onNavigate?: () => void
}

export function OfferBlockNote({ block, onNavigate }: OfferBlockNoteProps): ReactElement {
  const { t } = useTranslation()
  if (block.kind === 'off') {
    return (
      <p className="break-words text-caption text-warning" data-testid="offer-block">
        {t(
          'integrations.offer.integrationOff',
          'The integration {{name}} is off. Turn it on to add this device.',
          { name: block.name },
        )}
      </p>
    )
  }
  const { name, integration } = block
  return (
    <p className="break-words text-caption" data-testid="offer-block">
      <Link
        to={devicePath(block.deviceId)}
        className="text-primary-text hover:underline"
        {...(onNavigate !== undefined ? { onClick: onNavigate } : {})}
      >
        {integration === null
          ? t('integrations.offer.addedAs', 'Already added as {{name}}', { name })
          : t('integrations.offer.addedAsIn', 'Already added as {{name}} ({{integration}})', {
              name,
              integration,
            })}
      </Link>
    </p>
  )
}
