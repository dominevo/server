// @vitest-environment jsdom
/**
 * A film resumed at 10:03 whose file loads but does not come: the player reports 0 once before the jump
 * to the start lands, then nothing. That 0 is nobody's position. It is not written, not come back to and
 * not taken for a picture that runs, whatever ends the wait.
 */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { MediaPlayerScreen } from "../MediaPlayerScreen.js";
import { fakeHost } from "./host-stubs/fake-host.js";
import { appStateListeners } from "./host-stubs/react-native.js";
import { mountScreen } from "./mount.js";

const LIMIT_MS = 30_000;
const MOVIE = {
  id: "m1",
  kind: "movie",
  title: "The Long Harbour",
  addedAt: 1,
  playable: true,
  playPath: "/m/1",
  durationMs: 6_000_000,
  progress: null,
};
const SAVED = {
  itemId: "m1",
  positionMs: 603_000,
  durationMs: 6_000_000,
  watched: false,
  updatedAt: 5,
};
const TV = {
  deviceId: 1,
  name: "Living room TV",
  state: "idle",
  busy: false,
  sessionId: null,
};

const INTRO_AUTO = {
  subtitleLanguage: null,
  audioLanguage: null,
  autoplayNext: null,
  stillWatching: null,
  stillWatchingAfter: null,
  introSkip: "auto",
};

const pass = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const load = (): void =>
  act(() =>
    fakeHost.video?.onLoad?.({
      duration: 6000,
      audioTracks: [],
      textTracks: [],
    }),
  );
const at = (seconds: number): void =>
  act(() => fakeHost.video?.onProgress?.({ currentTime: seconds }));
const written = () =>
  fakeHost.mutations.filter((m) => m.method === "setProgress");
const waits = () =>
  fakeHost.logs.filter((l) => l.message.startsWith("playback wait"));
/** What reaches the hub from this scope: the viewer ships `warn` and `error` only. */
const shipped = () =>
  waits().filter((l) => l.level === "warn" || l.level === "error");

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const mount = async (
  startAtMs: number | null = null,
  hub: Record<string, unknown> = {},
) => {
  const view = mountScreen(
    createElement(MediaPlayerScreen, { itemId: "m1", startAtMs }),
    {
      "mediaLibrary.getItem": MOVIE,
      "mediaLibrary.getProgress": SAVED,
      ...hub,
    },
  );
  await pass(10);
  expect(fakeHost.videosOpen).toBe(1);
  return view;
};
type View = Awaited<ReturnType<typeof mount>>;
const retry = async (view: View): Promise<void> => {
  fireEvent.click(view.getByTestId("media-cannot-retry"));
  await pass(10);
  expect(fakeHost.videosOpen).toBe(1);
};

describe("a file that loads, says 0 once and then nothing", () => {
  it.each([
    ["the saved position", null, 600_000],
    ['"Continue here"', 2_470_000, 2_470_000],
  ])(
    "started from %s: given up, nothing is written and Retry goes there",
    async (_, asked, start) => {
      const view = await mount(asked);
      load();
      at(0);
      await pass(LIMIT_MS + 2_000);
      expect(view.getByTestId("media-cannot-play").textContent).toContain(
        "taking too long",
      );
      expect(written()).toEqual([]);
      await retry(view);
      expect(fakeHost.video?.source?.startPosition).toBe(start);
      load();
      expect(fakeHost.seeks).toEqual([]);
      view.unmount();
      expect(written()).toEqual([]);
    },
  );

  it("a player error in that state writes nothing, and Retry goes to the start", async () => {
    const view = await mount();
    load();
    at(0);
    act(() => fakeHost.video?.onError?.(new Error("network")));
    expect(written()).toEqual([]);
    // The hub is asked for a stream first; it has none here.
    await pass(10);
    await retry(view);
    expect(fakeHost.video?.source?.startPosition).toBe(600_000);
  });

  it("so does an error before the file loaded", async () => {
    const view = await mount();
    act(() => fakeHost.video?.onError?.(new Error("network")));
    await pass(10);
    await retry(view);
    expect(fakeHost.video?.source?.startPosition).toBe(600_000);
    expect(written()).toEqual([]);
  });

  it.each([
    ["leaving", (view: View) => view.unmount()],
    [
      "the background",
      () =>
        act(() =>
          [...appStateListeners].forEach((listener) => listener("background")),
        ),
    ],
    [
      "a pause",
      (view: View) => fireEvent.click(view.getByTestId("media-player-toggle")),
    ],
    [
      "the end of a file that never ran",
      () => act(() => fakeHost.video?.onEnd?.()),
    ],
  ])("%s writes nothing", async (_, leave) => {
    const view = await mount();
    load();
    at(0);
    leave(view);
    await pass(100);
    expect(fakeHost.mutations).toEqual([]);
  });

  it("landing on the start writes nothing either; the first real step does", async () => {
    const view = await mount();
    load();
    at(0);
    at(600);
    expect(written()).toEqual([]);
    at(600.5);
    view.unmount();
    await pass(10);
    expect(new Set(written().map((m) => m.input.positionMs))).toEqual(
      new Set([600_500]),
    );
  });

  it("a TV is asked to start where the picture was to start", async () => {
    const view = await mount(null, {
      "auth.me": { id: "u1" },
      "mediaCast.listTargets": [TV],
      "mediaCast.list": [],
      "mediaCast.start": { ok: false, reason: "busy" },
    });
    load();
    at(0);
    fireEvent.click(view.getByTestId("media-player-cast"));
    await pass(50);
    fireEvent.click(view.getByText("Play on Living room TV"));
    await pass(50);
    const start = fakeHost.mutations.find((m) => m.method === "start");
    expect(start?.input).toMatchObject({ positionMs: 600_000 });
  });

  it("a jump asked for before the file loaded does not move the start", async () => {
    const view = await mount();
    fireEvent.click(view.getByLabelText("Forward 10 seconds"));
    expect(fakeHost.seeks).toEqual([]);
    load();
    at(600);
    at(600.5);
    expect(view.queryByTestId("media-player-waiting")).toBeNull();
  });
});

