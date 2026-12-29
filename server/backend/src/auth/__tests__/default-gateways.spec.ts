import { describe, expect, it } from 'vitest'
import {
  gatewaysOf,
  gatewaysOfNetstat,
  gatewaysOfProcRoute,
  gatewaysOfProcRoute6,
  gatewaysOfRoutePrint,
} from '../default-gateways.js'

describe('the default gateways of this host', () => {
  it('Linux, IPv4: the default routes that have a gateway', () => {
    const table = [
      'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT',
      'eth0\t00000000\t010011AC\t0003\t0\t0\t0\t00000000\t0\t0\t0',
      'eth0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0',
      'eth1\t000A0A0A\t010A0A0A\t0003\t0\t0\t0\t00FFFFFF\t0\t0\t0',
      'tun0\t00000000\t00000000\t0001\t0\t0\t0\t00000000\t0\t0\t0',
    ].join('\n')
    expect(gatewaysOfProcRoute(table)).toEqual(['172.17.0.1'])
  })

  it('Linux, IPv6', () => {
    const zeros = '0'.repeat(32)
    const table = [
      `${zeros} 00 ${zeros} 00 fd001234000000000000000000000001 00000400 00000001 00000000 00000003     eth0`,
      `fd001234000000000000000000000000 40 ${zeros} 00 ${zeros} 00000100 00000001 00000000 00000001     eth0`,
      `${zeros} 00 ${zeros} 00 ${zeros} ffffffff 00000001 00000000 00200200       lo`,
    ].join('\n')
    expect(gatewaysOfProcRoute6(table)).toEqual(['fd00:1234::1'])
  })

  it('macOS', () => {
    const table = [
      'Destination        Gateway            Flags               Netif Expire',
      'default            192.168.10.1       UGScg                 en0',
      'default            link#22            UCSIg               utun4',
      '192.168.10.7       192.168.10.9       UGHS                  en0',
      'default                                 fe80::1%en0                             UGcg   en0',
    ].join('\n')
    expect(gatewaysOfNetstat(table)).toEqual(['192.168.10.1', 'fe80::1'])
  })

  it('Windows, in any language, with a line that is broken in two', () => {
    const table = [
      '          0.0.0.0          0.0.0.0     192.168.10.1    192.168.10.20     25',
      '        127.0.0.0        255.0.0.0         On-link         127.0.0.1    331',
      '  0.0.0.0          0.0.0.0     192.168.20.1  Default',
      ' 12    281 ::/0                     fe80::1',
      ' 13    281 ::/0',
      '                                    2001:db8::1',
      '  1    331 ::1/128                  On-link',
    ].join('\r\n')
    expect(gatewaysOfRoutePrint(table)).toEqual([
      '192.168.10.1',
      '192.168.20.1',
      'fe80::1',
      '2001:db8::1',
    ])
  })

  it.each([
    ['Linux', gatewaysOfProcRoute, 'eth0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0'],
    [
      'Linux, IPv6',
      gatewaysOfProcRoute6,
      `fd001234${'0'.repeat(24)} 40 ${'0'.repeat(32)} 00 ${'0'.repeat(32)} 00000100 00000001 00000000 00000001 eth0`,
    ],
    [
      'macOS',
      gatewaysOfNetstat,
      '192.168.10          link#11            UCS                   en0      !',
    ],
    [
      'Windows',
      gatewaysOfRoutePrint,
      '        127.0.0.0        255.0.0.0         On-link         127.0.0.1    331',
    ],
  ])('%s: a table without a default route has no gateway', (_name, read, table) => {
    expect(read(table)).toEqual([])
  })

  it.each([
    [
      'Linux',
      gatewaysOfProcRoute,
      'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask',
    ],
    ['Linux, IPv6', gatewaysOfProcRoute6, ''],
    [
      'macOS',
      gatewaysOfNetstat,
      'Routing tables\n\nDestination        Gateway            Flags               Netif Expire',
    ],
    ['Windows', gatewaysOfRoutePrint, 'IPv4 Route Table\n=====\nActive Routes:\n  None'],
  ])('%s: a table without any route was not read', (_name, read, table) => {
    expect(read(table)).toBeNull()
    expect(read('')).toBeNull()
  })

  it('no route in any table is a reading that failed', () => {
    expect(() => gatewaysOf([null, null])).toThrow(/no route/)
    expect(gatewaysOf([null, ['fe80::1']])).toEqual(['fe80::1'])
    expect(gatewaysOf([[], null])).toEqual([])
  })
})
