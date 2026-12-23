import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  defineRecordKinds,
  type DefinedRecordKind,
  type RecordsAccess,
} from "@dominevo/types";

/** The hub's anonymous id at the relay: a random UUID, never a node id or a name. */
export type PushHubBody = { readonly hubId: string };
export const PushHubBodySchema: z.ZodType<PushHubBody> = z.object({
  hubId: z.string().uuid(),
});

export type PersonalDevicePushHubRecordKindsMap = {
  readonly "push-hub": DefinedRecordKind<z.ZodType<PushHubBody>>;
};

export const personalDevicePushHubRecordKinds: PersonalDevicePushHubRecordKindsMap =
  defineRecordKinds({
    "push-hub": {
      schema: PushHubBodySchema,
      class: "config",
      writeTrigger:
        "the first use of the hub id (a phone reading the relay info, a watch pairing, a doorbell call, or an administrator opening the notification targets); never rewritten afterwards",
      device: "none",
      at: "none",
      retention: {
        none: "one row, the hub id; it must outlive every phone registration",
      },
      deviceRemoval: "none",
    },
  });

const ROW_ID = "hub";

/** Reads the hub id, making and keeping one on first use. */
export class PushHubId {
  private pending: Promise<string> | null = null;

  private constructor(private readonly records: Pick<RecordsAccess, "kind">) {}

  static of(records: Pick<RecordsAccess, "kind">): PushHubId {
    return new PushHubId(records);
  }

  get(): Promise<string> {
    this.pending ??= this.load().catch((err: unknown) => {
      this.pending = null;
      throw err;
    });
    return this.pending;
  }

  private async load(): Promise<string> {
    const kind = this.records.kind(
      personalDevicePushHubRecordKinds["push-hub"],
    );
    const row = await kind.get(ROW_ID);
    if (row !== null) return row.data.hubId;
    const hubId = randomUUID();
    await kind.put({ id: ROW_ID, data: { hubId } });
    return hubId;
  }
}
