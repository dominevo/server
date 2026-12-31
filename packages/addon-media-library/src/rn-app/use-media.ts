/**
 * use-media — the data hooks of the media app over the `media-library` capability
 * (router key `mediaLibrary`), through the host's cap client and query cache. Every method
 * is per-caller: a person reads and writes only their own progress.
 *
 * An unanswered query is not an empty library: each hook returns the TanStack result, and a
 * failed read THROWS so a screen can say "could not load" instead of painting an empty shelf.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type UseQueryResult,
} from "@tanstack/react-query";
import * as ViewerKit from "@dominevo/viewer-kit";
import { PROGRESS_REREAD_INTERVAL_MS } from "../progress-cadence.js";
import {
  parseContinue,
  parseDetail,
  parseItemDetails,
  parsePage,
  parsePlaybackLinks,
  parseProgress,
  parseSeasons,
  parseStreamingList,
  parseRecentList,
  parseSummaryList,
  type MediaContinueEntry,
  type MediaItemDetail,
  type MediaItemDetails,
  type MediaItemPage,
  type MediaItemSummary,
  type MediaPlaybackLinks,
  type MediaRecentEntry,
  type MediaProgress,
  type MediaSeason,
  type StreamingTitle,
} from "./media-model.js";
import { selectNextEpisode, stampedWrite } from "./media-progress.js";
import {
  applyItemMark,
  applyParentCounts,
  applyParentMark,
} from "./media-mark-cache.js";
import { markPendingOf } from "./media-mark-pending.js";
import {
  createWrittenProgress,
  isOnTv,
  keepProgress,
  playsHere,
  readPastWrites,
  tvTurn,
} from "./media-progress-cache.js";
import { usePlaybackDevice } from "./use-playback-device.js";
import { seasonsWatchActions, type WatchAction } from "./media-watched.js";
import { buildMediaUrls, type MediaUrls } from "./media-urls.js";
import { withProgress, type BrowsePage } from "./media-browse.js";
import { withMediaLanguage } from "./media-language.js";
import {
  parseFetchedSubtitle,
  parseOnlineQuota,
  parseOnlineResults,
  type OnlineQuota,
  type OnlineSubtitle,
} from "./media-online-subtitles.js";
import type { ExternalSubtitle } from "./media-subtitles.js";
import {
  liveWatchlisted,
  toggleWatchlistOptimistically,
  type WatchlistOutcome,
} from "./media-watchlist.js";

const { useAuthHeaders, useCapClient, useKitLanguage, useKitMediaOrigin } =
  ViewerKit;

/** One bulk read gives up after this long: a shelf says "could not load" rather than spinning. */
const BULK_QUERY_DEADLINE_MS = 12_000;

export const MEDIA_CAP = "mediaLibrary";
/** Every method this surface calls; the spec checks each against the capability the hub serves. */
export const MEDIA_METHODS = [
  "listContinue",
  "listRecentlyAdded",
  "listSeries",
  "listMovies",
  "browse",
  "search",
  "searchLibrary",
  "searchElsewhere",
  "getItem",
  "getPlaybackLinks",
  "openStream",
  "renewStream",
  "closeStream",
  "listSeasons",
  "listEpisodes",
  "listAbsentEpisodes",
  "getProgress",
  "setProgress",
  "markWatched",
  "dismissContinue",
  "getPlaybackPrefs",
  "setPlaybackPrefs",
  "getSeriesLanguage",
  "setSeriesLanguage",
  "listWatchlist",
  "setWatchlisted",
  "getItemDetails",
  "getAgeLimit",
  "listAgeLimits",
  "setAgeLimit",
  "searchSubtitles",
  "fetchSubtitle",
  "subtitleQuota",
  "listFollowed",
  "followEpisodes",
  "calendar",
  "searchSeries",
  "lookupMovies",
  "follow",
  "unfollow",
] as const;
/** The plugin's own cache namespace: the host's QueryClient is shared with the viewer's own screens. */
export const MEDIA_KEY = ["plugin", "media"] as const;
/** The paged lists of the sections: a watched mark changes one tile of them, in place. */
const BROWSE_SEGMENT = "browse";
export const BROWSE_KEY = [...MEDIA_KEY, BROWSE_SEGMENT] as const;
export const HOME_ROW_LIMIT = 20;
export const BROWSE_PAGE_LIMIT = 500;

