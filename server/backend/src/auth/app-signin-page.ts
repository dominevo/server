/**
 * The hub-served sign-in page of the app flow (D1114).
 *
 * A viewer on an origin that is NOT the hub's (the hosted PWA, a localhost dev
 * server) cannot run the WebAuthn ceremony for the hub's relying party and must
 * not see the hub's passwords, so it opens THIS page in a window on the hub's own
 * domain; the whole sign-in happens here (password and its second factors,
 * passkey-first, the operator's OIDC providers) and the window ends at the
 * viewer's allow-listed `/auth/callback` with a one-shot handoff code.
 *
 * Same discipline as the passkey page (`app-passkey-page.ts`): the shared shell,
 * no admin-ui bundle, one constant inline script pinned by SHA-256, same-origin
 * requests only, no framing. Nothing request specific lives in the script; the
 * words reach it as `data-s-*` attributes, the OIDC start paths as `data-start`.
 */
import {
  APP_CALLBACK_REGEX_SOURCE,
  appButton,
  appCancelLink,
  appErrorLine,
  appPageCsp,
  appParagraph,
  escapeHtml,
  renderAppPage,
} from './app-page-shell.js'
import { type AppPageLang, appStrings } from './app-page-strings.js'

/** One OIDC provider the hub offers an app flow for. */
export interface AppSignInSsoMethod {
  readonly id: string
  readonly label: string
  /** The hub-relative start route (`/addon/auth-oidc/<id>/start`). */
  readonly startPath: string
}

const PAGE_SCRIPT = `(function () {
  var q = new URLSearchParams(location.search);
  var mount = location.pathname.replace(/\\/auth\\/app\\/signin\\/?$/, '');
  var KEYS = ['code_challenge', 'code_challenge_method', 'state', 'purpose', 'redirect', 'lang'];
  var CALLBACK = /${APP_CALLBACK_REGEX_SOURCE}/;
  var $ = function (id) { return document.getElementById(id); };
  var S = function (k) { return document.body.getAttribute('data-s-' + k) || ''; };
  var msg = $('msg');
  var challenge = null;
  function fromB64u(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var b = atob(s), u = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u.buffer;
  }
  function toB64u(buf) {
    var u = new Uint8Array(buf), s = '';
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  }
  function flow() {
    var o = {};
    KEYS.forEach(function (k) { var v = q.get(k); if (v !== null) o[k] = v; });
    return o;
  }
  function withFlow(extra) {
    var o = flow();
    for (var k in extra) o[k] = extra[k];
    return o;
  }
  function post(path, body) {
    return fetch(mount + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store'
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, body: j }; });
    });
  }
  function fail(code) {
    msg.textContent = S(code) || S('failed');
    Array.prototype.forEach.call(document.querySelectorAll('button'), function (b) { b.disabled = false; });
  }
  function busy() {
    msg.textContent = '';
    Array.prototype.forEach.call(document.querySelectorAll('button'), function (b) { b.disabled = true; });
  }
  function arrive(done) {
    var body = done.body || {};
    if (typeof body.confirm === 'string' && /^confirm\\?confirm=[A-Za-z0-9_-]+$/.test(body.confirm)) {
      location.assign(mount + '/auth/app/' + body.confirm);
      return;
    }
    if (typeof body.location === 'string' && CALLBACK.test(body.location)) {
      location.assign(body.location);
      return;
    }
    fail(typeof body.error === 'string' ? body.error : 'failed');
  }
  function assertion(options) {
    var opts = options.optionsJSON;
    return navigator.credentials.get({
      publicKey: {
        challenge: fromB64u(opts.challenge),
        timeout: opts.timeout,
        rpId: opts.rpId,
        userVerification: opts.userVerification,
        allowCredentials: (opts.allowCredentials || []).map(function (c) {
          return { type: c.type, id: fromB64u(c.id), transports: c.transports };
        })
      }
    }).then(function (cred) {
      var r = cred.response;
      return {
        id: cred.id,
        rawId: toB64u(cred.rawId),
        type: cred.type,
        clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
        authenticatorAttachment: cred.authenticatorAttachment || undefined,
        response: {
          authenticatorData: toB64u(r.authenticatorData),
          clientDataJSON: toB64u(r.clientDataJSON),
          signature: toB64u(r.signature),
          userHandle: r.userHandle ? toB64u(r.userHandle) : undefined
        }
      };
    });
  }
  function ceremony(begin, finish) {
    if (!window.PublicKeyCredential || !navigator.credentials) return fail('passkey-unsupported');
    busy();
    post(begin.path, begin.body).then(function (b) {
      if (!b.ok) throw new Error('unavailable');
      return assertion(b.body);
    }).then(function (response) {
      return post(finish.path, finish.body(response));
    }).then(arrive).catch(function (e) {
      fail(e && e.name === 'NotAllowedError' ? 'passkey-cancelled'
        : e && e.message === 'unavailable' ? 'passkey-unavailable' : 'failed');
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-start]'), function (a) {
    var p = new URLSearchParams(flow());
    p.set('app', '1');
    a.setAttribute('href', mount + a.getAttribute('data-start') + '?' + p.toString());
  });
  $('creds').addEventListener('submit', function (e) {
    e.preventDefault();
    busy();
    post('/auth/app/signin/password', withFlow({
      username: $('username').value,
      password: $('password').value
    })).then(function (done) {
      var body = done.body || {};
      if (Array.isArray(body.factors) && typeof body.challenge === 'string') {
        challenge = body.challenge;
        $('creds-step').hidden = true;
        $('factor-step').hidden = false;
        $('factor-totp').hidden = body.factors.indexOf('totp') < 0;
        $('factor-passkey').hidden = body.factors.indexOf('passkey') < 0;
        msg.textContent = '';
        Array.prototype.forEach.call(document.querySelectorAll('button'), function (b) { b.disabled = false; });
        return;
      }
      arrive(done);
    }).catch(function () { fail('failed'); });
  });
  $('totp').addEventListener('submit', function (e) {
    e.preventDefault();
    busy();
    post('/auth/app/signin/totp', withFlow({ challenge: challenge, code: $('code').value }))
      .then(arrive).catch(function () { fail('failed'); });
  });
  $('factor-passkey-go').addEventListener('click', function () {
    ceremony(
      { path: '/auth/app/signin/passkey-begin', body: { challenge: challenge } },
      { path: '/auth/app/signin/passkey-verify', body: function (r) { return withFlow({ challenge: challenge, response: r }); } }
    );
  });
  $('passkey-first').addEventListener('click', function () {
    ceremony(
      { path: '/auth/app/passkey/begin', body: flow() },
      { path: '/auth/app/passkey/finish', body: function (r) { return withFlow({ response: r }); } }
    );
  });
})();`

