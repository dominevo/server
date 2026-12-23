/**
 * terminal-document — the one HTML page that runs xterm, handed to a WebView (phone) or a sandboxed
 * frame (web). The libraries are inlined (read at build time from the package, never fetched), so the
 * page needs no network and no CDN. It speaks `terminal-bridge` and holds no socket and no secret.
 */

/**
 * What one key event means to the page, as source: the page is a string, and the specs run this same text.
 * Ctrl+C is never a copy: it always reaches the shell, so it always interrupts. A copy is Ctrl+Shift+C on
 * Windows and Linux and Cmd+C on a Mac.
 */
export const TERMINAL_SHORTCUT_SOURCE = `function shortcutOf(e, mac) {
    if (e.type !== 'keydown' || e.altKey) return 'pass';
    var c = e.key === 'c' || e.key === 'C';
    if (!c) return 'pass';
    if (mac) return e.metaKey && !e.ctrlKey ? 'copy' : 'pass';
    return e.ctrlKey && e.shiftKey && !e.metaKey ? 'copy' : 'pass';
  }`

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
  ${TERMINAL_SHORTCUT_SOURCE}
  var mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
  // The frame may not own the clipboard API (a sandbox, an old WebView): the selection is then copied the old way.
  function copySelection() {
    if (term === null || typeof term.getSelection !== 'function') return false;
    var text = term.getSelection();
    if (!text) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () { document.execCommand('copy'); });
        return true;
      }
    } catch (e) {}
    try { return document.execCommand('copy'); } catch (e) { return false; }
  }
  var fontMin = 9;
  var fontMax = 20;
  function refit() { try { if (fit !== null) fit.fit(); } catch (e) {} }
  function setFont(size) {
    if (term === null || term.options.fontSize === size) return;
    term.options.fontSize = size;
    refit();
  }
  // Two fingers scale the text; the size is applied live and reported once the fingers lift.
  var pinch = null;
  function span(touches) {
    var dx = touches[0].clientX - touches[1].clientX;
    var dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function pinchStart(e) {
    if (term === null || e.touches.length !== 2) return;
    pinch = { span: span(e.touches), base: term.options.fontSize };
  }
  function pinchMove(e) {
    if (pinch === null || e.touches.length !== 2 || pinch.span === 0) return;
    var size = Math.round(pinch.base * span(e.touches) / pinch.span);
    setFont(Math.min(fontMax, Math.max(fontMin, size)));
  }
  function pinchEnd() {
    if (pinch === null) return;
    pinch = null;
    post({ t: 'font', size: term.options.fontSize });
  }
  function start(message) {
    if (term !== null) return;
    fontMin = message.fontMin;
    fontMax = message.fontMax;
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
    if (typeof term.attachCustomKeyEventHandler === 'function') {
      term.attachCustomKeyEventHandler(function (e) {
        if (shortcutOf(e, mac) !== 'copy') return true;
        // On a Mac the browser's own copy already carries the selection; elsewhere the page copies it.
        if (!mac) { copySelection(); e.preventDefault(); }
        return false;
      });
    }
    // A right click copies the selection on Windows and Linux, as their terminals do; with none it is the usual menu.
    document.addEventListener('contextmenu', function (e) {
      if (!mac && copySelection()) e.preventDefault();
    });
    term.onData(function (d) { post({ t: 'data', d: d }); });
    term.onResize(function (size) { post({ t: 'resize', cols: size.cols, rows: size.rows }); });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(refit).observe(document.body);
    window.addEventListener('resize', refit);
    document.addEventListener('touchstart', pinchStart);
    document.addEventListener('touchmove', pinchMove);
    document.addEventListener('touchend', pinchEnd);
    document.addEventListener('touchcancel', pinchEnd);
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
    else if (message.t === 'font') {
      if (typeof message.size !== 'number' || !isFinite(message.size)) return;
      setFont(Math.min(fontMax, Math.max(fontMin, Math.round(message.size))));
    }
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