/**
 * The player reports every 500 ms, playing on between two places of the film (seconds), under a finger
 * that keeps the controls up.
 */
const plays = async (from: number, to: number): Promise<void> => {
  for (let s = from; s <= to; s += 0.5) {
    at(s);
    fireEvent.touchMove(screen.getByTestId("media-player-page"));
    await pass(500);
  }
};
const positions = () => written().map((m) => m.input.positionMs);
const forward = (view: View) =>
  fireEvent.click(view.getByLabelText("Forward 10 seconds"));
const back = (view: View) =>
  fireEvent.click(view.getByLabelText("Back 10 seconds"));
const refuse = async (): Promise<void> => {
  act(() => fakeHost.video?.onError?.(new Error("network")));
  await pass(10);
};

describe("a film that ignores its start and plays from the top", () => {
  it("plays: the wait ends after 3 seconds, the person is told once, nothing is written", async () => {
    const view = await mount();
    load();
    await plays(0, 2.5);
    expect(view.queryByTestId("media-player-waiting")).not.toBeNull();
    expect(fakeHost.notices).toEqual([]);
    await plays(3, 45);
    expect(view.queryByTestId("media-player-waiting")).toBeNull();
    expect(view.queryByTestId("media-cannot-play")).toBeNull();
    expect(fakeHost.notices).toHaveLength(1);
    expect(JSON.stringify(fakeHost.notices[0])).toContain(
      "could not resume where you left it",
    );
    view.unmount();
    await pass(100);
    expect(fakeHost.mutations).toEqual([]);
  });

  it("is written again once it reaches the place it was left at", async () => {
    await mount();
    load();
    await plays(0, 4);
    at(599);
    at(599.5);
    await pass(10);
    expect(written()).toEqual([]);
    at(600.5);
    await pass(10);
    expect(positions()).toEqual([600_500]);
  });

  it("is written from where the person goes themselves", async () => {
    const view = await mount();
    load();
    await plays(0, 4);
    forward(view);
    await plays(14, 16);
    view.unmount();
    await pass(100);
    expect(positions().at(-1)).toBe(16_000);
  });

  it("keeps the place when it does not take the person’s jump either", async () => {
    const view = await mount();
    load();
    await plays(0, 4);
    forward(view);
    await plays(4.5, 9);
    view.unmount();
    await pass(100);
    expect(written()).toEqual([]);
  });

  it("is written from a landing off the place the person chose", async () => {
    const view = await mount();
    load();
    await plays(0, 4);
    for (let tap = 0; tap < 6; tap += 1) forward(view);
    expect(fakeHost.seeks.at(-1)).toBe(64);
    // the file has a place to start from 12 seconds before it
    await plays(52, 58);
    view.unmount();
    await pass(100);
    expect(positions().at(-1)).toBe(58_000);
  });

  it("is written from such a landing before the picture first ran, and nobody is told", async () => {
    const view = await mount();
    load();
    for (let tap = 0; tap < 6; tap += 1) back(view);
    expect(fakeHost.seeks.at(-1)).toBe(540);
    await plays(528, 534);
    view.unmount();
    await pass(100);
    expect(positions().at(-1)).toBe(534_000);
    expect(fakeHost.notices).toEqual([]);
  });

  it("counts as watched when it really ends", async () => {
    await mount();
    load();
    await plays(0, 4);
    act(() => fakeHost.video?.onEnd?.());
    await pass(100);
    expect(fakeHost.mutations.map((m) => m.method)).toContain("markWatched");
  });

  it("keeps the place through a Retry, which is not told again", async () => {
    const view = await mount();
    load();
    await plays(0, 20);
    await refuse();
    await retry(view);
    expect(fakeHost.video?.source?.startPosition).toBe(20_000);
    load();
    await plays(20, 40);
    view.unmount();
    await pass(100);
    expect(written()).toEqual([]);
    expect(fakeHost.notices).toHaveLength(1);
  });

  it("a TV is sent to the place it was left at", async () => {
    const view = await mount(null, {
      "auth.me": { id: "u1" },
      "mediaCast.listTargets": [TV],
      "mediaCast.list": [],
      "mediaCast.start": { ok: false, reason: "busy" },
    });
    load();
    await plays(0, 4);
    fireEvent.click(view.getByTestId("media-player-cast"));
    await pass(50);
    fireEvent.click(view.getByText("Play on Living room TV"));
    await pass(50);
    const start = fakeHost.mutations.find((m) => m.method === "start");
    expect(start?.input).toMatchObject({ positionMs: 600_000 });
  });

  it.each([
    ["takes", 30, 60],
    ["does not take", 5.5, 60],
  ])(
    "an intro skipped by itself, a jump the player %s, does not give it up",
    async (_, from, to) => {
      const view = await mount(null, {
        "mediaLibrary.getItem": {
          ...MOVIE,
          markers: { intro: { startSec: 5, endSec: 30 }, credits: null },
        },
        "mediaLibrary.getPlaybackPrefs": INTRO_AUTO,
      });
      load();
      await plays(0, 5);
      expect(fakeHost.seeks).toEqual([30]);
      await plays(from, to);
      expect(view.queryByTestId("media-cannot-play")).toBeNull();
      expect(fakeHost.seeks).toEqual([30]);
      view.unmount();
      await pass(100);
      expect(written()).toEqual([]);
    },
  );
});

