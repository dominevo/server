/**
 * The decisions of a streamed film that need no screen: which player may be given one, what an
 * ended or sleeping stream asks for, and what of the hub's answer is believed.
 */
import { describe, expect, it } from "vitest";
import type { MediaStreamState } from "@dominevo/types";
import {
  afterRenew,
  parseStreamAnswer,
  streamPlayerOf,
} from "../media-stream.js";

const ended = (endReason: MediaStreamState["endReason"]): MediaStreamState => ({
  state: "ended",
  endReason,
  waitingFor: null,
});

describe("the player named to the hub", () => {
  it("is the phone’s own, and none for a browser that cannot play a segmented stream", () => {
    expect(streamPlayerOf("ios")).toBe("ios");
    expect(streamPlayerOf("android")).toBe("android");
    expect(streamPlayerOf("web")).toBeNull();
    expect(streamPlayerOf("windows")).toBeNull();
  });
});

describe("after a renewal", () => {
  it.each([
    [{ state: "running", endReason: null, waitingFor: null } as const, "keep"],
    [
      {
        state: "sleeping",
        endReason: null,
        waitingFor: "converter-busy",
      } as const,
      "reopen",
    ],
    [ended("lease-expired"), "reopen"],
    [ended(null), "reopen"],
    [ended("detection-busy"), "stopped"],
    [ended("converter-failed"), "give-up"],
    [ended("replaced"), "give-up"],
  ])("%j: %s", (state, next) => {
    expect(afterRenew(state)).toBe(next);
  });
});

describe("the answer of openStream", () => {
  it("is nothing when it cannot be read", () => {
    expect(parseStreamAnswer(null)).toBeNull();
    expect(parseStreamAnswer({ delivery: "stream", streamId: "s" })).toBeNull();
  });

  it("keeps a refusal whose reason this app does not know, without a reason", () => {
    expect(
      parseStreamAnswer({
        delivery: "refused",
        reason: "new-one",
        slots: null,
      }),
    ).toEqual({
      delivery: "refused",
      why: null,
    });
  });
});
