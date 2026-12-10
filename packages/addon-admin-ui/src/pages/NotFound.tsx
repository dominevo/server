import { SearchX } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { EmptyState } from '@dominevo/ui-library'

/**
 * What an address nothing declares renders. Mounted inside `AppLayout`, so the
 * sidebar stays visible; the only way out it offers is Home.
 */
export function NotFoundPage() {
  const { t } = useTranslation()
  return (
    <EmptyState
      icon={SearchX}
      title={t('notFound.title', 'Page not found')}
      description={t('notFound.description', 'This address does not match any page.')}
      action={
        <Link to="/home" className="text-sm text-primary-text hover:underline">
          {t('notFound.goHome', 'Go to Home')}
        </Link>
      }
    />
  )
}
