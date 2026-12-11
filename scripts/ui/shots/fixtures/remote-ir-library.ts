/**
 * The Remote dialog on a media player with the IR code library (planning#1130):
 * `/devices/901?tab=customize`, then open the Remote row. Load alone
 * (`--fixtures remote-ir-library`): it composes the `customize` and `remote`
 * areas so the load order cannot hide the device, and adds the `irLibrary`
 * answers.
 */
import { defineFixtures } from './_define'
import customizeArea from './customize'
import remoteArea from './remote'

const FILE_ID = 'TVs/Samsung/Samsung_BN59-01388.ir'
const OTHER_ID = 'TVs/Samsung/Samsung_BN59-01315J.ir'

/** A raw pulse train; `seed` makes each command a different one. */
const raw = (seed: number) => ({
  kind: 'raw',
  timings: [4500, -4500, 560, -(1690 + seed), 560, -560],
  settings: { carrierHz: 38000 },
})

const COMMANDS = [
  { name: 'Power', group: 'command', code: raw(0) },
  { name: 'Vol_up', group: 'command', code: raw(1) },
  { name: 'Mute', group: 'command', code: raw(2) },
  { name: 'Ok', group: 'command', code: raw(3) },
  { name: 'Up', group: 'command', code: raw(4) },
  { name: 'Netflix', group: 'command', code: raw(5) },
]

export default defineFixtures({
  area: 'remote-ir-library',
  description: 'Remote dialog with the IR code library (sources, files, commands)',
  handlers: {
    ...customizeArea.handlers,
    ...remoteArea.handlers,
    'deviceManager.listAreas': [],
    'deviceManager.getBindingsBatch': [],
    'deviceManager.getLinkedDevicesBatch': [],
    'deviceManager.listBindableCapsForDeviceType': [],
    'userManagement.listUsers': [],
    'coreBlocks.listTemplateInstances': [],
    'deviceHistory.listSeries': [],
    'irTransmitter.getInfo': {
      media: ['ir'],
      settable: ['carrierHz'],
      maxTimings: 512,
      learn: true,
      formats: [],
    },
    'irLibrary.describe': [
      {
        id: 'flipper-irdb',
        label: 'Flipper-IRDB',
        format: 'flipper',
        addonId: 'core-blocks',
        status: 'ok',
        categories: ['TVs', 'ACs', 'Audio'],
      },
      {
        id: 'smartir',
        label: 'SmartIR',
        format: 'smartir',
        addonId: 'core-blocks',
        status: 'ok',
        categories: [],
      },
      {
        id: 'community',
        label: 'IRDB community',
        format: 'smartir',
        addonId: 'ir-community',
        status: 'failed',
        categories: [],
        error: {
          reason: 'rate-limited',
          message: 'Rate limit reached',
          retryAt: 1_700_000_900_000,
        },
      },
    ],
    'irLibrary.search': {
      status: 'ok',
      truncated: false,
      files: [
        {
          fileId: FILE_ID,
          name: 'Samsung_BN59-01388.ir',
          path: FILE_ID,
          protocol: 'Samsung32',
          commandCount: 6,
        },
        {
          fileId: OTHER_ID,
          name: 'Samsung_BN59-01315J.ir',
          path: OTHER_ID,
          protocol: 'Samsung32',
          commandCount: 4,
        },
      ],
    },
    'irLibrary.browse': { status: 'ok', entries: [] },
    'irLibrary.coverage': (i: { fileIds: readonly string[]; roleNames: readonly string[] }) => ({
      status: 'ok',
      files: i.fileIds.map((fileId, n) => {
        const cut = Math.max(1, i.roleNames.length - n * 2)
        return { fileId, served: i.roleNames.slice(0, cut), missing: i.roleNames.slice(cut) }
      }),
    }),
    'irLibrary.readFile': {
      status: 'ok',
      fileId: FILE_ID,
      name: 'Samsung_BN59-01388.ir',
      commands: COMMANDS,
      skipped: [
        { name: 'Input_hdmi3', reason: 'unsupported protocol' },
        { name: 'Source', reason: 'no timings in the file' },
      ],
    },
  },
})