describe("an intro skipped before the first step", () => {
  it("that the player does not take leaves a film that plays", async () => {
    const view = await mount(null, {
      "mediaLibrary.getItem": {
        ...MOVIE,
        markers: { intro: { startSec: 0, endSec: 90 }, credits: null },
      },
      "mediaLibrary.getProgress": null,
      "mediaLibrary.getPlaybackPrefs": INTRO_AUTO,
    });
    load();
    expect(fakeHost.seeks).toEqual([90]);
    await plays(0, 45);
    expect(view.queryByTestId("media-cannot-play")).toBeNull();
    expect(fakeHost.seeks).toEqual([90]);
    expect(fakeHost.notices).toEqual([]);
    expect(positions().length).toBeGreaterThan(0);
  });
});

describe("a start that lands off its place", () => {
  it("12 seconds past it is where the film is, and is written", async () => {
    const view = await mount();
    load();
    await plays(612, 613);
    expect(view.queryByTestId("media-player-waiting")).toBeNull();
    expect(positions()).toEqual([612_500]);
    expect(fakeHost.notices).toEqual([]);
  });

  it("6 seconds before it shows the picture after 3 seconds and says nothing", async () => {
    const view = await mount();
    load();
    await plays(594, 597);
    expect(view.queryByTestId("media-player-waiting")).toBeNull();
    expect(fakeHost.notices).toEqual([]);
    await plays(597.5, 601);
    expect(positions()).toEqual([600_000]);
  });
});

describe('"From the beginning" on the page of a file that takes too long', () => {
  it("forgets the place a Retry would go to, and writes from the top", async () => {
    const view = await mount();
    load();
    at(0);
    await pass(LIMIT_MS + 2_000);
    expect(view.getByTestId("media-cannot-retry")).toBeTruthy();
    fireEvent.click(view.getByTestId("media-cannot-start-over"));
    await pass(10);
    expect(fakeHost.videosOpen).toBe(1);
    expect(fakeHost.video?.source?.startPosition ?? 0).toBe(0);
    load();
    expect(fakeHost.seeks).toEqual([]);
    await plays(0, 6);
    expect(positions()).toEqual([5_000]);
    expect(fakeHost.notices).toEqual([]);
  });
});