type CapClient = ReturnType<typeof useCapClient>;

interface ClientRef {
  readonly client: () => CapClient;
  readonly connected: boolean;
}

/** The host connects before it mounts a plugin; a read that cannot be answered throws and the screen says so. */
function useClientRef(): ClientRef {
  const capClient = useCapClient();
  return useMemo(
    () => ({ client: () => capClient, connected: true }),
    [capClient],
  );
}

async function read(
  client: CapClient,
  method: string,
  input: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const raw = await client.query(MEDIA_CAP, method, input, {
    deadlineMs: BULK_QUERY_DEADLINE_MS,
  });
  // A hub with no such capability answers null: the library is absent, never "empty".
  if (raw === null || raw === undefined)
    throw new Error("media library not available");
  return raw;
}

/** The active UI language of the viewer, as a language code. */
export function useMediaLanguage(): string {
  return useKitLanguage().resolved;
}

/** The media data plane: the host's elected origin, joined to hub-relative paths. */
export function useMediaUrls(): MediaUrls {
  const { origin, ready, reportFailure } = useKitMediaOrigin();
  const headersFor = useAuthHeaders();
  return useMemo(
    () => buildMediaUrls(origin, ready, headersFor, reportFailure),
    [origin, ready, headersFor, reportFailure],
  );
}

export type { MediaUrls } from "./media-urls.js";

export function useContinue(): UseQueryResult<readonly MediaContinueEntry[]> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  return useQuery({
    queryKey: [...MEDIA_KEY, "continue", language],
    enabled: connected,
    queryFn: async () =>
      parseContinue(
        await read(
          client(),
          "listContinue",
          withMediaLanguage({ limit: HOME_ROW_LIMIT }, language),
        ),
      ),
  });
}

export function useRecentlyAdded(): UseQueryResult<
  readonly MediaRecentEntry[]
> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  return useQuery({
    queryKey: [...MEDIA_KEY, "recent", language],
    enabled: connected,
    queryFn: async () =>
      parseRecentList(
        await read(
          client(),
          "listRecentlyAdded",
          withMediaLanguage({ limit: HOME_ROW_LIMIT }, language),
        ),
      ),
  });
}

export function useMediaSearch(
  query: string,
): UseQueryResult<readonly MediaItemSummary[]> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  const trimmed = query.trim();
  return useQuery({
    queryKey: [...MEDIA_KEY, "search", trimmed, language],
    enabled: connected && trimmed.length > 0,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      parseSummaryList(
        await read(
          client(),
          "search",
          withMediaLanguage({ query: trimmed, limit: 60 }, language),
        ),
      ),
  });
}

/** How long typing must pause before the online search asks: each ask costs TMDB requests. */
export const ELSEWHERE_DEBOUNCE_MS = 400;

/**
 * Titles outside the library with the subscribed services that stream them. A separate query from
 * the library search: its failure or its absence leaves the library hits untouched.
 */
export function useMediaElsewhere(
  query: string,
): UseQueryResult<readonly StreamingTitle[]> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  const trimmed = query.trim();
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(trimmed), ELSEWHERE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed]);
  return useQuery({
    queryKey: [...MEDIA_KEY, "elsewhere", settled, language],
    enabled: connected && settled.length > 0 && settled === trimmed,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () =>
      parseStreamingList(
        await read(
          client(),
          "searchElsewhere",
          withMediaLanguage({ query: settled, limit: 10 }, language),
        ),
      ),
  });
}

export function useItem(
  itemId: string | null,
): UseQueryResult<MediaItemDetail | null> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  return useQuery({
    queryKey: [...MEDIA_KEY, "item", itemId, language],
    enabled: connected && itemId !== null,
    queryFn: async () =>
      parseDetail(
        await read(
          client(),
          "getItem",
          withMediaLanguage({ itemId }, language),
        ),
      ),
  });
}

/**
 * Signed links to one item's bytes, for a `<video>` that cannot send a credential. Never served from
 * cache: a link the cache kept could be a dead one, and minting is one cheap call (`null` = no file).
 */
