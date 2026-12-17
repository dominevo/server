import {
  defineEntryKind,
  entryBody,
  RecordIntegrationInstances,
  type RecordsAccess,
} from "@dominevo/types";
import type { z } from "zod";

export const chromecastConnectionsEntryKind = defineEntryKind("connections", {
  title: "Cast integrations",
  schema: entryBody({}),
  writeTrigger: "an operator adds or removes a cast integration",
});
export type ChromecastConnectionBody = z.infer<
  typeof chromecastConnectionsEntryKind.schema
>;

/** Every kind this addon declares, keyed by its name. */
export const chromecastRecordKinds = {
  connections: chromecastConnectionsEntryKind,
} as const;

/**
 * A cast integration is a name and nothing else: each receiver owns its address, so the integration is
 * the owner the receivers are stamped with and the place "Add device" scans from.
 */
export function buildChromecastInstances(
  records: Pick<RecordsAccess, "kind" | "owner">,
): RecordIntegrationInstances<ChromecastConnectionBody> {
  return new RecordIntegrationInstances<ChromecastConnectionBody>(
    records,
    chromecastConnectionsEntryKind,
    {
      description: {
        role: "devices",
        discovery: { mode: "lan", scopedToInstance: false },
        instanceMode: "multiple",
        kind: "connection",
        canTest: false,
        kinds: [
          {
            id: "connection",
            label: "Cast",
            functionCap: "device-provider",
            role: "devices",
          },
        ],
      },
      formSchema: () => ({ sections: [] }),
      initialBody: (name): ChromecastConnectionBody => ({ name }),
      addDevice: () => "scan",
      configured: () => true,
      onChanged: () => undefined,
    },
  );
}