describe("a place the person chose while paused", () => {
  it("is written on the way out, though the picture never moved", async () => {
    const view = await mount();
    load();
    at(600);
    fireEvent.click(view.getByTestId("media-player-toggle"));
    forward(view);
    forward(view);
    expect(written()).toEqual([]);
    view.unmount();
    await pass(100);
    expect(written().at(-1)?.input).toMatchObject({
      positionMs: 620_000,
      playing: false,
    });
  });
});

describe("a picture that ran", () => {
  it.each([
    ["leaving", (view: View) => view.unmount()],
    [
      "the background",
      () =>
        act(() =>
          [...appStateListeners].forEach((listener) => listener("background")),
        ),
    ],
    [
      "a pause",
      (view: View) => fireEvent.click(view.getByTestId("media-player-toggle")),
    ],
  ])("%s writes where it is, and that it stopped", async (_, leave) => {
    const view = await mount();
    load();
    at(600.5);
    at(603);
    leave(view);
    await pass(100);
    expect(written().at(-1)?.input).toMatchObject({
      positionMs: 603_000,
      playing: false,
    });
  });

  it("its end counts as watched", async () => {
    await mount();
    load();
    at(600.5);
    act(() => fakeHost.video?.onEnd?.());
    await pass(100);
    expect(fakeHost.mutations.map((m) => m.method)).toContain("markWatched");
  });
});

describe("a new source in mid-film", () => {
  it("Retry that stalls too still comes back to where the picture was", async () => {
    const view = await mount();
    load();
    at(600.5);
    at(601);
    act(() => fakeHost.video?.onError?.(new Error("network")));
    await pass(10);
    expect(written().at(-1)?.input).toMatchObject({ positionMs: 601_000 });
    const before = written().length;
    await retry(view);
    load();
    at(0);
    await pass(LIMIT_MS + 2_000);
    await retry(view);
    expect(fakeHost.video?.source?.startPosition).toBe(601_000);
    expect(written().length).toBe(before);
  });
});

describe("a seek during a wait", () => {
  it("has its own 30 seconds, and the place left behind is not a picture that runs", async () => {
    const view = await mount();
    load();
    at(600.5);
    at(601);
    await pass(LIMIT_MS - 1_000);
    fireEvent.click(view.getByLabelText("Forward 10 seconds"));
    // the player still says where it was
    at(601);
    at(601.1);
    await pass(LIMIT_MS - 2_000);
    expect(view.queryByTestId("media-cannot-play")).toBeNull();
    expect(waits().some((l) => l.message === "playback wait ended")).toBe(
      false,
    );
    await pass(3_000);
    expect(view.getByTestId("media-cannot-play")).toBeTruthy();
    expect(waits().at(-1)?.data).toMatchObject({ positionMs: 611_000 });
    await retry(view);
    expect(fakeHost.video?.source?.startPosition).toBe(611_000);
  });
});

describe("what a wait leaves in the hub log", () => {
  it("an ordinary short one leaves nothing", async () => {
    await mount();
    await pass(1_500);
    load();
    at(600.5);
    expect(waits().map((l) => l.message)).toEqual([
      "playback wait started",
      "playback wait ended",
    ]);
    expect(shipped()).toEqual([]);
  });

  it("one that lasts is there while it lasts, and its end too", async () => {
    await mount();
    load();
    at(0);
    await pass(8_000);
    expect(shipped().map((l) => l.message)).toEqual(["playback wait lasts"]);
    expect(shipped()[0]?.data).toMatchObject({
      itemId: "m1",
      cause: "open",
      loaded: true,
    });
    at(600.5);
    expect(shipped().map((l) => l.message)).toEqual([
      "playback wait lasts",
      "playback wait ended",
    ]);
    expect(shipped()[1]?.data).toMatchObject({ by: "running", cause: "open" });
  });

  it("one the person closed is there, short as it was", async () => {
    const view = await mount();
    await pass(2_000);
    view.unmount();
    expect(shipped().map((l) => l.message)).toEqual(["playback wait ended"]);
    expect(shipped()[0]?.data).toMatchObject({
      by: "rest",
      cause: "open",
      loaded: false,
    });
  });

  it.each([
    ["open", false, () => undefined],
    ["open", true, () => (load(), at(0))],
    ["stalled", true, () => (load(), at(600.5))],
    [
      "buffering",
      true,
      () => (
        load(),
        at(600.5),
        act(() => fakeHost.video?.onBuffer?.({ isBuffering: true }))
      ),
    ],
  ])("a given up one says why: %s, loaded %s", async (cause, loaded, play) => {
    await mount();
    play();
    await pass(LIMIT_MS + 2_500);
    expect(shipped().at(-1)).toMatchObject({
      message: "playback wait given up",
      data: { cause, loaded },
    });
  });
});
