import {
  BaseDevice,
  type DeviceContext,
  type DeviceFeature,
} from "@dominevo/types";
import { chromecastDeviceConfigSchema } from "../config.js";

/**
 * A cast receiver as a media player. This is the registration skeleton: the receiver protocol and
 * the media-player behaviour arrive in later pieces of work.
 */
export class ChromecastPlayerDevice extends BaseDevice<
  typeof chromecastDeviceConfigSchema
> {
  readonly features: readonly DeviceFeature[] = [];

  constructor(ctx: DeviceContext) {
    super(ctx, chromecastDeviceConfigSchema, { type: ctx.deviceMeta.type });
  }
}
