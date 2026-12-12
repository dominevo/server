/**
 * terminal-document — the one HTML page that runs xterm, handed to a WebView (phone) or a sandboxed
 * frame (web). The libraries are inlined (read at build time from the package, never fetched), so the
 * page needs no network and no CDN. It speaks `terminal-bridge` and holds no socket and no secret.
 */

/** The script of the page. Plain ES5: it runs in whatever WebView the phone has. */
export const TERMINAL_DOC_SCRIPT = `
(function () {
  var term = null;
  var fit = null;
  var native = typeof window.ReactNativeWebView !== 'undefined';
  function post(message) {
    var text = JSON.stringify(message);
    if (native) window.ReactNativeWebView.postMessage(text);
    else window.parent.postMessage(text, '*');
  }
  function bytesOf(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function start(message) {
    if (term !== null) return;
    term = new Terminal({
      cursorBlink: true,
      fontSize: message.fontSize,
      fontFamily: 'Menlo, Consolas, monospace',
      scrollback: 5000,
      theme: {
        background: message.theme.background,
        foreground: message.theme.foreground,
        cursor: message.theme.cursor,
        selectionBackground: message.theme.selection
      }
    });
    fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    document.body.style.background = message.theme.background;
    term.open(document.getElementById('term'));
    term.onData(function (d) { post({ t: 'data', d: d }); });
    term.onResize(function (size) { post({ t: 'resize', cols: size.cols, rows: size.rows }); });
    var refit = function () { try { fit.fit(); } catch (e) {} };
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(refit).observe(document.body);
    window.addEventListener('resize', refit);
    refit();
    post({ t: 'ready', cols: term.cols, rows: term.rows });
  }
  function onHost(raw) {
    var message;
    try { message = JSON.parse(raw); } catch (e) { return; }
    if (message.t === 'init') start(message);
    else if (term === null) return;
    else if (message.t === 'out') term.write(bytesOf(message.b64));
    else if (message.t === 'clear') term.reset();
    else if (message.t === 'focus') term.focus();
  }
  // A frame answers its parent only; a WebView gets the message on window (iOS) or document (Android).
  window.addEventListener('message', function (e) {
    if (native || e.source === window.parent) onHost(e.data);
  });
  document.addEventListener('message', function (e) { onHost(e.data); });
  post({ t: 'hello' });
})();
`

export interface TerminalAssets {
  readonly xtermJs: string
  readonly xtermCss: string
  readonly fitJs: string
}

/** `</script` inside an inlined library would end its tag early. */
function inertScript(source: string): string {
  return source.replace(/<\/(script)/gi, '<\\/$1')
}

export function buildTerminalDocument(assets: TerminalAssets): string {
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">',
    `<style>${assets.xtermCss}\nhtml,body,#term{margin:0;padding:0;height:100%;width:100%;overflow:hidden}</style>`,
    '</head><body><div id="term"></div>',
    `<script>${inertScript(assets.xtermJs)}</script>`,
    `<script>${inertScript(assets.fitJs)}</script>`,
    `<script>${TERMINAL_DOC_SCRIPT}</script>`,
    '</body></html>',
  ].join('')
}
