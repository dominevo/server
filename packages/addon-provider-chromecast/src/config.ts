import { z } from "zod";

/** What a cast receiver's device keeps: where it was last seen, and what it announced about itself. */
export const chromecastDeviceConfigSchema = z.object({
  castId: z.string().min(1),
  host: z.string().min(1),
  port: z.number().int(),
  model: z.string().nullable(),
});

export type ChromecastDeviceConfig = z.infer<
  typeof chromecastDeviceConfigSchema
>;
