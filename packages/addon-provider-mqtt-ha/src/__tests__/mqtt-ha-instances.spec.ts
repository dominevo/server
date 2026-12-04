import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildMqttHaInstances, mqttHaBrokerIdOf, mqttHaRecordKinds } from '../mqtt-ha-instances.js'

const LINKED = { id: 'int_0001', name: 'First', mqttBrokerId: 'int_0900' }
const OTHER = { id: 'int_0002', name: 'Second', mqttBrokerId: 'int_0901' }
const UNLINKED = { id: 'int_0003', name: 'Third', mqttBrokerId: '' }

async function world() {
  const mem = makeInMemoryRecords('provider-mqtt-ha')
  await mem.records.declare(mqttHaRecordKinds)
  const handle = mem.records.kind(mqttHaRecordKinds.connections)
  for (const { id, ...data } of [LINKED, OTHER, UNLINKED]) {
    await handle.put({ id, data }, { ifRev: 0 })
  }
  const instances = buildMqttHaInstances(mem.records, {
    onChanged: async () => undefined,
  })
  return { mem, instances }
}

describe('mqtt-ha integration instances', () => {
  it('the runtime reads the link from the record, never a copy of the broker', async () => {
    const w = await world()
    expect(await mqttHaBrokerIdOf(w.instances, LINKED.id)).toBe('int_0900')
    expect(await mqttHaBrokerIdOf(w.instances, OTHER.id)).toBe('int_0901')
    expect(await mqttHaBrokerIdOf(w.instances, 'int_9999')).toBeUndefined()
  })

  it('an integration with no broker reads as unconfigured and has no broker id', async () => {
    const w = await world()
    expect((await w.instances.listInstances()).find((i) => i.id === UNLINKED.id)?.configured).toBe(
      false,
    )
    expect(await mqttHaBrokerIdOf(w.instances, UNLINKED.id)).toBeUndefined()
  })
})

describe('the broker link is a required instance link (D1013)', () => {
  it('describe() declares the link and the form draws an instance-select, no other picker', async () => {
    const w = await world()
    expect((await w.instances.describe()).links).toEqual([
      {
        kind: 'connections',
        field: 'mqttBrokerId',
        to: { cap: 'broker', kind: 'mqtt' },
      },
    ])
    const form = await w.instances.instanceFormSchema({ id: null })
    const fields = form.sections.flatMap((section) => section.fields)
    expect(fields.find((f) => f.key === 'mqttBrokerId')).toMatchObject({
      type: 'instance-select',
      functionCap: 'broker',
      kind: 'mqtt',
    })
  })
})