/** The page's CSP: the shell's style and the one script by hash, same-origin requests only. */
export const APP_SIGNIN_CSP = appPageCsp({ script: PAGE_SCRIPT })

function field(id: string, label: string, attributes: string): string {
  return `<div class="field"><label for="${id}">${escapeHtml(label)}</label><input id="${id}" ${attributes} required></div>`
}

function submit(label: string): string {
  return `<button class="btn" type="submit">${escapeHtml(label)}</button>`
}

export interface AppSignInPageInput {
  readonly lang: AppPageLang
  /** The app callback carrying `error=cancelled`. */
  readonly cancelHref: string
  readonly sso: readonly AppSignInSsoMethod[]
  /** The validated return address: an http(s) one (a web viewer) gets no OIDC button yet. */
  readonly redirect: string
  /** Whether a passkey provider is up (the passkey-first button is hidden otherwise). */
  readonly passkeys: boolean
}

export function appSignInPage(input: AppSignInPageInput): string {
  const t = appStrings(input.lang)
  const s = t.script
  // The OIDC leg refuses a web redirect today (`bad-redirect`), so it is not offered there (D1114).
  const webRedirect = /^https?:\/\//i.test(input.redirect)
  const sso = (webRedirect ? [] : input.sso)
    .map(
      (m) =>
        `<a class="btn secondary" data-start="${escapeHtml(m.startPath)}" href="#">${escapeHtml(t.signin.ssoPrefix + m.label)}</a>`,
    )
    .join('')
  const credsStep =
    `<div id="creds-step" class="stack">` +
    appParagraph(t.signin.body) +
    `<form id="creds" autocomplete="on">` +
    field(
      'username',
      t.signin.usernameLabel,
      'type="text" autocomplete="username" autocapitalize="none" spellcheck="false"',
    ) +
    field('password', t.signin.passwordLabel, 'type="password" autocomplete="current-password"') +
    submit(t.signin.submit) +
    `</form>` +
    (input.passkeys
      ? `<button class="btn secondary" type="button" id="passkey-first">${escapeHtml(t.signin.passkeyButton)}</button>`
      : '') +
    sso +
    `</div>`
  const factorStep =
    `<div id="factor-step" class="stack" hidden>` +
    appParagraph(t.signin.factorHeading) +
    `<form id="totp"><div id="factor-totp" class="stack">` +
    field(
      'code',
      t.signin.codeLabel,
      'type="text" inputmode="numeric" autocomplete="one-time-code"',
    ) +
    submit(t.signin.codeSubmit) +
    `</div></form>` +
    `<div id="factor-passkey">${appButton(t.signin.factorPasskeyButton, 'id="factor-passkey-go"')}</div>` +
    `</div>`
  return renderAppPage({
    lang: input.lang,
    title: t.signin.title,
    heading: t.signin.heading,
    noReferrer: true,
    script: PAGE_SCRIPT,
    scriptStrings: {
      failed: s.signInFailed,
      'sign-in-failed': s.signInFailed,
      'invalid-credentials': s.invalidCredentials,
      'invalid-code': s.invalidCode,
      'too-many-attempts': s.tooManyAttempts,
      'passkey-failed': s.passkeyFailed,
      'passkey-unsupported': s.passkeyUnsupported,
      'passkey-unavailable': s.passkeyUnavailable,
      'passkey-cancelled': s.passkeyCancelled,
    },
    body:
      credsStep +
      factorStep +
      appErrorLine('msg') +
      appCancelLink(input.cancelHref, t.signin.cancel) +
      `<noscript><p class="error">${escapeHtml(t.signin.noscript)}</p></noscript>`,
  })
}
