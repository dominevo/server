/**
 * usePlayerStream — the film as the hub's segmented stream, in the same player, for a file this
 * device cannot take as it is. It is asked once by itself for a file known never to play, or once
 * after the player failed on the file, and never goes back to the file within one playback. While
 * it plays it is renewed; a stream that ended or fell asleep is opened again where the picture was;
 * it is closed when the player lets it go.
 *
 * The playlist covers the whole film, so every position on it is a position in the film.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useCapClient, logger } from "@dominevo/viewer-kit";
import type { MediaStreamPlayer } from "@dominevo/types";
import type { MediaItemDetail } from "./media-model.js";
import {
  afterRenew,
  parseStreamAnswer,
  parseStreamState,
  streamTakesSubtitleFiles,
  type StreamAnswer,
  type StreamWhy,
} from "./media-stream.js";
import {
  externalSubtitlePath,
  externalTextTrack,
  type PlayerSource as VideoSource,
  withExternalTrack,
} from "./media-subtitles.js";
import { authedSource, type MediaUrls } from "./media-urls.js";
import { mintDeviceId } from "./media-continuity.js";
import { loadDeviceId } from "./use-playback-device.js";
import { useForeground } from "./use-title-progress.js";
import { MEDIA_CAP } from "./use-media.js";

type ExternalSubtitle = MediaItemDetail["externalSubtitles"][number];
type OpenStream = Extract<StreamAnswer, { delivery: "stream" }>;

type Phase =
  /** Nothing was asked: the file is played, or is about to be. */
  | { readonly kind: "file" }
  | { readonly kind: "asking" }
  /** The stream was let go: a TV took the title, or the player gave up. */
  | { readonly kind: "closed" }
  | {
      readonly kind: "stream";
      readonly answer: OpenStream;
      /** The sound track asked for, else the one the hub chose. */
      readonly sound: number | null;
    }
  /** The one question was answered with no stream; `why` is `null` when the hub could not say. */
  | { readonly kind: "refused"; readonly why: StreamWhy | null }
  /** A stream that was running cannot go on. */
  | { readonly kind: "stopped"; readonly why: StreamWhy | null };

export interface PlayerStreamInput {
  readonly itemId: string;
  /** The player named to the hub; `null` where no stream can be played. */
  readonly player: MediaStreamPlayer | null;
  readonly platform: string;
  /** The file is one this device never plays, and the person did not ask to try it. */
  readonly never: boolean;
  /** Everything the question depends on has answered. */
  readonly ready: boolean;
  /** The sound track chosen, by its index in the file; `null` while none is. */
  readonly sound: number | null;
  /** The track the file plays when none is asked for. */
  readonly firstSound: number | null;
  readonly urls: MediaUrls;
  readonly externalSub: ExternalSubtitle | null;
  readonly delayMs: number;
  /** Where the picture is, or is to start. */
  readonly positionMs: () => number;
  /** A new source comes: keep the place to come back to. */
  readonly onReopen: () => void;
  /** There is nothing left to try: show the failure. */
  readonly onGiveUp: () => void;
}

export interface PlayerStream {
  /** The picture is the hub's business: no source of the file, and nothing refused up front. */
  readonly covers: boolean;
  readonly asking: boolean;
  readonly source: VideoSource | null;
  /** A running stream cannot go on. */
  readonly stopped: boolean;
  readonly why: StreamWhy | null;
  /** The player failed. True when a stream is being looked at; false: show the failure. */
  readonly failed: () => boolean;
  /** The file of the present source loaded. */
  readonly loaded: () => void;
  /** End the stream of this device, if one is open. */
  readonly release: () => void;
  /** A new attempt by the person: everything may be asked again. */
  readonly reset: () => void;
}

