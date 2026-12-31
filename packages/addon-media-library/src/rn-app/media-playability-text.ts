/**
 * media-playability-text — the words for a file the player did not open: which device, which part
 * of the file, and where else it plays. Keys are spelled out so a catalog census reads them.
 */
import type { Translate } from "./i18n/translate.js";
import type { DeviceKind, FilePart, Playability } from "./media-playability.js";

const DEVICE_KEYS: Readonly<Record<DeviceKind, string>> = {
  phone: "media.device.phone",
  tablet: "media.device.tablet",
  computer: "media.device.computer",
};
const DEVICE_LOWER_KEYS: Readonly<Record<DeviceKind, string>> = {
  phone: "media.device.phoneLower",
  tablet: "media.device.tabletLower",
  computer: "media.device.computerLower",
};
/** The word for this device inside a sentence. */
export const deviceLowerKey = (device: DeviceKind): string =>
  DEVICE_LOWER_KEYS[device];
const CANNOT_KEYS: Readonly<Record<FilePart, string>> = {
  container: "media.cannot.container",
  video: "media.cannot.video",
  audio: "media.cannot.audio",
};
const LIKELY_KEYS: Readonly<Record<FilePart, string>> = {
  container: "media.cannot.likely.container",
  video: "media.cannot.likely.video",
  audio: "media.cannot.likely.audio",
};
const ALSO_KEYS: Readonly<Record<string, string>> = {
  ios: "media.cannot.also.ios",
  android: "media.cannot.also.android",
  web: "media.cannot.also.web",
};

export interface CannotPlayCopyInput {
  /** `episode`, `movie`, or anything else (a loose video). */
  readonly itemKind: string;
  readonly device: DeviceKind;
  readonly verdict: Playability;
  /** The other platforms known to play the file. */
  readonly also: readonly string[];
}

export interface CannotPlayCopy {
  readonly title: string;
  readonly body: string | null;
  readonly footnotes: readonly string[];
}

function titleKey(itemKind: string): string {
  if (itemKind === "movie") return "media.cannot.title.movie";
  return itemKind === "episode"
    ? "media.cannot.title.episode"
    : "media.cannot.title.video";
}

/**
 * A file the device never plays names the part that stops it. A file that failed while it should
 * have played keeps the plain failure, with the likely reason when one part depends on the device.
 */
export function cannotPlayCopy(
  t: Translate,
  input: CannotPlayCopyInput,
): CannotPlayCopy {
  const { verdict, device } = input;
  const lower = t(DEVICE_LOWER_KEYS[device]);
  const footnotes = input.also.flatMap((platform) => {
    const key = ALSO_KEYS[platform];
    return key === undefined ? [] : [t(key)];
  });
  if (verdict.verdict === "cannot") {
    return {
      title: t(titleKey(input.itemKind), { device: t(DEVICE_KEYS[device]) }),
      body: t(CANNOT_KEYS[verdict.part], { device: lower }),
      footnotes,
    };
  }
  return {
    title: t("media.player.failed"),
    body:
      verdict.verdict === "unsure"
        ? t(LIKELY_KEYS[verdict.part], { device: lower })
        : null,
    footnotes: verdict.verdict === "unsure" ? footnotes : [],
  };
}
