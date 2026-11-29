/**
 * The VIEWER product's setup window: one field, the hub's address.
 *
 * There is no role picker, because there is no role to pick — this build ships
 * without the `@dominevo/server` closure and can only ever watch a hub
 * (ADR-0402). Anything else on this page would be a choice the product cannot
 * honour.
 *
 * Two omissions are deliberate and asserted in the spec:
 *
 *   - it names no agent credential: the viewer holds no credentials at all (it
 *     signs in through the hub's own login page, in the window);
 *   - it never says "auto discovery". The agent's UDP option is Moleculer's
 *     transporter discovery of a NODE, a different thing. What this page does
 *     is SEARCH the network for hubs (mDNS, `_dominevo._tcp`) and SUGGEST what
 *     it finds: a click fills the address field and submits the same form a
 *     typed address does, so the certificate trust page still decides.
 */
import { escapeHtml } from './escape-html'
import { setupDocument } from './setup-document'

export function renderViewerSetup(hubUrl: string): string {
  return setupDocument({
    submitLabel: 'Save and connect',
    body: `<h1>Connect to your Dominevo hub</h1>
<p class="sub">This app watches a hub you already run. Tell it where that hub is.</p>

<label class="field" for="viewerHub">Hub address</label>
<input id="viewerHub" type="text" placeholder="https://192.168.10.9:4443" value="${escapeHtml(hubUrl)}" />
<div class="mode-info" style="margin-top:8px">
  The full address of the hub, including the port when it is not the default —
  for example <code>https://192.168.10.9:4443</code>, or
  <code>https://dominevo.example.com</code> when the hub is reachable through a
  tunnel. Not on this network? Type the address the hub's admin UI shows.
</div>

<label class="field" style="margin-top:18px">Hubs found on this network</label>
<div id="hubSuggestions" aria-live="polite"></div>
<button type="button" id="searchAgain">Search again</button>`,
    script: `  const viewerHubInput = document.getElementById('viewerHub');
  viewerHubInput.focus();

  const suggestionsEl = document.getElementById('hubSuggestions');
  const searchAgainBtn = document.getElementById('searchAgain');

  function showMessage(text) {
    suggestionsEl.replaceChildren();
    const p = document.createElement('div');
    p.className = 'mode-info';
    p.textContent = text;
    suggestionsEl.appendChild(p);
  }

  function showHubs(hubs) {
    suggestionsEl.replaceChildren();
    for (const hub of hubs) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'hub-suggestion';
      const detail = hub.version ? hub.url + ' - v' + hub.version : hub.url;
      row.textContent = hub.label + '  ' + detail;
      // The click fills the field and submits the SAME form a typed address
      // does: the trust page still decides about the certificate.
      row.addEventListener('click', () => {
        viewerHubInput.value = hub.url;
        form.requestSubmit();
      });
      suggestionsEl.appendChild(row);
    }
  }

  async function searchHubs() {
    searchAgainBtn.disabled = true;
    showMessage('Searching this network for hubs...');
    try {
      const result = await window.dominevoSetup.browseHubs();
      if (result.status === 'found') showHubs(result.hubs);
      else if (result.status === 'none') showMessage('No hub found on this network');
      else showMessage('The network search failed: ' + result.message);
    } catch (err) {
      showMessage('The network search failed: ' + (err && err.message ? err.message : String(err)));
    } finally {
      searchAgainBtn.disabled = false;
    }
  }

  searchAgainBtn.addEventListener('click', searchHubs);
  searchHubs();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.textContent = '';
    const viewerHubUrl = viewerHubInput.value.trim();
    if (!viewerHubUrl) {
      errEl.textContent = "Enter the hub's address, e.g. https://192.168.10.9:4443";
      viewerHubInput.focus();

  const suggestionsEl = document.getElementById('hubSuggestions');
  const searchAgainBtn = document.getElementById('searchAgain');

  function showMessage(text) {
    suggestionsEl.replaceChildren();
    const p = document.createElement('div');
    p.className = 'mode-info';
    p.textContent = text;
    suggestionsEl.appendChild(p);
  }

  function showHubs(hubs) {
    suggestionsEl.replaceChildren();
    for (const hub of hubs) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'hub-suggestion';
      const detail = hub.version ? hub.url + ' - v' + hub.version : hub.url;
      row.textContent = hub.label + '  ' + detail;
      // The click fills the field and submits the SAME form a typed address
      // does: the trust page still decides about the certificate.
      row.addEventListener('click', () => {
        viewerHubInput.value = hub.url;
        form.requestSubmit();
      });
      suggestionsEl.appendChild(row);
    }
  }

  async function searchHubs() {
    searchAgainBtn.disabled = true;
    showMessage('Searching this network for hubs...');
    try {
      const result = await window.dominevoSetup.browseHubs();
      if (result.status === 'found') showHubs(result.hubs);
      else if (result.status === 'none') showMessage('No hub found on this network');
      else showMessage('The network search failed: ' + result.message);
    } catch (err) {
      showMessage('The network search failed: ' + (err && err.message ? err.message : String(err)));
    } finally {
      searchAgainBtn.disabled = false;
    }
  }

  searchAgainBtn.addEventListener('click', searchHubs);
  searchHubs();
      return;
    }
    try {
      await window.dominevoSetup.save({ role: 'viewer', viewerHubUrl });
    } catch (err) {
      errEl.textContent = err && err.message ? err.message : String(err);
    }
  });`,
  })
}
