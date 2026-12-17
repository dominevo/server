import type { MediaPlayerAcceptedFormats } from "@dominevo/types";

/** The plainest receiver: H.264 up to 1080p, no HEVC. Used for an unknown or missing model. */
const BASELINE: MediaPlayerAcceptedFormats = {
  containers: ["mp4", "webm"],
  videoCodecs: ["h264"],
  audioCodecs: ["aac", "mp3", "opus"],
  subtitleFormats: ["webvtt"],
  maxHeight: 1080,
  hdr: false,
};

const ULTRA: MediaPlayerAcceptedFormats = {
  ...BASELINE,
  videoCodecs: ["h264", "hevc"],
  maxHeight: 2160,
  hdr: true,
};

/** Receivers that also pass surround audio through to the TV. */
const PASSTHROUGH_AUDIO: string[] = ["aac", "mp3", "opus", "ac3", "eac3"];

const HD: MediaPlayerAcceptedFormats = {
  ...BASELINE,
  videoCodecs: ["h264", "hevc"],
  audioCodecs: PASSTHROUGH_AUDIO,
};

const GOOGLE_TV: MediaPlayerAcceptedFormats = {
  ...HD,
  maxHeight: 2160,
  hdr: true,
};

/** Exact `md` TXT values of the receivers whose capabilities are known. */
const BY_MODEL: ReadonlyMap<string, MediaPlayerAcceptedFormats> = new Map([
  ["Chromecast", BASELINE],
  ["Chromecast Ultra", ULTRA],
  ["Chromecast HD", HD],
  ["Chromecast with Google TV", GOOGLE_TV],
  ["Google TV Streamer", GOOGLE_TV],
]);

/**
 * What a receiver of this model decodes. A model that is unknown, or not announced, gets the plain
 * "Chromecast" row: the safest answer, so a sender never picks a stream the receiver cannot play.
 * Every call returns a fresh object.
 */
export function acceptedFormatsForModel(
  md: string | null,
): MediaPlayerAcceptedFormats {
  const row = (md === null ? undefined : BY_MODEL.get(md.trim())) ?? BASELINE;
  return {
    ...row,
    containers: [...row.containers],
    videoCodecs: [...row.videoCodecs],
    audioCodecs: [...row.audioCodecs],
    subtitleFormats: [...row.subtitleFormats],
  };
}
