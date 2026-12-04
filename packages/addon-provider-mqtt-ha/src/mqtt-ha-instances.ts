/**
 * MQTT Discovery integrations as `integration-instances` (planning#416, D985, D1007): one
 * `connections` record per integration under the `integrations` registry id. The body holds the
 * LINK to an MQTT broker, `mqttBrokerId`: the id of an `mqtt-broker` instance, never a copy of that
 * broker's host or credentials, which stay with the broker.
 */
import {
  type ConfigUISchema,
  declareLinkKind,
  linkFieldDescriptor,
  RecordIntegrationInstances,
  type RecordsAccess,
} from '@dominevo/types'
import { z } from 'zod'

/** The one link of an integration: to an `mqtt` broker instance, REQUIRED (D1013); `''` while unlinked. */
export const MQTT_BROKER_LINK_FIELD = 'mqttBrokerId'

export const mqttHaConnectionsEntryKind = declareLinkKind({
  name: 'connections',
  title: 'MQTT Discovery integrations',
  links: { mqttBrokerId: { cap: 'broker', kind: 'mqtt' } },
  writeTrigger: 'an operator links an MQTT Discovery integration to an MQTT broker',
})
export type MqttHaConnectionBody = z.infer<typeof mqttHaConnectionsEntryKind.schema>

/** Every kind this addon declares, keyed by its name. */
export const mqttHaRecordKinds = {
  connections: mqttHaConnectionsEntryKind,
} as const

/** The form: one picker over the `mqtt` brokers; the link is stored as that broker's id. */
export function buildMqttHaConnectionForm(): ConfigUISchema {
  return {
    sections: [
      {
        id: 'mqtt-ha-broker-link',
        title: 'MQTT broker',
        titleKey: 'provider-mqtt-ha:globalSettings.s_mqtt-ha-broker-link.title',
        description:
          'Each integration instance links to an MQTT broker (Connectivity → MQTT brokers).',
        descriptionKey: 'provider-mqtt-ha:globalSettings.s_mqtt-ha-broker-link.description',
        columns: 1,
        fields: [
          {
            ...linkFieldDescriptor(
              MQTT_BROKER_LINK_FIELD,
              { cap: 'broker', kind: 'mqtt' },
              { label: 'MQTT broker' },
            ),
            labelKey: 'provider-mqtt-ha:globalSettings.s_mqtt-ha-broker-link.mqttBrokerId.label',
          },
          {
            type: 'info',
            key: 'help',
            label: 'Broker link',
            labelKey: 'provider-mqtt-ha:globalSettings.s_mqtt-ha-broker-link.help.label',
            content: 'Entities appear under Integrations → Adopt once discovery messages arrive.',
          },
        ],
      },
    ],
  }
}

/** The broker an integration links to, from its record; undefined while it links to none. */
export async function mqttHaBrokerIdOf(
  instances: Pick<RecordIntegrationInstances<MqttHaConnectionBody>, 'getResolved'>,
  id: string,
): Promise<string | undefined> {
  const linked = (await instances.getResolved(id))?.mqttBrokerId
  return linked === undefined || linked === '' ? undefined : linked
}

export interface MqttHaInstancesDeps {
  /** Bring the sessions in line with the records after a change. */
  readonly onChanged: () => Promise<void>
}

export function buildMqttHaInstances(
  records: Pick<RecordsAccess, 'kind' | 'owner'>,
  deps: MqttHaInstancesDeps,
): RecordIntegrationInstances<MqttHaConnectionBody> {
  return new RecordIntegrationInstances<MqttHaConnectionBody>(records, mqttHaConnectionsEntryKind, {
    description: {
      role: 'devices',
      instanceMode: 'multiple',
      kind: 'connection',
      canTest: false,
      kinds: [
        {
          id: 'connection',
          label: 'MQTT Discovery',
          functionCap: 'device-provider',
          role: 'devices',
        },
      ],
    },
    formSchema: () => buildMqttHaConnectionForm(),
    initialBody: (name): MqttHaConnectionBody => ({ name, mqttBrokerId: '' }),
    configured: (body) => body.mqttBrokerId !== '',
    onChanged: async (_id, change) => {
      if (change !== 'deleted') await deps.onChanged()
    },
  })
}
