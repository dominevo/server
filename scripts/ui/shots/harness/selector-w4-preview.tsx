/**
 * Fixture page for the hand-rolled lists that moved onto the selector core:
 * the icon picker, the tag input's suggestions and the compact batch-actions
 * menu. Not an admin route: `ui:shots` mounts it for `/selector-w4-preview`;
 * `?open=icon|tags|batch` opens one, so the sheet (compact window) or the
 * popover (regular window) is what the shot measures. Invented data only.
 */
import i18n from '@admin/i18n'
import { bridgeUiText } from '@admin/i18n/ui-text-bridge'
import {
  ConfirmDialogProvider,
  IconPicker,
  SelectorInlineList,
  TagInput,
  ThemeProvider,
  trpc,
  UiTextProvider,
} from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MapPin } from 'lucide-react'
import { DeviceBatchActionsBar } from '../../../../packages/ui-library/src/composites/device-table/batch-actions-bar'
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { fakeClient } from './stubs/transport'

const LABELS = {
  trigger: 'Change the icon',
  panel: 'Icon',
  searchPlaceholder: 'Search icons',
  clear: 'No icon',
  noMatches: 'Nothing matches',
}

const tIt = i18n.getFixedT('it')
const FIELD_OPTIONS = Array.from({ length: 12 }, (_, i) => ({
  value: `temp.field${String(i)}`,
  label: `temp.field${String(i)}`,
}))

/** The source picker's field list in Italian: nothing to pick, or a search with no hit. */
function FieldsList({ empty }: { empty: boolean }): ReactElement {
  return (
    <SelectorInlineList
      kind="single"
      label={tIt('customize.picker.fields')}
      options={empty ? [] : FIELD_OPTIONS}
      onPick={() => undefined}
      emptyMessage={tIt('customize.picker.noFields')}
      labels={{
        searchPlaceholder: tIt('customize.picker.searchFields'),
        noMatches: tIt('customize.picker.noFieldMatches'),
      }}
    />
  )
}

function Cell({ title, children }: { title: string; children: ReactElement }): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-caption uppercase tracking-wide text-foreground-subtle">{title}</span>
      {children}
    </div>
  )
}

/** Open the wanted control the way an operator would: a click, or typing into the box. */
function useOpen(root: React.RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('open')
    const cell = root.current?.querySelector<HTMLElement>(`[data-w4="${wanted ?? ''}"]`)
    if (cell === null || cell === undefined) return
    const timer = window.setTimeout(() => {
      if (wanted === 'fields-nomatch') {
        const box = cell.querySelector<HTMLInputElement>('input')
        if (box === null) return
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        set?.call(box, 'zzz')
        box.dispatchEvent(new Event('input', { bubbles: true }))
      } else if (wanted === 'tags') {
        const box = cell.querySelector<HTMLInputElement>('input')
        if (box === null) return
        box.focus()
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        set?.call(box, 'ga')
        box.dispatchEvent(new Event('input', { bubbles: true }))
      } else {
        cell.querySelector<HTMLElement>('button')?.click()
      }
    }, 400)
    return () => window.clearTimeout(timer)
  }, [root])
}

export function SelectorW4Preview(): ReactElement {
  const root = useRef<HTMLDivElement>(null)
  const [tags, setTags] = useState<string[]>(['Night'])
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  )
  const [trpcClient] = useState(() => fakeClient())
  useOpen(root)
  return (
    <UiTextProvider t={bridgeUiText(i18n.t.bind(i18n))}>
      <trpc.Provider client={trpcClient} queryClient={client}>
        <QueryClientProvider client={client}>
          <ThemeProvider>
            <ConfirmDialogProvider>
              <div ref={root} className="min-h-dvh bg-background p-4 text-foreground">
                <h1 className="mb-4 text-title font-medium">
                  Hand-rolled lists on the selector core
                </h1>
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                  <div data-w4="icon">
                    <Cell title="icon picker">
                      <IconPicker
                        value={null}
                        onPick={() => undefined}
                        fallbackGlyph={MapPin}
                        labels={LABELS}
                      />
                    </Cell>
                  </div>
                  <div data-w4="tags">
                    <Cell title="tag input">
                      <TagInput value={tags} onChange={setTags} label="Tags" />
                    </Cell>
                  </div>
                  <div data-w4="fields-empty">
                    <Cell title="source picker fields, none pickable (it)">
                      <FieldsList empty />
                    </Cell>
                  </div>
                  <div data-w4="fields-nomatch">
                    <Cell title="source picker fields, no search hit (it)">
                      <FieldsList empty={false} />
                    </Cell>
                  </div>
                  <div data-w4="batch">
                    <Cell title="batch actions, compact menu (below sm)">
                      <DeviceBatchActionsBar
                        selectedIds={new Set([1, 2, 3])}
                        onClear={() => undefined}
                        remove={() => undefined}
                        disable={() => undefined}
                        enable={() => undefined}
                      />
                    </Cell>
                  </div>
                </div>
              </div>
            </ConfirmDialogProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </trpc.Provider>
    </UiTextProvider>
  )
}
