/**
 * MediaPlayerRefusal — what the player shows in place of the picture: the file could not be read,
 * the player really failed, or this kind of device is certain never to play the format. The last
 * is a table's verdict, not a fact about this device, so it always comes with "Try anyway"; these
 * forms offer a TV when the home server can play on one. When the hub could not say where the title
 * was left, the picture waits: ask again, or start over on purpose. A file that did not come in time
 * is asked for again, from the same point, or from the beginning.
 */
import React from "react";
import { MediaCannotPlay, type CannotPlayAction } from "./MediaCannotPlay.js";
import {
  otherPlatformsThatPlay,
  type DeviceKind,
  type Playability,
  type ProbedFile,
} from "./media-playability.js";
import { cannotPlayCopy, deviceLowerKey } from "./media-playability-text.js";
import { WAIT_LIMIT_MS } from "./media-player-wait.js";
import { useMediaT } from "./use-media-t.js";
import { streamRefusalText, type StreamWhy } from "./media-stream.js";

/**
 * `unsupported`: this page cannot be given the file at all. `load-failed`: the title or its file
 * could not be read. `failed`: the player gave up on it. `never`: not tried yet, refused up front.
 * `too-long`: the picture waited for the file longer than a person should.
 * `position-unknown`: the saved position could not be read, so where to start is not known.
 * `stopped`: the hub's stream of the film cannot go on.
 */
export type PlayerRefusalReason =
  | "unsupported"
  | "load-failed"
  | "failed"
  | "too-long"
  | "never"
  | "position-unknown"
  | "stopped";

export interface PlayerRefusalInput {
  readonly supported: boolean;
  readonly loadFailed: boolean;
  /** The hub's stream was running and cannot go on. */
  readonly stopped: boolean;
  /** The player reported an error on this file. */
  readonly failed: boolean;
  /** The wait for the picture was given up. */
  readonly tooLong: boolean;
  readonly verdict: Playability;
  /** The person asked to try a file refused up front. */
  readonly tryAnyway: boolean;
  /** The saved position was asked for and could not be read, and no other start was asked. */
  readonly positionFailed: boolean;
}

/** Why the picture is not shown, or `null` when the player runs. */
export function playerRefusal(
  input: PlayerRefusalInput,
): PlayerRefusalReason | null {
  if (!input.supported) return "unsupported";
  if (input.loadFailed) return "load-failed";
  if (input.stopped) return "stopped";
  if (input.failed) return "failed";
  if (input.tooLong) return "too-long";
  if (input.verdict.verdict === "cannot" && !input.tryAnyway) return "never";
  return input.positionFailed ? "position-unknown" : null;
}

export interface MediaPlayerRefusalProps {
  readonly reason: PlayerRefusalReason;
  readonly top: number;
  readonly itemKind: string;
  readonly device: DeviceKind;
  readonly platform: string;
  readonly file: ProbedFile | null;
  readonly verdict: Playability;
  /** Why the hub gives no stream of the film, when it said. */
  readonly why: StreamWhy | null;
  /** "Play on a TV"; `null` when the home server has no such service or the title is not known. */
  readonly onCast: (() => void) | null;
  readonly onRetry: () => void;
  readonly onTryAnyway: () => void;
  /** Play from the beginning, chosen by the person. */
  readonly onStartOver: () => void;
  readonly onClose: () => void;
}

export function MediaPlayerRefusal({
  reason,
  top,
  itemKind,
  device,
  platform,
  file,
  verdict,
  why,
  onCast,
  onRetry,
  onTryAnyway,
  onStartOver,
  onClose,
}: MediaPlayerRefusalProps): React.JSX.Element {
  const t = useMediaT();
  if (reason === "position-unknown")
    return (
      <MediaCannotPlay
        top={top}
        title={t("media.progress.unknown")}
        body={t("media.progress.startOverBody")}
        primary={{
          label: t("media.common.retry"),
          icon: "rotate-cw",
          testID: "media-cannot-retry",
          onPress: onRetry,
        }}
        secondary={{
          label: t("media.movie.fromStart"),
          testID: "media-cannot-start-over",
          onPress: onStartOver,
        }}
        onClose={onClose}
      />
    );
  if (reason === "too-long")
    return (
      <MediaCannotPlay
        top={top}
        title={t("media.player.tooLong")}
        body={t("media.player.tooLongBody", {
          seconds: Math.round(WAIT_LIMIT_MS / 1_000),
        })}
        primary={{
          label: t("media.common.retry"),
          icon: "rotate-cw",
          testID: "media-cannot-retry",
          onPress: onRetry,
        }}
        secondary={{
          label: t("media.movie.fromStart"),
          testID: "media-cannot-start-over",
          onPress: onStartOver,
        }}
        onClose={onClose}
      />
    );
  const said =
    why === null ||
    (reason !== "never" && reason !== "failed" && reason !== "stopped")
      ? null
      : // A file that only may not play keeps its likely reason: it says more than "needs converting".
        reason === "failed" && why.reason === "picture-conversion-needed"
        ? null
        : streamRefusalText(t, why, t(deviceLowerKey(device)));
  const copy =
    reason === "unsupported" || reason === "stopped"
      ? {
          title: t(
            reason === "stopped"
              ? "media.stream.stopped"
              : "media.player.unsupported",
          ),
          body: null,
          footnotes: [],
        }
      : cannotPlayCopy(t, {
          itemKind,
          device,
          verdict: reason === "load-failed" ? { verdict: "plays" } : verdict,
          also: otherPlatformsThatPlay(file, platform),
        });
  const secondary: CannotPlayAction =
    reason === "never"
      ? {
          label: t("media.cannot.tryAnyway"),
          testID: "media-cannot-try",
          onPress: onTryAnyway,
        }
      : {
          label: t("media.common.retry"),
          testID: "media-cannot-retry",
          onPress: onRetry,
        };
  return (
    <MediaCannotPlay
      top={top}
      title={copy.title}
      body={said ?? copy.body}
      footnotes={copy.footnotes}
      primary={
        onCast === null
          ? null
          : {
              label: t("media.cast.playOnATv"),
              icon: "cast",
              testID: "media-cannot-cast",
              onPress: onCast,
            }
      }
      secondary={secondary}
      onClose={onClose}
    />
  );
}