export function usePlaybackLinks(
  itemId: string,
  enabled: boolean,
): UseQueryResult<MediaPlaybackLinks | null> {
  const { client, connected } = useClientRef();
  return useQuery({
    queryKey: [...MEDIA_KEY, "playback-links", itemId],
    enabled: connected && enabled,
    staleTime: 0,
    gcTime: 0,
    retry: 1,
    queryFn: async () =>
      parsePlaybackLinks(await read(client(), "getPlaybackLinks", { itemId })),
  });
}

export function useSeasons(
  seriesId: string | null,
): UseQueryResult<readonly MediaSeason[]> {
  const { client, connected } = useClientRef();
  return useQuery({
    queryKey: [...MEDIA_KEY, "seasons", seriesId],
    enabled: connected && seriesId !== null,
    queryFn: async () =>
      parseSeasons(await read(client(), "listSeasons", { seriesId })),
  });
}

export function useEpisodes(
  seriesId: string | null,
  seasonNumber: number | null,
): UseQueryResult<readonly MediaItemSummary[]> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  return useQuery({
    queryKey: [...MEDIA_KEY, "episodes", seriesId, seasonNumber, language],
    enabled: connected && seriesId !== null && seasonNumber !== null,
    queryFn: async () =>
      parseSummaryList(
        await read(
          client(),
          "listEpisodes",
          withMediaLanguage({ seriesId, seasonNumber }, language),
        ),
      ),
  });
}

/** The videos of one album, newest published first, each with the caller's progress. */
export function useAlbumVideos(
  albumId: string,
): UseQueryResult<readonly MediaItemSummary[]> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  return useQuery({
    queryKey: [...MEDIA_KEY, "album-videos", albumId, language],
    enabled: connected,
    queryFn: async () =>
      parseSummaryList(
        await read(
          client(),
          "listAlbumVideos",
          withMediaLanguage({ albumId }, language),
        ),
      ),
  });
}

/** Where the caller's saved position in one item is cached. */
export const progressKey = (itemId: string | null) =>
  [...MEDIA_KEY, "progress", itemId] as const;

/**
 * The caller's saved position in one item. The player resumes from it and reads it once. A title
 * page passes `watching` (it is focused, the app is in front): the position is then re-read on an
 * interval, and at once when the page comes back with an answer older than that.
 */
export function useProgress(
  itemId: string | null,
  watching = false,
): UseQueryResult<MediaProgress | null> {
  const { client, connected } = useClientRef();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: progressKey(itemId),
    enabled: connected && itemId !== null,
    // The player owns the live position; the saved one is read once on open.
    staleTime: Number.POSITIVE_INFINITY,
    refetchInterval: progressRereadMs(watching),
    // whether anybody is looking is `watching`, decided by the page
    refetchIntervalInBackground: true,
    // `null` is an answer here: nobody began this title. Only a call that throws is a failure.
    queryFn: () =>
      readPastWrites(queryClient, progressKey(itemId), async () =>
        parseProgress(
          await client().query(
            MEDIA_CAP,
            "getProgress",
            { itemId },
            { deadlineMs: BULK_QUERY_DEADLINE_MS },
          ),
        ),
      ),
  });
  const answeredAt = query.dataUpdatedAt;
  const refetch = query.refetch;
  useEffect(() => {
    if (!watching || answeredAt <= 0) return;
    if (Date.now() - answeredAt >= PROGRESS_REREAD_INTERVAL_MS) void refetch();
    // only when the page comes back to the front: the interval covers the rest
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching]);
  return query;
}

/** How often a position is re-read: on the interval while somebody looks, else never. */
export function progressRereadMs(watching: boolean): number | false {
  return watching ? PROGRESS_REREAD_INTERVAL_MS : false;
}

