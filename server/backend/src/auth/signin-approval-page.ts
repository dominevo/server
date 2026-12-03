/**
 * The hub-rendered page that approves a sign-in started on another screen
 * (planning#895): "Approve this sign-in?" with the account, the address and
 * device that asked, and the match code the other screen shows.
 *
 * Same discipline as `app-passkey-page.ts` / `app-confirm-page.ts`: plain HTML
 * on the shared shell, one inline script pinned by SHA-256 in the CSP,
 * same-origin requests only, no framing, no third-party asset. The page runs on
 * the PUBLIC origin - the one the passkey is registered for - so the WebAuthn
 * ceremony works where the LAN address could not run it. The one-shot token
 * rides in a `data-` attribute, never in the script (its hash is a constant).
 * Approve runs the ceremony; Deny is a button; neither navigates anywhere.
 */
import {
  appButton,
  appErrorLine,
  appHint,
  appPageCsp,
  appParagraph,
  escapeHtml,
  renderAppPage,
} from './app-page-shell.js'
import { type AppPageLang, appStrings } from './app-page-strings.js'
import type { SignInApprovalView } from './signin-approvals.js'

const PAGE_SCRIPT = `(function () {
  var btn = document.getElementById('go');
  var deny = document.getElementById('deny');
  var msg = document.getElementById('msg');
  var ok = document.getElementById('ok');
  var codeInput = document.getElementById('code');
  var token = btn.getAttribute('data-approve');
  var base = location.pathname.replace(/\\/+$/, '');
  var S = function (k) { return document.body.getAttribute('data-s-' + k) || ''; };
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
  function post(path, body) {
    return fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store'
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; }); });
  }
  function settle(text) {
    msg.textContent = '';
    ok.textContent = text;
    btn.hidden = true;
    deny.hidden = true;
  }
  function fail(text) { msg.textContent = text; btn.disabled = false; deny.disabled = false; }
  function approve() {
    btn.disabled = true;
    deny.disabled = true;
    msg.textContent = '';
    if (!window.PublicKeyCredential || !navigator.credentials) {
      return fail(S('passkey-unsupported'));
    }
    var code = (codeInput.value || '').trim();
    if (!code) { return fail(S('approve-wrong-code')); }
    post('/begin', { approve: token, code: code }).then(function (begin) {
      if (begin.status === 403) { settle(S('approve-wrong-code')); throw new Error('settled'); }
      if (!begin.ok) throw new Error(begin.status === 400 ? 'gone' : 'unavailable');
      var opts = begin.body.optionsJSON;
      var pk = {
        challenge: fromB64u(opts.challenge),
        timeout: opts.timeout,
        rpId: opts.rpId,
        userVerification: opts.userVerification,
        allowCredentials: (opts.allowCredentials || []).map(function (c) {
          return { type: c.type, id: fromB64u(c.id), transports: c.transports };
        })
      };
      return navigator.credentials.get({ publicKey: pk });
    }).then(function (cred) {
      var r = cred.response;
      return post('/finish', {
        approve: token,
        code: code,
        response: {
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
        }
      });
    }).then(function (done) {
      if (done.ok) return settle(S('approve-done'));
      if (done.status === 403) {
        settle(done.body && done.body.error === 'wrong-code' ? S('approve-wrong-code') : S('approve-wrong-user'));
        return;
      }
      throw new Error(done.status === 400 ? 'gone' : 'failed');
    }).catch(function (e) {
      if (e && e.message === 'settled') return;
      fail(
        e && e.name === 'NotAllowedError' ? S('passkey-cancelled')
          : e && e.message === 'gone' ? S('confirm-expired')
          : e && e.message === 'unavailable' ? S('passkey-unavailable')
          : S('sign-in-failed')
      );
    });
  }
  function refuse() {
    btn.disabled = true;
    deny.disabled = true;
    post('/deny', { approve: token }).then(function (done) {
      if (done.ok) return settle(S('approve-denied'));
      throw new Error('gone');
    }).catch(function () { fail(S('confirm-expired')); });
  }
  btn.addEventListener('click', approve);
  deny.addEventListener('click', refuse);
})();`

/** The page's CSP: the shell's style and the one script by hash, same-origin requests only. */
export const SIGNIN_APPROVAL_CSP = appPageCsp({ script: PAGE_SCRIPT })

/** CSP of the "request is gone" page: the shell's style only, nothing runs. */
export const SIGNIN_APPROVAL_GONE_CSP = appPageCsp()

const detail = (label: string, value: string): string =>
  `<p><strong>${escapeHtml(label)}</strong> ${escapeHtml(value)}</p>`

/** The approval page for an open request; every value of the request is escaped. */
export function signInApprovalPage(input: {
  readonly lang: AppPageLang
  readonly token: string
  readonly request: SignInApprovalView
}): string {
  const t = appStrings(input.lang)
  const unknown = t.approve.unknownValue
  return renderAppPage({
    lang: input.lang,
    title: t.approve.title,
    heading: t.approve.heading,
    noReferrer: true,
    script: PAGE_SCRIPT,
    scriptStrings: {
      'passkey-unsupported': t.script.passkeyUnsupported,
      'passkey-unavailable': t.script.passkeyUnavailable,
      'passkey-cancelled': t.script.passkeyCancelled,
      'sign-in-failed': t.script.signInFailed,
      'confirm-expired': t.script.confirmExpired,
      'approve-done': t.script.approveDone,
      'approve-denied': t.script.approveDenied,
      'approve-wrong-user': t.script.approveWrongUser,
      'approve-wrong-code': t.script.approveWrongCode,
    },
    body: [
      detail(t.approve.accountLabel, input.request.username),
      detail(t.approve.addressLabel, input.request.clientIp ?? unknown),
      detail(t.approve.deviceLabel, input.request.userAgent ?? unknown),
      appHint(t.approve.hint),
      `<div class="field"><label for="code">${escapeHtml(t.approve.codeLabel)}</label><input id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="16" required></div>`,
      appButton(t.approve.button, `id="go" data-approve="${escapeHtml(input.token)}"`),
      appButton(t.approve.deny, 'id="deny"'),
      appErrorLine('msg'),
      '<p class="hint" id="ok" role="status"></p>',
      `<noscript><p class="error">${escapeHtml(t.approve.noscript)}</p></noscript>`,
    ].join(''),
  })
}

/** A request that is gone (expired, answered, never existed): a sentence, nothing runs. */
export function signInApprovalGonePage(lang: AppPageLang): string {
  const t = appStrings(lang).approveGone
  return renderAppPage({
    lang,
    title: t.title,
    heading: t.title,
    body: appParagraph(t.body) + appHint(t.hint),
  })
}
