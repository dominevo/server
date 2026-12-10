/**
 * Fixture page for the pickers W7b moved onto the selector core: the training
 * base-model list, the History points select and the benchmark device picker.
 * Not an admin route: `ui:shots` mounts it for `/selector-w7b-preview`;
 * `?open=points|device` opens one, so the sheet (compact window) or the popover
 * (regular window) is what the shot measures. Invented data only.
 */
import i18n from '@admin/i18n'
import { bridgeUiText } from '@admin/i18n/ui-text-bridge'
import { ThemeProvider, TrainingBaseModelPicker, UiTextProvider } from '@dominevo/ui-library'
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { PointsSelect } from '../../../../packages/ui-library/src/composites/device-history/PointsSelect'
import { SingleDeviceSelector } from '../../../../packages/addon-benchmark/src/components/DeviceSelector'

const MODELS = [
  {
    modelId: 'det-m-640',
    label: 'Detector medium @640',
    recommended: true,
    placements: [
      { nodeId: 'hub', deviceKey: 'npu', label: 'NPU' },
      { nodeId: 'garage', deviceKey: 'npu', label: 'NPU' },
    ],
  },
  {
    modelId: 'det-m-320',
    label: 'Detector medium @320',
    placements: [{ nodeId: 'hub', deviceKey: 'gpu', label: 'iGPU' }],
  },
  { modelId: 'det-t-320', label: 'Detector tiny @320', placements: [] },
]

const POINTS = ['Temperature', 'Humidity', 'Pressure', 'Battery'].map((label) => ({
  id: label.toLowerCase(),
  label,
}))

const DEVICES = [
  { key: 'openvino:npu', label: 'NPU', available: true, enabled: true },
  { key: 'openvino:gpu', label: 'iGPU', available: true, enabled: true },
  { key: 'cpu', label: 'CPU', available: false, enabled: false },
]

function Cell({ title, children }: { title: string; children: ReactElement }): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-caption uppercase tracking-wide text-foreground-subtle">{title}</span>
      {children}
    </div>
  )
}

function useOpen(root: React.RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('open')
    const cell = root.current?.querySelector<HTMLElement>(`[data-w7b="${wanted ?? ''}"]`)
    if (cell === null || cell === undefined) return
    const timer = window.setTimeout(() => cell.querySelector<HTMLElement>('button')?.click(), 400)
    return () => window.clearTimeout(timer)
  }, [root])
}

export function SelectorW7bPreview(): ReactElement {
  const root = useRef<HTMLDivElement>(null)
  const [models, setModels] = useState<readonly string[]>(['det-m-640'])
  const [off, setOff] = useState<ReadonlySet<string>>(new Set(['battery']))
  const [device, setDevice] = useState<string | null>('openvino:npu')
  useOpen(root)
  return (
    <UiTextProvider t={bridgeUiText(i18n.t.bind(i18n))}>
      <ThemeProvider>
        <main ref={root} className="min-h-dvh bg-background p-4 text-foreground">
          <h1 className="mb-4 text-title font-medium">Pickers on the selector core</h1>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            <div data-w7b="models">
              <Cell title="training base models">
                <TrainingBaseModelPicker
                  models={MODELS}
                  clusterRootModelIds={['det-m-640']}
                  value={models}
                  onChange={setModels}
                />
              </Cell>
            </div>
            <div data-w7b="points">
              <Cell title="history points">
                <PointsSelect points={POINTS} off={off} onChange={setOff} testId="pts" />
              </Cell>
            </div>
            <div data-w7b="device">
              <Cell title="benchmark device">
                <SingleDeviceSelector
                  value={device}
                  onChange={setDevice}
                  devices={DEVICES}
                  liveKey="openvino:gpu"
                />
              </Cell>
            </div>
          </div>
        </main>
      </ThemeProvider>
    </UiTextProvider>
  )
}