/** The series behind a set of episodes (their title and poster), keyed by series id. */
export function useSeriesMap(
  ids: readonly (string | null)[],
): ReadonlyMap<string, MediaItemDetail> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  const unique = useMemo(
    () => [...new Set(ids.filter((id): id is string => id !== null))],
    [ids],
  );
  const results = useQueries({
    queries: unique.map((itemId) => ({
      // Same key as `useItem`, so a series page already open answers this from cache.
      queryKey: [...MEDIA_KEY, "item", itemId, language],
      enabled: connected,
      queryFn: async () =>
        parseDetail(
          await read(
            client(),
            "getItem",
            withMediaLanguage({ itemId }, language),
          ),
        ),
    })),
  });
  return useMemo(() => {
    const out = new Map<string, MediaItemDetail>();
    for (const r of results)
      if (r.data !== undefined && r.data !== null) out.set(r.data.id, r.data);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.map((r) => r.dataUpdatedAt).join(",")]);
}

type EpisodeRef = Pick<
  MediaItemSummary,
  "id" | "seriesId" | "seasonNumber" | "episodeNumber"
>;

/** The episode after `current`: the rest of its season, then the next season's first. */
async function fetchNextEpisode(
  c: CapClient,
  current: EpisodeRef,
  language: string,
): Promise<MediaItemSummary | null> {
  const seriesId = current.seriesId;
  const season = current.seasonNumber;
  if (seriesId === null || season === null) return null;
  const same = parseSummaryList(
    await read(
      c,
      "listEpisodes",
      withMediaLanguage({ seriesId, seasonNumber: season }, language),
    ),
  );
  const within = selectNextEpisode(current, same, []);
  if (within !== null) return within;
  const following = parseSummaryList(
    await read(
      c,
      "listEpisodes",
      withMediaLanguage({ seriesId, seasonNumber: season + 1 }, language),
    ),
  );
  return selectNextEpisode(current, [], following);
}

export function useNextEpisode(
  current: MediaItemDetail | null,
): UseQueryResult<MediaItemSummary | null> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  return useQuery({
    queryKey: [...MEDIA_KEY, "next", current?.id ?? null, language],
    enabled: connected && current !== null && current.kind === "episode",
    queryFn: async () =>
      current === null ? null : fetchNextEpisode(client(), current, language),
  });
}

export interface ProgressWrite {
  readonly itemId: string;
  readonly positionMs: number;
  readonly durationMs: number;
  /** Whether playback goes on after this write (`false`: pause, exit, end). */
  readonly playing: boolean;
}

export interface MediaProgressWriter {
  readonly write: (input: ProgressWrite) => Promise<MediaProgress | null>;
  readonly markWatched: (
    itemId: string,
    watched: boolean,
  ) => Promise<MediaProgress | null>;
}

/**
 * The two writes of the player. They are RPCs stamped with the client clock
 * (`updatedAt`): the hub keeps the later write, so a retry that arrives late
 * cannot rewind a position. A failed write resolves `null` and is retried by
 * the next tick; the shelves are re-asked once playback ends. A position is signed with this
 * device, so another device can say where it was left. When playback stops, and at the first position
 * of a title that had none, the hub's answer becomes the cached saved position (`useProgress`).
 */
