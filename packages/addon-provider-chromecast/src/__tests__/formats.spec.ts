import { describe, expect, it } from "vitest";
import { acceptedFormatsForModel } from "../formats.js";

describe("acceptedFormatsForModel", () => {
  it("Chromecast: h264, aac/mp3/opus, mp4/webm, 1080, no hevc", () => {
    expect(acceptedFormatsForModel("Chromecast")).toEqual({
      containers: ["mp4", "webm"],
      videoCodecs: ["h264"],
      audioCodecs: ["aac", "mp3", "opus"],
      subtitleFormats: ["webvtt"],
      maxHeight: 1080,
      hdr: false,
    });
  });

  it("Chromecast Ultra: adds hevc, 2160 and hdr", () => {
    const f = acceptedFormatsForModel("Chromecast Ultra");
    expect(f.videoCodecs).toEqual(["h264", "hevc"]);
    expect(f.maxHeight).toBe(2160);
    expect(f.hdr).toBe(true);
    expect(f.audioCodecs).toEqual(["aac", "mp3", "opus"]);
  });

  it("Chromecast HD: hevc and ac3/eac3 passthrough, 1080", () => {
    const f = acceptedFormatsForModel("Chromecast HD");
    expect(f.videoCodecs).toEqual(["h264", "hevc"]);
    expect(f.audioCodecs).toEqual(["aac", "mp3", "opus", "ac3", "eac3"]);
    expect(f.maxHeight).toBe(1080);
  });

  it.each(["Google TV Streamer", "Chromecast with Google TV"])(
    "%s: hevc, ac3/eac3, 2160",
    (md) => {
      const f = acceptedFormatsForModel(md);
      expect(f.videoCodecs).toEqual(["h264", "hevc"]);
      expect(f.audioCodecs).toEqual(["aac", "mp3", "opus", "ac3", "eac3"]);
      expect(f.maxHeight).toBe(2160);
    },
  );

  it.each([null, "Some Unknown Speaker"])(
    "%s falls back to the plain Chromecast row",
    (md) => {
      expect(acceptedFormatsForModel(md)).toEqual(
        acceptedFormatsForModel("Chromecast"),
      );
    },
  );

  it("returns a fresh object, so a caller cannot change the table", () => {
    acceptedFormatsForModel("Chromecast").videoCodecs.push("av1");
    expect(acceptedFormatsForModel("Chromecast").videoCodecs).toEqual(["h264"]);
  });
});
