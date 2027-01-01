/**
 * Google's sign-in for one person's own account, read-only scope. Two ways (D1351):
 *  - `redirect`: the ordinary sign-in of a "Web application" client, with `state` and the client
 *    secret, the parameters Google documents for it; it needs a return address Google accepts
 *    (https, a public host name, no raw IP);
 *  - `code`: the device flow of a "TVs and Limited Input devices" client, for a hub with no such
 *    address. Google refuses the device endpoint to any other client type (`invalid_client`), so one
 *    client cannot serve both.
 * Client secret, codes and tokens travel in request BODIES only, never in an address.
 */
import { z } from 'zod'
import { HttpStatusError, type RemoteFetch } from '../remote-fetch.js'

export const YOUTUBE_READONLY_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly'

export interface GoogleEndpoints {
  readonly authorize: string
  readonly token: string
  readonly deviceCode: string
  readonly revoke: string
}

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  deviceCode: 'https://oauth2.googleapis.com/device/code',
  revoke: 'https://oauth2.googleapis.com/revoke',
}

export interface GoogleClient {
  readonly clientId: string
  readonly clientSecret: string
}

const TokenSchema = z.object({
  access_token: z.string().min(1).meta({ secret: true }),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).meta({ secret: true }).optional(),
  scope: z.string().optional(),
})

const DeviceCodeSchema = z.object({
  device_code: z.string().min(1),
  user_code: z.string().min(1),
  verification_url: z.string().min(1),
  expires_in: z.number().positive(),
  interval: z.number().positive().default(5),
})

const OauthErrorSchema = z.object({ error: z.string() })

export interface GoogleTokens {
  readonly accessToken: string
  readonly expiresInSec: number
  /** Absent on a refresh: the one held stays. */
  readonly refreshToken: string | null
  readonly scope: string
}

export interface DeviceCode {
  readonly deviceCode: string
  readonly userCode: string
  readonly verificationUrl: string
  readonly expiresInSec: number
  readonly intervalSec: number
}

export type OauthFailure =
  /** The person has not confirmed yet. */
  | 'pending'
  | 'slow-down'
  | 'denied'
  | 'expired'
  /** Google does not accept the client id or secret, or the client is of the wrong type. */
  | 'client-refused'
  /** The stored sign-in is no longer accepted: the person must sign in again. */
  | 'sign-in-refused'
  | 'unreachable'

export type OauthAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: OauthFailure }

const FAILURES: Readonly<Record<string, OauthFailure>> = {
  authorization_pending: 'pending',
  slow_down: 'slow-down',
  access_denied: 'denied',
  expired_token: 'expired',
  invalid_client: 'client-refused',
  unauthorized_client: 'client-refused',
  invalid_grant: 'sign-in-refused',
}

function failureOf(error: unknown): OauthFailure {
  if (!(error instanceof HttpStatusError)) return 'unreachable'
  try {
    const parsed = OauthErrorSchema.safeParse(JSON.parse(error.body))
    if (parsed.success) return FAILURES[parsed.data.error] ?? 'unreachable'
  } catch {
    // not JSON: falls through
  }
  return 'unreachable'
}

/** Google's sign-in page for the ordinary way. Holds no secret: the client id and the state. */
export function authorizeUrl(
  clientId: string,
  redirectUri: string,
  state: string,
  endpoints: GoogleEndpoints = GOOGLE_ENDPOINTS,
): string {
  const url = new URL(endpoints.authorize)
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: YOUTUBE_READONLY_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  }).toString()
  return url.toString()
}

export interface GoogleOauth {
  deviceCode(client: GoogleClient): Promise<OauthAnswer<DeviceCode>>
  pollDevice(client: GoogleClient, deviceCode: string): Promise<OauthAnswer<GoogleTokens>>
  exchange(
    client: GoogleClient,
    code: string,
    redirectUri: string,
  ): Promise<OauthAnswer<GoogleTokens>>
  refresh(client: GoogleClient, refreshToken: string): Promise<OauthAnswer<GoogleTokens>>
  /** `true` when Google confirmed the sign-in is revoked (or no longer knew it). */
  revoke(token: string): Promise<boolean>
}

export function createGoogleOauth(
  fetch: RemoteFetch,
  endpoints: GoogleEndpoints = GOOGLE_ENDPOINTS,
): GoogleOauth {
  const post = async <S extends z.ZodType>(
    url: string,
    form: Readonly<Record<string, string>>,
    schema: S,
  ): Promise<OauthAnswer<z.infer<S>>> => {
    try {
      const body = await fetch(url, {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams(form).toString(),
        readErrorBody: true,
        sameOriginRedirects: true,
      })
      const parsed = schema.safeParse(JSON.parse(body.toString('utf8')))
      return parsed.success
        ? { ok: true, value: parsed.data }
        : { ok: false, failure: 'unreachable' }
    } catch (error) {
      return { ok: false, failure: failureOf(error) }
    }
  }
  const tokens = async (
    form: Readonly<Record<string, string>>,
  ): Promise<OauthAnswer<GoogleTokens>> => {
    const answer = await post(endpoints.token, form, TokenSchema)
    if (!answer.ok) return answer
    return {
      ok: true,
      value: {
        accessToken: answer.value.access_token,
        expiresInSec: answer.value.expires_in,
        refreshToken: answer.value.refresh_token ?? null,
        scope: answer.value.scope ?? '',
      },
    }
  }
  return {
    deviceCode: async (client) => {
      const answer = await post(
        endpoints.deviceCode,
        { client_id: client.clientId, scope: YOUTUBE_READONLY_SCOPE },
        DeviceCodeSchema,
      )
      if (!answer.ok) return answer
      return {
        ok: true,
        value: {
          deviceCode: answer.value.device_code,
          userCode: answer.value.user_code,
          verificationUrl: answer.value.verification_url,
          expiresInSec: answer.value.expires_in,
          intervalSec: answer.value.interval,
        },
      }
    },
    pollDevice: (client, deviceCode) =>
      tokens({
        client_id: client.clientId,
        client_secret: client.clientSecret,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    exchange: (client, code, redirectUri) =>
      tokens({
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    refresh: (client, refreshToken) =>
      tokens({
        client_id: client.clientId,
        client_secret: client.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    revoke: async (token) => {
      try {
        await fetch(endpoints.revoke, {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token }).toString(),
          readErrorBody: true,
          sameOriginRedirects: true,
        })
        return true
      } catch (error) {
        // A token Google no longer knows (400 `invalid_token`) is revoked already.
        return error instanceof HttpStatusError && error.status === 400
      }
    },
  }
}