export function useMediaProgressWriter(): MediaProgressWriter {
  const { client } = useClientRef();
  const queryClient = useQueryClient();
  const device = usePlaybackDevice();
  const setProgress = useMutation({
    mutationFn: async (input: ProgressWrite): Promise<MediaProgress | null> => {
      return parseProgress(
        await client().mutate(MEDIA_CAP, "setProgress", {
          ...stampedWrite(input, Date.now()),
          // which device the position is left on; a write before the id is read goes without
          ...(device !== null ? { device } : {}),
        }),
      );
    },
  });
  const mark = useMutation({
    mutationFn: async (input: {
      itemId: string;
      watched: boolean;
      updatedAt: number;
    }): Promise<MediaProgress | null> =>
      parseProgress(await client().mutate(MEDIA_CAP, "markWatched", input)),
    onMutate: ({ itemId }) => {
      const pending = markPendingOf(queryClient);
      return { turn: pending.turn(itemId), done: pending.hold(itemId) };
    },
    onSettled: (_progress, _error, _input, context) => context?.done(),
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: MEDIA_KEY });
    },
    onSuccess: (progress, input, context) => {
      // a later mark of the same item is on its way: its answer is the one that counts
      if (!markPendingOf(queryClient).isLatest(input.itemId, context.turn))
        return;
      if (progress === null) {
        void queryClient.invalidateQueries({ queryKey: MEDIA_KEY });
        return;
      }
      // A mark on a series answers for one of its episodes; what is cached of the others is not known any more.
      if (progress.itemId !== input.itemId) {
        applyParentMark(queryClient, MEDIA_KEY, input, progress.itemId);
        applyParentCounts(queryClient, MEDIA_KEY, input);
      } else applyItemMark(queryClient, MEDIA_KEY, progress);
      keepProgress(queryClient, progressKey(progress.itemId), progress);
      // A list takes the new progress on its tile at once; what only the hub can say (whether the
      // title still passes the filter, where it now sorts) comes with the re-read below.
      // One episode that was kept as watched does not make a series marked not watched a watched one.
      const tile =
        progress.itemId === input.itemId
          ? progress
          : { ...progress, watched: input.watched && progress.watched };
      queryClient.setQueriesData<InfiniteData<BrowsePage>>(
        { queryKey: BROWSE_KEY },
        (data) =>
          data === undefined
            ? data
            : {
                ...data,
                pages: [...withProgress(data.pages, input.itemId, tile)],
              },
      );
      // What is on screen reads again behind what it shows, the loaded pages of a list included;
      // what is not on screen is only noted as old, and read when next opened.
      void queryClient.invalidateQueries({ queryKey: MEDIA_KEY });
    },
  });
  const written = useMemo(createWrittenProgress, []);
  return useMemo(
    () => ({
      write: async (input) => {
        const key = progressKey(input.itemId);
        const turn = tvTurn(queryClient, input.itemId);
        const keep = (position: MediaProgress | null): void => {
          if (position !== null && !isOnTv(queryClient, input.itemId))
            keepProgress(queryClient, key, position);
        };
        if (input.playing) playsHere(queryClient, input.itemId);
        // before the answer, which may never come: the title can be opened again meanwhile
        keep(written.asked(input.itemId, input.playing, turn));
        const answer = await setProgress.mutateAsync(input).catch(() => null);
        const last = written.settled(
          input.itemId,
          answer,
          queryClient.getQueryData(key),
          turn,
        );
        // a TV took or left the title meanwhile: this write is from before
        if (tvTurn(queryClient, input.itemId) === turn) keep(last);
        return answer;
      },
      markWatched: (itemId, watched) =>
        mark
          .mutateAsync(stampedWrite({ itemId, watched }, Date.now()))
          .catch(() => null),
    }),
    [setProgress.mutateAsync, mark.mutateAsync, queryClient, written],
  );
}

/** Re-ask every shelf and series page (after playback: the continue row and watched marks moved). */
export function useRefreshMedia(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: MEDIA_KEY });
  }, [queryClient]);
}

/**
 * For a series, how to ask which marks it offers: its seasons' counts, through
 * the cache the series page shares (a stale answer is refetched when the sheet opens).
 */
export function useSeriesWatchActions(): (
  seriesId: string,
) => () => Promise<readonly WatchAction[]> {
  const { client } = useClientRef();
  const queryClient = useQueryClient();
  return useCallback(
    (seriesId) => async () => {
      const seasons = await queryClient.fetchQuery({
        queryKey: [...MEDIA_KEY, "seasons", seriesId],
        staleTime: 5_000,
        queryFn: async () =>
          parseSeasons(await read(client(), "listSeasons", { seriesId })),
      });
      return seasonsWatchActions(seasons);
    },
    [client, queryClient],
  );
}

/** The caller's My list, latest added first (the home shelf asks for one row's worth). */
export function useWatchlist(): UseQueryResult<MediaItemPage> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  return useQuery({
    queryKey: [...MEDIA_KEY, "watchlist", language],
    enabled: connected,
    queryFn: async () => {
      const page = parsePage(
        await read(
          client(),
          "listWatchlist",
          withMediaLanguage({ offset: 0, limit: HOME_ROW_LIMIT }, language),
        ),
      );
      if (page === null) throw new Error("unreadable page");
      return page;
    },
  });
}

