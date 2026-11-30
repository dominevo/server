/**
 * README and Changelog of the INSTALLED version of an addon's package, read
 * from the registry through `addons.getPackageDocs`. When an update exists the
 * changelog is read at the LATEST version and the entries newer than the
 * installed one are marked, so the operator sees what the update brings.
 */
import { type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge, useAddonsGetPackageDocs } from '@dominevo/ui-library'
import { type ChangelogEntry, entriesNewerThan, parseChangelog } from '../../lib/addon-changelog'
import { AddonMarkdown } from './render-addon-markdown'
import { PackageDocBody } from './PackageDocBody'
import type { AddonListItem } from './addon-types'

interface DocsProps {
  readonly packageName: string
  readonly version: string
  /** The version an Update installs, when there is one. */
  readonly update: string | undefined
  /** Where the installed copy came from; a local or uploaded one may differ from the registry. */
  readonly installSource?: AddonListItem['installSource']
}

/** A dev or uploaded copy: the registry docs below describe the published package, not this copy. */
function DevCopyHint({ installSource }: Pick<DocsProps, 'installSource'>): ReactElement | null {
  const { t } = useTranslation()
  if (installSource !== 'local' && installSource !== 'upload') return null
  return (
    <p className="mb-2 text-xs text-foreground-subtle" data-testid="addon-dev-copy-hint">
      {t(
        'addons.docs.devCopyHint',
        'This is a dev or uploaded copy. The text below is the published package from the registry and may differ from it.',
      )}
    </p>
  )
}

const DOC_BOX = 'max-h-[60vh] overflow-auto rounded-md border border-border bg-background p-3'

export function AddonReadmeTab({ packageName, version, installSource }: DocsProps): ReactElement {
  const { t } = useTranslation()
  const docs = useAddonsGetPackageDocs({ name: packageName, version })
  return (
    <div className={DOC_BOX} data-testid="addon-readme">
      <DevCopyHint installSource={installSource} />
      <PackageDocBody
        pending={docs.isPending}
        failed={docs.isError}
        body={docs.data?.readme}
        missing={t('addons.installDialog.missingReadme', 'This package has no README.')}
      />
    </div>
  )
}

/** The changelog entries the update would bring, or `null` while they are not known. */
export function useNewInUpdate(
  packageName: string,
  version: string,
  update: string | undefined,
): { readonly pending: boolean; readonly entries: readonly ChangelogEntry[] } {
  const latest = useAddonsGetPackageDocs(
    { name: packageName, version: update ?? version },
    { enabled: update !== undefined },
  )
  if (update === undefined) return { pending: false, entries: [] }
  const changelog = latest.data?.changelog
  if (changelog?.status !== 'ok') return { pending: latest.isPending, entries: [] }
  return {
    pending: false,
    entries: entriesNewerThan(parseChangelog(changelog.markdown).entries, version),
  }
}

export function AddonChangelogTab({
  packageName,
  version,
  update,
  installSource,
}: DocsProps): ReactElement {
  const { t } = useTranslation()
  const shownVersion = update ?? version
  const docs = useAddonsGetPackageDocs({ name: packageName, version: shownVersion })
  const newer = new Set(
    entriesNewerThan(
      docs.data?.changelog.status === 'ok'
        ? parseChangelog(docs.data.changelog.markdown).entries
        : [],
      version,
    ).map((entry) => entry.version),
  )
  return (
    <div className={DOC_BOX} data-testid="addon-changelog">
      <DevCopyHint installSource={installSource} />
      <PackageDocBody
        pending={docs.isPending}
        failed={docs.isError}
        body={docs.data?.changelog}
        missing={t('addons.installDialog.missingChangelog', 'This package has no CHANGELOG.')}
        render={(markdown) => {
          const parsed = parseChangelog(markdown)
          if (parsed.entries.length === 0) return <AddonMarkdown markdown={markdown} />
          return (
            <div className="space-y-4">
              {parsed.entries.map((entry) => (
                <div
                  key={entry.version}
                  data-testid={`changelog-entry-${entry.version}`}
                  className={
                    newer.has(entry.version)
                      ? 'rounded-md border border-warning/30 bg-warning/5 p-2'
                      : undefined
                  }
                >
                  {newer.has(entry.version) && (
                    <Badge variant="warning" size="sm">
                      {t('addons.changelog.new', 'New')}
                    </Badge>
                  )}
                  <AddonMarkdown markdown={entry.markdown} />
                </div>
              ))}
            </div>
          )
        }}
      />
    </div>
  )
}