export function usePlayerStream(input: PlayerStreamInput): PlayerStream {
  const client = useCapClient();
  const [phase, setPhase] = useState<Phase>({ kind: "file" });
  const now = useRef(input);
  now.current = input;
  const held = useRef<Phase>(phase);
  held.current = phase;
  /** The one question of this playback was asked. */
  const asked = useRef(false);
  /** The stream the hub keeps for this device. */
  const open = useRef<string | null>(null);
  /** Raised by every new question and every release: an older answer is closed, not used. */
  const turn = useRef(0);
  const reopened = useRef(false);
  /** The stream asked for last has loaded in the player. */
  const ran = useRef(false);
  const renewing = useRef(false);

  const move = (next: Phase): void => {
    held.current = next;
    setPhase(next);
  };

  const close = (streamId: string): void => {
    void client
      .mutate(MEDIA_CAP, "closeStream", { streamId })
      .catch((error: unknown) => {
        logger.warn("media", "stream not closed", {
          itemId: now.current.itemId,
          error: String(error),
        });
      });
  };
  const release = (): void => {
    turn.current += 1;
    const { kind } = held.current;
    if (kind === "asking" || kind === "stream") move({ kind: "closed" });
    if (open.current === null) return;
    close(open.current);
    open.current = null;
  };

  /** `first`: the question that decides how this playback goes; `again`: a stream opened anew. */
  const ask = async (kind: "first" | "failed" | "again"): Promise<void> => {
    const { itemId, player, sound, firstSound, positionMs } = now.current;
    if (player === null) return;
    turn.current += 1;
    const mine = turn.current;
    asked.current = true;
    ran.current = false;
    move({ kind: "asking" });
    const other = sound === firstSound ? null : sound;
    let answer: StreamAnswer | null = null;
    try {
      const clientId = (await loadDeviceId()) ?? mintDeviceId(Math.random);
      answer = parseStreamAnswer(
        await client.mutate(MEDIA_CAP, "openStream", {
          itemId,
          clientId,
          player,
          positionMs: Math.round(positionMs()),
          ...(other === null ? {} : { audioStream: other }),
          ...(kind === "failed" ? { failed: "original" } : {}),
        }),
      );
    } catch (error) {
      logger.warn("media", "stream not opened", {
        itemId,
        error: String(error),
      });
    }
    if (mine !== turn.current) {
      if (answer?.delivery === "stream") close(answer.streamId);
      return;
    }
    if (answer?.delivery === "stream") {
      open.current = answer.streamId;
      move({ kind: "stream", answer, sound: other ?? answer.audioStream });
      return;
    }
    release();
    const why = answer?.delivery === "refused" ? answer.why : null;
    logger.warn("media", "no stream for this film", {
      itemId,
      reason: why?.reason ?? answer?.delivery ?? "no-answer",
    });
    move({ kind: kind === "again" ? "stopped" : "refused", why });
    if (kind === "failed") now.current.onGiveUp();
  };

  const reopen = (): void => {
    now.current.onReopen();
    void ask("again");
  };
  const giveUp = (): void => {
    release();
    now.current.onGiveUp();
  };

  /** `errored`: the player gave the stream up, so one that is still converting is a failure. */
  const look = async (errored: boolean): Promise<void> => {
    const current = held.current;
    if (current.kind !== "stream" || renewing.current) return;
    const { streamId } = current.answer;
    const mine = turn.current;
    renewing.current = true;
    try {
      const state = parseStreamState(
        await client.mutate(MEDIA_CAP, "renewStream", { streamId }),
      );
      if (mine !== turn.current) return;
      const next = state === null ? "keep" : afterRenew(state);
      if (next === "keep") {
        if (errored) giveUp();
        return;
      }
      logger.warn("media", "stream no longer converting", {
        itemId: now.current.itemId,
        state: state?.state,
        endReason: state?.endReason,
        waitingFor: state?.waitingFor,
      });
      if (next === "stopped") {
        now.current.onReopen();
        release();
        move({
          kind: "stopped",
          why: { reason: "stopped-for-detection", slots: null },
        });
        return;
      }
      // One new stream; if that one ends before it even loaded, opening more would only repeat it.
      if (next === "give-up" || (reopened.current && !ran.current)) {
        giveUp();
        return;
      }
      reopened.current = true;
      reopen();
    } catch (error) {
      logger.warn("media", "stream not renewed", {
        itemId: now.current.itemId,
        error: String(error),
      });
      if (errored && mine === turn.current) giveUp();
    } finally {
      renewing.current = false;
    }
  };

  const { never, ready, player, itemId, sound } = input;
  const wanted = never && player !== null;
  useEffect(() => {
    if (wanted && ready && !asked.current) void ask("first");
  }, [wanted, ready, phase.kind]);

  // A stream carries one sound track: another one is another stream.
  useEffect(() => {
    if (phase.kind !== "stream" || sound === null || sound === phase.sound)
      return;
    reopen();
  }, [phase, sound]);

  const streamId = phase.kind === "stream" ? phase.answer.streamId : null;
  const renewEveryMs =
    phase.kind === "stream" ? phase.answer.renewEveryMs : null;
  const lookRef = useRef(look);
  lookRef.current = look;
  useEffect(() => {
    if (renewEveryMs === null) return;
    const timer = setInterval(() => void lookRef.current(false), renewEveryMs);
    return () => clearInterval(timer);
  }, [streamId, renewEveryMs]);

  // Back in front, after a lock or a long pause: ask at once, the timer may have slept.
  const foreground = useForeground();
  const wasForeground = useRef(foreground);
  useEffect(() => {
    if (foreground && !wasForeground.current) void lookRef.current(false);
    wasForeground.current = foreground;
  }, [foreground]);

  // Leaving the player, or another title in it.
  const releaseRef = useRef(release);
  releaseRef.current = release;
  useEffect(
    () => () => {
      releaseRef.current();
      asked.current = false;
      reopened.current = false;
      setPhase({ kind: "file" });
    },
    [itemId],
  );

  // A source is built once for a stream and a subtitle choice: an origin elected later must not
  // restart the picture, and another stream is another source.
  const { externalSub, delayMs, platform } = input;
  const source = useMemo((): VideoSource | null => {
    if (phase.kind !== "stream") return null;
    const { urls } = now.current;
    const address = urls.resolve(phase.answer.url);
    if (address === null) return null;
    const startMs = Math.round(now.current.positionMs());
    const at = startMs > 0 ? { startPosition: startMs } : {};
    // The address carries its own proof. The credential travels only so that a subtitle file,
    // which the player loads with the video's own, can be fetched.
    if (externalSub === null || !streamTakesSubtitleFiles(platform))
      return { uri: address, ...at };
    const subtitle = urls.resolve(
      externalSubtitlePath(externalSub.path, delayMs),
    );
    const base = { ...authedSource(address, urls.headersFor), ...at };
    return subtitle === null
      ? base
      : withExternalTrack(
          base,
          externalTextTrack(externalSub, subtitle),
          urls.headersFor(subtitle),
        );
  }, [phase, externalSub, delayMs, platform]);

  return {
    covers:
      phase.kind === "asking" ||
      phase.kind === "stream" ||
      phase.kind === "closed" ||
      phase.kind === "stopped" ||
      (phase.kind === "file" && wanted && !asked.current),
    asking: phase.kind === "asking",
    source,
    stopped: phase.kind === "stopped",
    why:
      phase.kind === "refused" || phase.kind === "stopped" ? phase.why : null,
    failed: () => {
      const current = held.current;
      if (current.kind === "asking") return true;
      if (current.kind === "stream") {
        void look(true);
        return true;
      }
      if (current.kind !== "file" || player === null || asked.current)
        return false;
      now.current.onReopen();
      void ask("failed");
      return true;
    },
    loaded: () => {
      if (held.current.kind === "stream") ran.current = true;
    },
    release,
    reset: () => {
      release();
      asked.current = false;
      reopened.current = false;
      move({ kind: "file" });
    },
  };
}