/** Genres, runtime, credits and cast of one item; `null` when the hub has none. */
export function useItemDetails(
  itemId: string | null,
): UseQueryResult<MediaItemDetails | null> {
  const { client, connected } = useClientRef();
  const language = useMediaLanguage();
  return useQuery({
    queryKey: [...MEDIA_KEY, "details", itemId, language],
    enabled: connected && itemId !== null,
    queryFn: async () =>
      parseItemDetails(
        await read(
          client(),
          "getItemDetails",
          withMediaLanguage({ itemId }, language),
        ),
      ),
  });
}

function isWatchlistAnswer(raw: unknown, on: boolean): boolean {
  return (
    typeof raw === "object" && raw !== null && "on" in raw && raw.on === on
  );
}

/**
 * Put a series or a movie on My list or take it off. The shelves and buttons
 * flip at once and are put back when the hub refuses. One write per item at a
 * time: a tap while one is in flight resolves `busy` and does nothing.
 */
export function useSetWatchlisted(): (
  itemId: string,
  on: boolean,
) => Promise<WatchlistOutcome> {
  const { client } = useClientRef();
  const queryClient = useQueryClient();
  return useCallback(
    (itemId, on) =>
      toggleWatchlistOptimistically(
        queryClient,
        { all: MEDIA_KEY, list: [...MEDIA_KEY, "watchlist"] },
        itemId,
        on,
        async () => {
          const raw = await client().mutate(MEDIA_CAP, "setWatchlisted", {
            itemId,
            on,
          });
          if (!isWatchlistAnswer(raw, on))
            throw new Error("watchlist write refused");
          return on;
        },
      ),
    [client, queryClient],
  );
}

/**
 * Flip an item's list state from what the cache says AT THE TAP — a menu that
 * opened earlier must not act on the value it captured. `fallbackOn` is used
 * only when no cached row says.
 */
export function useToggleWatchlisted(): (
  itemId: string,
  fallbackOn: boolean,
) => Promise<WatchlistOutcome> {
  const set = useSetWatchlisted();
  const queryClient = useQueryClient();
  return useCallback(
    (itemId, fallbackOn) =>
      set(
        itemId,
        !(liveWatchlisted(queryClient, MEDIA_KEY, itemId) ?? fallbackOn),
      ),
    [set, queryClient],
  );
}

/**
 * The subtitles the provider offers for an item in one language. A refusal (`not-configured`, a limit)
 * is the query's error, never an empty list, so the sheet can name it; it is not retried on its own,
 * every ask costs the provider a request.
 */
export function useOnlineSubtitles(
  itemId: string,
  language: string,
): UseQueryResult<readonly OnlineSubtitle[]> {
  const { client, connected } = useClientRef();
  return useQuery({
    queryKey: [...MEDIA_KEY, "subtitle-search", itemId, language],
    enabled: connected,
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () =>
      parseOnlineResults(
        await read(client(), "searchSubtitles", { itemId, language }),
      ),
  });
}

/** The online allowance left today; refreshed by every download. */
export function useOnlineQuota(): UseQueryResult<OnlineQuota> {
  const { client, connected } = useClientRef();
  return useQuery({
    queryKey: [...MEDIA_KEY, "subtitle-quota"],
    enabled: connected,
    retry: false,
    queryFn: async () =>
      parseOnlineQuota(await read(client(), "subtitleQuota", {})),
  });
}

/**
 * Download one result as a sidecar of the item. The item is read again before this resolves, so the
 * track the answer names is already in the item's list when the caller selects it.
 */
export function useFetchOnlineSubtitle(
  itemId: string,
): (fileId: number, language: string) => Promise<ExternalSubtitle> {
  const { client } = useClientRef();
  const queryClient = useQueryClient();
  return useCallback(
    async (fileId, language) => {
      const subtitle = parseFetchedSubtitle(
        await client().mutate(MEDIA_CAP, "fetchSubtitle", {
          itemId,
          fileId,
          language,
        }),
      );
      await queryClient.refetchQueries({
        queryKey: [...MEDIA_KEY, "item", itemId],
      });
      await queryClient.invalidateQueries({
        queryKey: [...MEDIA_KEY, "subtitle-quota"],
      });
      return subtitle;
    },
    [client, queryClient, itemId],
  );
}
