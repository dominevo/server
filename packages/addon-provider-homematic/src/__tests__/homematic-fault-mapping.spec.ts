/**
 * The CCU's faults as `error` cap readings: the WatchDog system variables of the
 * box, and the MAINTENANCE service flags of a device. Pure mapping, no session.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ERROR_STATUS_COLD, phraseText } from '@dominevo/types'
import type { HmSysVar, HmValue } from 'nodehomematic'
import { describe, expect, it } from 'vitest'
import {
  deviceFaultReading,
  maintenanceFaultReading,
  maintenanceFaultTypes,
  RADIO_SILENT_FAULT,
  RADIO_UNREACHABLE_FAULT,
  watchdogFaultReading,
  watchdogFaultTypes,
  WATCHDOG_FAULTS,
} from '../homematic-fault-mapping.js'
import { messageFaultCandidates } from '../homematic-message-faults.js'

const NOW = 1_700_000_000_000

function sysvar(name: string, value: HmValue): HmSysVar {
  return {
    id: name,
    name,
    type: 'LOGIC',
    value,
    writable: false,
    isInternal: false,
  }
}

const allWatchdog = (value: HmValue): HmSysVar[] =>
  WATCHDOG_FAULTS.map((f) => sysvar(`SV WatchDog: ${f.key}`, value))

describe('watchdogFaultReading', () => {
  it('is unknown, never "no fault", when the CCU gave no system variables', () => {
    expect(watchdogFaultReading([], NOW)).toEqual({ ...ERROR_STATUS_COLD, lastFetchedAt: NOW })
  })

  it('is unknown when variables exist but none is a WatchDog one', () => {
    const reading = watchdogFaultReading([sysvar('Presence', true)], NOW)
    expect(reading.active).toBeNull()
  })

  it.each([
    ['hb-rf-eth-connection', 'error'],
    ['low-voltage', 'error'],
    ['rfd-restart', 'warning'],
    ['regahss-restart', 'warning'],
    ['no-internet', 'warning'],
    ['unclean-shutdown', 'warning'],
  ])('%s on is one fault of severity %s', (key, severity) => {
    const vars = allWatchdog(false).map((v) =>
      v.name === `SV WatchDog: ${key}` ? { ...v, value: true } : v,
    )
    const reading = watchdogFaultReading(vars, NOW)
    expect(reading.active).toBe(true)
    expect(reading.code).toBe(key)
    expect(reading.severity).toBe(severity)
    expect(reading.faults).toHaveLength(1)
    expect(reading.label).toBeTruthy()
    expect(reading.lastFetchedAt).toBe(NOW)
  })

  it('clears to active:false when every variable is off', () => {
    const reading = watchdogFaultReading(allWatchdog(false), NOW)
    expect(reading).toMatchObject({ active: false, code: null, label: null, faults: [] })
  })

  it('puts the error-severity fault first among several', () => {
    const vars = [
      sysvar('SV WatchDog: no-internet', true),
      sysvar('SV WatchDog: hb-rf-eth-connection', true),
    ]
    const reading = watchdogFaultReading(vars, NOW)
    expect(reading.faults?.map((f) => f.code)).toEqual(['hb-rf-eth-connection', 'no-internet'])
    expect(reading.code).toBe('hb-rf-eth-connection')
    expect(reading.severity).toBe('error')
  })

  it('reads LOGIC values written as numbers or text', () => {
    expect(watchdogFaultReading([sysvar('SV WatchDog: low-voltage', 1)], NOW).active).toBe(true)
    expect(watchdogFaultReading([sysvar('SV WatchDog: low-voltage', 'true')], NOW).active).toBe(
      true,
    )
    expect(watchdogFaultReading([sysvar('SV WatchDog: low-voltage', 0)], NOW).active).toBe(false)
  })

  it('treats a variable whose value is null as unread, not as off', () => {
    expect(watchdogFaultReading([sysvar('SV WatchDog: low-voltage', null)], NOW).active).toBeNull()
  })
})

describe('maintenanceFaultReading', () => {
  const values = (entries: Record<string, HmValue>): ReadonlyMap<string, HmValue> =>
    new Map(Object.entries(entries))

  it('is unknown while no service flag has a value yet', () => {
    expect(maintenanceFaultReading(values({ UNREACH: null }), NOW).active).toBeNull()
    expect(maintenanceFaultReading(values({}), NOW).active).toBeNull()
  })

  it('is clear when the flags are known and all off', () => {
    const reading = maintenanceFaultReading(values({ UNREACH: false, LOW_BAT: false }), NOW)
    expect(reading).toMatchObject({ active: false, faults: [] })
  })

  it.each([
    ['UNREACH', 'error'],
    ['STICKY_UNREACH', 'warning'],
    ['LOW_BAT', 'warning'],
    ['LOWBAT', 'warning'],
    ['CONFIG_PENDING', 'warning'],
    ['DUTY_CYCLE', 'warning'],
    ['ERROR_OVERHEAT', 'error'],
    ['ERROR_JAMMED', 'error'],
  ])('%s on is a fault of severity %s', (param, severity) => {
    const reading = maintenanceFaultReading(values({ [param]: true }), NOW)
    expect(reading.active).toBe(true)
    expect(reading.code).toBe(param)
    expect(reading.severity).toBe(severity)
  })

  it('ranks errors before warnings and keeps every fault', () => {
    const reading = maintenanceFaultReading(
      values({ LOW_BAT: true, UNREACH: true, CONFIG_PENDING: true }),
      NOW,
    )
    expect(reading.faults?.map((f) => f.code)).toEqual(['UNREACH', 'LOW_BAT', 'CONFIG_PENDING'])
    expect(reading.code).toBe('UNREACH')
  })

  it('ignores an ERROR_ parameter that is not a boolean flag', () => {
    const reading = maintenanceFaultReading(values({ UNREACH: false, ERROR_CODE: 7 }), NOW)
    expect(reading.active).toBe(false)
  })
})

describe('deviceFaultReading', () => {
  it('leaves a low battery out of the device faults but keeps every other flag', () => {
    const reading = deviceFaultReading(
      new Map<string, HmValue>([
        ['LOW_BAT', true],
        ['LOWBAT', true],
        ['UNREACH', true],
      ]),
      NOW,
    )
    expect(reading.faults?.map((f) => f.code)).toEqual(['UNREACH'])
  })

  it('a low battery alone is a known, clear reading, so an earlier raise is cleared', () => {
    expect(deviceFaultReading(new Map<string, HmValue>([['LOW_BAT', true]]), NOW)).toMatchObject({
      active: false,
      faults: [],
    })
  })
})

describe('deviceFaultReading, a flag that is no longer known', () => {
  const raised = (param: string) =>
    deviceFaultReading(new Map<string, HmValue>([[param, true]]), NOW)

  it.each(['UNREACH', 'ERROR_SABOTAGE'])('%s keeps its fault, and only its own', (param) => {
    const now = new Map<string, HmValue>([
      [param, null],
      ['DUTY_CYCLE', false],
    ])
    const kept = deviceFaultReading(now, NOW, raised(param).faults)
    expect(kept).toMatchObject({ active: true, code: param })
    expect(deviceFaultReading(now, NOW, raised('CONFIG_PENDING').faults).active).toBe(false)
    expect(deviceFaultReading(now, NOW).active).toBe(false)
  })

  it('a flag that is off clears the fault', () => {
    const off = new Map<string, HmValue>([['ERROR_SABOTAGE', false]])
    expect(deviceFaultReading(off, NOW, raised('ERROR_SABOTAGE').faults).active).toBe(false)
  })

  it('no fault is kept for a number that is no fault', () => {
    const code = new Map<string, HmValue>([['ERROR_CODE', null]])
    expect(deviceFaultReading(code, NOW, raised('UNREACH').faults).active).toBeNull()
  })
})

describe('the declared fault catalogs', () => {
  it('the gateway catalog lists every WatchDog code with its words', () => {
    const types = watchdogFaultTypes()
    expect(types.map((t) => t.code)).toEqual(
      expect.arrayContaining(['hb-rf-eth-connection', 'low-voltage', 'rfd-restart']),
    )
    expect(types.find((t) => t.code === 'hb-rf-eth-connection')).toEqual({
      code: 'hb-rf-eth-connection',
      label: 'HB-RF-ETH connection lost',
      labelKey: 'vocab:fault.homematic.hbRfEthConnection',
      severity: 'error',
      acknowledgeable: true,
    })
  })

  it('the device catalog lists the MAINTENANCE flags', () => {
    expect(maintenanceFaultTypes().map((t) => t.code)).toEqual(
      expect.arrayContaining(['UNREACH', 'CONFIG_PENDING']),
    )
    expect(maintenanceFaultTypes().map((t) => t.code)).not.toContain('LOW_BAT')
  })
})

describe('fault wording through the vocab catalog (what a notification is worded from)', () => {
  const vocab = (lang: 'en' | 'it'): Readonly<Record<string, string>> =>
    JSON.parse(
      readFileSync(
        fileURLToPath(new URL(`../../../types/i18n/vocab/${lang}.json`, import.meta.url)),
        'utf8',
      ),
    )
  const italian = vocab('it')
  const lookup =
    (texts: Readonly<Record<string, string>>) =>
    (ns: string, key: string): string | undefined =>
      ns === 'vocab' ? texts[key] : undefined

  it('every rule states a vocab key whose English and Italian are in the catalog', () => {
    for (const rule of [
      ...WATCHDOG_FAULTS,
      ...maintenanceFaultTypes().map((type) => ({
        words: { key: type.labelKey ?? '', en: type.label },
      })),
      RADIO_SILENT_FAULT,
      RADIO_UNREACHABLE_FAULT,
    ]) {
      expect(rule.words.key.startsWith('vocab:fault.homematic.'), rule.words.key).toBe(true)
      const key = rule.words.key.slice('vocab:'.length)
      expect(italian[key], key).toBeTruthy()
      expect(vocab('en')[key], key).toBe(rule.words.en)
    }
    expect(phraseText(RADIO_SILENT_FAULT.words, lookup(italian))).toBe(
      'Nessun evento radio ricevuto',
    )
  })

  it('a fault carries its catalog key beside the English, so a delivery can word it', () => {
    const reading = maintenanceFaultReading(new Map([['UNREACH', true]]), NOW)
    expect(reading.faults?.[0]).toMatchObject({
      code: 'UNREACH',
      label: 'Device unreachable',
      labelKey: 'vocab:fault.homematic.unreach',
    })
    const gateway = watchdogFaultReading([sysvar('WatchDog: no-internet', true)], NOW)
    expect(gateway.faults?.[0]).toMatchObject({ labelKey: 'vocab:fault.homematic.noInternet' })
  })

  it('fills the flag name into the device-error phrase and keeps it as a param', () => {
    const reading = maintenanceFaultReading(new Map([['ERROR_OVERHEAT', true]]), NOW)
    expect(reading.label).toBe('Device error: overheat')
    expect(reading.faults?.[0]).toMatchObject({
      labelKey: 'vocab:fault.homematic.deviceError',
      labelParams: { name: 'overheat' },
    })
    expect(italian['fault.homematic.deviceError']).toBe('Errore del dispositivo: {name}')
  })
})

describe('the faults that only state reachability', () => {
  const flags = new Map<string, HmValue>([
    ['UNREACH', true],
    ['STICKY_UNREACH', true],
    ['CONFIG_PENDING', true],
    ['ERROR_OVERHEAT', true],
  ])

  it('declares it on UNREACH only: STICKY_UNREACH says it WAS unreachable', () => {
    const reading = deviceFaultReading(flags, NOW)
    const stated = (reading.faults ?? [])
      .filter((fault) => fault.statesReachability === true)
      .map((fault) => fault.code)
    expect(stated).toEqual(['UNREACH'])
    expect(reading.faults).toHaveLength(4)
  })

  it('does not declare it on a gateway fault naming a device the hub did not adopt', () => {
    const faults = messageFaultCandidates(
      [
        {
          id: 'm1',
          name: null,
          address: 'ABC0001:0',
          channel: null,
          type: 'UNREACH',
          timestamp: null,
          acknowledgeable: false,
        },
      ],
      new Set(),
    )
    expect([...faults.values()].map((fault) => fault.statesReachability)).toEqual([undefined])
  })
})
