/**
 * planning#1469 through the real `ExportAlexaAddon` wiring: the default skill the routes, the
 * token check and the setup block ask is the one the addon computes from the skills it runs.
 * The runtimes are minimal stand-ins, set on the addon's own map.
 */
import { describe, expect, it } from 'vitest'
import { ExportAlexaAddon } from '../export-alexa.addon.js'
import type { SkillMode } from '../alexa-settings.js'
import type { SkillRuntime } from '../skill-runtime.js'

const MINTED = 'alexa-skill-3f9a1c'

type Runtime = SkillRuntime

function fakeRuntime(id: string, skillMode: SkillMode): Runtime {
  const stand = {
    instanceId: id,
    ingressToken: `ingress-${id}`,
    skillName: id,
    effectiveSettings: () => ({ skillMode }),
    routed: () => ({ id }),
  }
  // A test-only stand-in for the few members the addon reads here.
  return stand as unknown as Runtime
}

function addonWith(
  runs: readonly [string, SkillMode][],
  legacyConfigured = false,
): ExportAlexaAddon {
  const addon = new ExportAlexaAddon()
  for (const [id, mode] of runs) addon['runtimes'].set(id, fakeRuntime(id, mode))
  addon['legacySkillConfigured'] = legacyConfigured
  return addon
}

describe('the default skill, through the addon', () => {
  it('a fresh hub with one minted public skill: it is the default for the host, the routes and the OAuth list', () => {
    const addon = addonWith([[MINTED, 'public']])
    expect(addon['isDefaultSkill'](MINTED)).toBe(true)
    const picked = addon['pickRuntime']({ pathInstanceId: undefined, ingressHeader: undefined })
    expect(picked.kind === 'picked' ? picked.skill.id : null).toBe(MINTED)
    expect(addon['linkableInstances']().map((i) => i.id)).toEqual([MINTED])
  })

  it('export-alexa configured but disabled: nothing is the default, with the named reason', () => {
    const addon = addonWith([[MINTED, 'public']], true)
    expect(addon['isDefaultSkill'](MINTED)).toBe(false)
    expect(addon['pickRuntime']({ pathInstanceId: undefined, ingressHeader: undefined })).toEqual({
      kind: 'none',
      reason: 'default-skill-disabled',
    })
  })

  it('export-alexa running stays the default over a public minted skill', () => {
    const addon = addonWith(
      [
        ['export-alexa', 'custom'],
        [MINTED, 'public'],
      ],
      true,
    )
    expect(addon['isDefaultSkill']('export-alexa')).toBe(true)
    expect(addon['isDefaultSkill'](MINTED)).toBe(false)
  })
})
