/**
 * Fixture page for the floating boot-probe notice, over page-like content.
 * Not an admin route: `ui:shots` mounts it when the path is
 * `/boot-probe-banner-preview`.
 */
import { ThemeProvider } from '@dominevo/ui-library'
import type { ReactElement } from 'react'
import { I18nextProvider } from 'react-i18next'
import i18n from '../../../../packages/addon-admin-ui/src/i18n/index'
import { BootProbeBanner } from '../../../../packages/addon-admin-ui/src/components/system/BootProbeBanner'

const ROWS = Array.from({ length: 8 }, (_, i) => `Node ${String(i + 1)}`)

export function BootProbeBannerPreview(): ReactElement {
  return (
    <I18nextProvider i18n={i18n}>
      <ThemeProvider>
        <div className="min-h-screen bg-background p-4">
          <div className="flex flex-col gap-3">
            {ROWS.map((row) => (
              <div
                key={row}
                className="rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground"
              >
                {row}
              </div>
            ))}
          </div>
          <BootProbeBanner
            error="System.awaitConnected: probe timed out after 15000ms"
            onDismiss={() => undefined}
          />
        </div>
      </ThemeProvider>
    </I18nextProvider>
  )
}
