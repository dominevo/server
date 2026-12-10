/**
 * Customize tab of a device a camera's SOUND triggers (#1123): the heater of
 * `customize-triggers` plus a porch camera holding it on when it hears an alarm
 * or anything at or over -20 dBFS. Audio analysis is active on the porch and the
 * garden camera only, so the dialog offers "Sound" for those and not for a
 * camera without it.
 * `/devices/910?tab=customize` shows the row;
 * `/devices/910?tab=customize&dlg=trigger:edit:blk-trigger-audio:424` its dialog.
 * Load alone (`--fixtures customize-audio-trigger`).
 */
import triggersArea from './customize-triggers'
import { defineFixtures } from './_define'

const base = triggersArea.handlers

const get = (name: string): ((i: unknown) => unknown) => {
  const h = base[name]
  return typeof h === 'function' ? (i: unknown) => Reflect.apply(h, undefined, [i]) : () => h
}

function camera(id: number, name: string, location: string) {
  return {
    id,
    stableId: `camera-${id}`,
    addonId: 'provider-homematic',
    type: 'camera',
    name,
    location,
    disabled: false,
    parentDeviceId: null,
    role: null,
    online: true,
    probed: true,
    features: [],
    isCamera: true,
    config: {},
    secretConfigPaths: [],
    metadata: {},
  }
}

/** Hears: audio analysis is active on it. */
const PORCH = camera(424, 'Porch camera', 'Porch')
/** Deaf: audio analysis was switched off on it, so "Sound" is not offered. */
const SHED = camera(425, 'Shed camera', 'Garden')
const ADDED = [PORCH, SHED]

const AUDIO_INSTANCE = {
  blockId: 'blk-trigger-audio',
  name: 'Porch camera → Stove',
  enabled: true,
  templateId: 'builtin:linked-trigger',
  values: {
    target: 910,
    action: { actionId: 'switch.on' },
    when: [
      { kind: 'audio', deviceId: 424, labels: ['alarm', 'scream'], minScore: 0.6, loudDbfs: -20 },
    ],
    onFor: 300,
  },
}

function listOf(answer: unknown): readonly unknown[] {
  return Array.isArray(answer) ? answer : []
}

function instancesOf(answer: unknown): readonly unknown[] {
  return typeof answer === 'object' && answer !== null && 'instances' in answer
    ? listOf(answer.instances)
    : []
}

export default defineFixtures({
  area: 'customize-audio-trigger',
  description: 'Customize tab: a device triggered by what a camera hears',
  handlers: {
    ...base,
    'deviceManager.listAll': [...listOf(base['deviceManager.listAll']), ...ADDED],
    'deviceManager.getDevice': (i: { deviceId: number }) =>
      ADDED.find((d) => d.id === i.deviceId) ?? get('deviceManager.getDevice')(i),
    'deviceManager.listDeviceIdsByCaps': (i: { capNames?: readonly string[] }) =>
      i.capNames?.[0] === 'audio-analysis'
        ? [423, 424]
        : get('deviceManager.listDeviceIdsByCaps')(i),
    'coreBlocks.listTemplateInstances': (i: { deviceId?: number }) => {
      const instances = instancesOf(get('coreBlocks.listTemplateInstances')(i))
      return {
        instances:
          i.deviceId === undefined || i.deviceId === 910
            ? [...instances, AUDIO_INSTANCE]
            : instances,
      }
    },
  },
})
