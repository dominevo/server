/** Where the key of each keyed source is had, and the host's own name for the link. */
export interface SourceGuide {
  readonly url: string
  readonly site: string
  readonly hintKey: string
  /** What the key is called on that service. */
  readonly keyKey: string
}

export const SOURCE_GUIDES: Readonly<Record<string, SourceGuide>> = {
  tmdb: {
    url: 'https://www.themoviedb.org/signup',
    site: 'themoviedb.org',
    hintKey: 'media.settings.guide.tmdb',
    keyKey: 'media.settings.readToken',
  },
  tvdb: {
    url: 'https://thetvdb.com/',
    site: 'thetvdb.com',
    hintKey: 'media.settings.guide.tvdb',
    keyKey: 'media.settings.apiKey',
  },
  omdb: {
    url: 'https://www.omdbapi.com/apikey.aspx',
    site: 'omdbapi.com',
    hintKey: 'media.settings.guide.omdb',
    keyKey: 'media.settings.apiKey',
  },
  fanart: {
    url: 'https://fanart.tv/',
    site: 'fanart.tv',
    hintKey: 'media.settings.guide.fanart',
    keyKey: 'media.settings.apiKey',
  },
}
