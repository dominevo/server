/**
 * Fixture page for the scenes of a climate device, by mode and by what it is doing (planning#1639,
 * D1275). Not an admin route: `ui:shots` mounts it when the path is `/climate-scenes-preview`. Every
 * scene is drawn from the hero model the hub would send, once large and once in a DeviceRow.
 */
import { Badge, DeviceRow, HeroCardA, HeroScene, ThemeProvider } from '@dominevo/ui-library'
import type { ReactElement } from 'react'
import { DeviceRole } from '../../../../packages/types/src/device/device-type.ts'
import { sceneOf } from '../../../../packages/ui-library/src/composites/hero-model/hero-model-view'
import { climateHeroModel } from '../fixtures/_climate-hero.ts'

const DOING: readonly (readonly [mode: string, action: string])[] = [
  ['heat', 'heating'],
  ['heat', 'idle'],
  ['cool', 'cooling'],
  ['cool', 'idle'],
  ['dry', 'drying'],
  ['fan_only', 'fan'],
  ['auto', 'idle'],
  ['off', 'off'],
]

const CASES = [
  { kind: 'AC', role: DeviceRole.ClimateAc },
  { kind: 'Thermostat', role: DeviceRole.ClimateThermostat },
].flatMap(({ kind, role }, group) =>
  DOING.map(([mode, action], i) => {
    const title = `${kind} ${mode}, ${action}`
    const model = climateHeroModel({ id: group * 100 + i + 1, name: title, role, mode, action })
    return { title, scene: sceneOf(model), state: `${model.look.tone}, lit ${String(model.lit)}` }
  }),
)

export function ClimateScenesPreview(): ReactElement {
  return (
    <ThemeProvider>
      <main className="mx-auto flex max-w-6xl flex-col gap-4 bg-background p-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {CASES.map((c) => (
            <HeroCardA
              key={c.title}
              title={c.title}
              chips={<Badge>{c.state}</Badge>}
              scene={
                <HeroScene {...c.scene}>
                  <span className="text-2xl font-semibold tabular-nums">21°</span>
                </HeroScene>
              }
            />
          ))}
        </div>
        <div className="rounded-2xl border border-border bg-surface">
          {CASES.map((c) => (
            <DeviceRow key={c.title} scene={c.scene} name={c.title} status={c.state} />
          ))}
        </div>
      </main>
    </ThemeProvider>
  )
}
