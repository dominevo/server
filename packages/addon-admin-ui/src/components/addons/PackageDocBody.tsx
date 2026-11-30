/**
 * One package document (README or CHANGELOG) as `addons.getPackageDocs`
 * answers it. Shared by the install dialog and the addon detail window.
 *
 * The three states are kept apart: the query is still pending (spinner), it
 * failed (an error), or it ANSWERED — and an answer of "this package has no
 * such file" is not an error and not a spinner (D315).
 */
import type { JSX, ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AddonMarkdown } from './render-addon-markdown'

export interface PackageDocPart {
  readonly status: 'ok' | 'missing' | 'error'
  readonly markdown?: string
  readonly message?: string
}

export interface PackageDocBodyProps {
  readonly pending: boolean
  readonly failed: boolean
  readonly body: PackageDocPart | undefined
  /** What to say when the package has no such file. */
  readonly missing: string
  /** Rendered instead of the markdown when the document is there (a custom view). */
  readonly render?: (markdown: string) => ReactNode
}

export function PackageDocBody({
  pending,
  failed,
  body,
  missing,
  render,
}: PackageDocBodyProps): JSX.Element {
  const { t } = useTranslation()
  if (pending) {
    return (
      <div className="flex items-center gap-2 py-6 text-xs text-foreground-subtle">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {t('addons.installDialog.loadingDocument', 'Loading…')}
      </div>
    )
  }
  if (failed || body === undefined) {
    return (
      <p className="py-4 text-xs text-danger">
        {t(
          'addons.installDialog.couldNotLoadDocument',
          'Could not load this file from the registry.',
        )}
      </p>
    )
  }
  if (body.status === 'ok' && body.markdown !== undefined) {
    return render !== undefined ? (
      <>{render(body.markdown)}</>
    ) : (
      <AddonMarkdown markdown={body.markdown} />
    )
  }
  if (body.status === 'error') {
    return (
      <p className="py-4 text-xs text-danger">
        {t('addons.installDialog.documentError', 'Could not load this file. {{message}}', {
          message: body.message ?? '',
        })}
      </p>
    )
  }
  return <p className="py-4 text-xs text-foreground-subtle">{missing}</p>
}
