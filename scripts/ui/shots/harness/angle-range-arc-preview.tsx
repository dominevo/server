/**
 * Fixture page for the angle range arc. Not an admin route: `ui:shots` mounts it
 * for the path `/angle-range-arc-preview`: the horizontal and the vertical arc
 * of a fan axis (step 5, narrowest span 30) beside each other, each holding its
 * own committed range.
 */
import i18n from '@admin/i18n'
import { bridgeUiText } from '@admin/i18n/ui-text-bridge'
import { AngleRangeArc, UiTextProvider } from '@dominevo/ui-library'
import { type ReactElement, useMemo, useState } from 'react'

const BOUNDS = { min: -60, max: 60, step: 5, minSpan: 30 } as const

export function AngleRangeArcPreview(): ReactElement {
  const theme = sessionStorage.getItem('ui-shots:theme') === 'dark' ? 'dark' : 'light'
  const t = useMemo(() => bridgeUiText(i18n.cloneInstance({ lng: 'en' }).t), [])
  const [h, setH] = useState({ from: -25, to: 30 })
  const [v, setV] = useState({ from: -20, to: 20 })
  return (
    <UiTextProvider t={t}>
      <main
        className={`${theme} flex min-h-screen flex-wrap content-start items-start gap-6 bg-background p-4 text-foreground`}
      >
        <section className="w-72 rounded-xl border border-border bg-surface p-3">
          <AngleRangeArc
            {...BOUNDS}
            {...h}
            ariaLabel="Horizontal oscillation"
            testId="arc-h"
            onCommit={setH}
          />
        </section>
        <section className="w-56 rounded-xl border border-border bg-surface p-3">
          <AngleRangeArc
            {...BOUNDS}
            {...v}
            orientation="vertical"
            ariaLabel="Vertical oscillation"
            testId="arc-v"
            onCommit={setV}
          />
        </section>
      </main>
    </UiTextProvider>
  )
}
