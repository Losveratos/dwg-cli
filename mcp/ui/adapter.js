/* dwg mcp · Adapter für MockupKitchen im Chat (MCP Apps) und im Browser (127.0.0.1).
 *
 * Läuft vor den Kitchen-Skripten (bundle.mjs setzt ihn an den Anfang von <head>):
 *   - Speicher im Arbeitsspeicher statt localStorage/sessionStorage: die Sitzung bei dwg ist die Quelle, im Browser bleibt nichts
 *   - window.MK_DWG.active = true: kein Einstieg, keine Tour (wie dwg-bridge.js beim Rundlauf)
 * Danach gleicht er den Stand ab, über einen von zwei Wegen:
 *   - Chat (MCP Apps): JSON-RPC 2.0 per postMessage mit dem Host, Werkzeug kitchen_sync (nur für die App sichtbar)
 *   - Browser: POST /__dwg/sync auf derselben Herkunft, Token aus #token=… als Kopfzeile X-DWG-Token
 * Abgleich: alle 1,5 s und kurz nach jeder Änderung (mk:changed). Der Entwurf (MK_EXPORT.buildSpec() und MK.state) geht
 * nur mit, wenn er sich geändert hat. Ein neuer Stand des Agenten (rev) wird mit MK.state übernommen, Strg+Z holt den alten.
 * Knopf „An den Agenten übergeben“: schickt den Stand als Übergabe; im Chat schreibt er dazu eine Nachricht an den Agenten.
 */
(function () {
  'use strict';
  var PROTOCOL = '2026-01-26';
  var realSS = null;
  try { realSS = window.sessionStorage; } catch (e) { realSS = null; }

  // ------------------------------------------------------------------ Speicher im Arbeitsspeicher
  function memoryStorage() {
    var m = new Map();
    return {
      getItem: function (k) { k = String(k); return m.has(k) ? m.get(k) : null; },
      setItem: function (k, v) { m.set(String(k), String(v)); },
      removeItem: function (k) { m.delete(String(k)); },
      clear: function () { m.clear(); },
      key: function (i) { return Array.from(m.keys())[i] || null; },
      get length() { return m.size; },
    };
  }
  // Einstieg, Start-Assistent und Tour gelten als gesehen: auch ältere MockupKitchen (vor 0.15.1, ohne MK_DWG-Prüfung) öffnen
  // dann keinen Dialog über der Skizze
  var SEEN = { 'mockupkitchen.start.v1': 'off', 'mockupkitchen.wizard.v1': 'seen', 'mockupkitchen.tour.v1': 'later' };
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    var mem = memoryStorage();
    if (name === 'localStorage') Object.keys(SEEN).forEach(function (k) { mem.setItem(k, SEEN[k]); });
    try { Object.defineProperty(window, name, { value: mem, configurable: true }); } catch (e) { /* bleibt, wie es ist */ }
  });

  var T = {
    de: { back: 'An den Agenten übergeben', backTip: 'Stand an den Agenten übergeben (dwg schreibt {f})', sent: 'Übergeben: {p} Seiten. Der Agent übernimmt.',
      sentUrl: 'Übergeben: {p} Seiten. Sag dem Agenten im Chat Bescheid.', agent: 'Der Agent hat die Skizze geändert (Strg+Z macht es rückgängig).',
      loaded: '{f}: {p} Seiten geladen', stale: 'Diese Ansicht gehört zu einer älteren Sitzung. Bitte den Agenten, die Skizze neu zu öffnen.', gone: 'dwg ist nicht erreichbar.',
      clash: 'Übergabe nicht angekommen: der Agent hat gerade geändert. Bitte prüfen und erneut übergeben.', noMsg: 'Übergeben. Sag dem Agenten im Chat Bescheid.',
      tipFull: 'Tipp: „Vollbild“ oben gibt MockupKitchen mehr Platz.',
      full: 'Vollbild', inline: 'Im Chat', msg: 'Ich habe die Skizze in MockupKitchen übergeben ({p} Seiten). Bitte mit kitchen_handover übernehmen.' },
    en: { back: 'Hand over to agent', backTip: 'Hand the sketch over to the agent (dwg writes {f})', sent: 'Handed over: {p} pages. The agent takes it from here.',
      sentUrl: 'Handed over: {p} pages. Tell the agent in the chat.', agent: 'The agent changed the sketch (Ctrl+Z undoes it).',
      loaded: '{f}: {p} pages loaded', stale: 'This view belongs to an older session. Ask the agent to open the sketch again.', gone: 'dwg is not reachable.',
      clash: 'Hand over did not arrive: the agent just changed the sketch. Please check and hand over again.', noMsg: 'Handed over. Tell the agent in the chat.',
      tipFull: 'Tip: „Full screen“ at the top gives MockupKitchen more room.',
      full: 'Full screen', inline: 'In chat', msg: 'I handed the sketch over in MockupKitchen ({p} pages). Please take it with kitchen_handover.' },
  };
  function t(key, vars) {
    var lang = (window.MK && window.MK.lang === 'en') ? 'en' : 'de';
    return String(T[lang][key] || key).replace(/\{(\w+)\}/g, function (_, k) { return vars && vars[k] != null ? vars[k] : ''; });
  }
  function toast(msg) { try { window.MK.toast(msg); } catch (e) { /* ohne MK */ } }

  // ------------------------------------------------------------------ Weg: Browser (Fragment mit Token) oder Chat (Host)
  var link = null;
  (function detect() {
    var h = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
    if (h.get('token')) {
      link = { kind: 'http', token: h.get('token'), session: h.get('session') || 'current' };
      try { realSS && realSS.setItem('dwg.mcp', JSON.stringify(link)); } catch (e) { /* privater Modus */ }
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* egal */ }
      return;
    }
    try { var kept = realSS && JSON.parse(realSS.getItem('dwg.mcp') || 'null'); if (kept && kept.token) { link = kept; return; } } catch (e) { /* nichts */ }
    if (window.parent && window.parent !== window) link = { kind: 'host', session: null };
  })();

  var API = { active: !!link, kind: link && link.kind, rev: -1, file: '', sent: 0, error: null, host: null };
  window.MK_DWG = API;
  window.DWG_MCP = API;
  if (!link) return;

  // ------------------------------------------------------------------ JSON-RPC mit dem Host (postMessage)
  var nextId = 1, waiting = new Map(), listeners = {};
  function post(msg) { window.parent.postMessage(msg, '*'); }
  function request(method, params) {
    var id = nextId++;
    return new Promise(function (resolve, reject) {
      waiting.set(id, { resolve: resolve, reject: reject });
      post({ jsonrpc: '2.0', id: id, method: method, params: params || {} });
      setTimeout(function () { if (waiting.has(id)) { waiting.delete(id); reject(new Error('timeout ' + method)); } }, 30000);
    });
  }
  function notify(method, params) { post({ jsonrpc: '2.0', method: method, params: params || {} }); }
  if (link.kind === 'host') {
    window.addEventListener('message', function (ev) {
      if (ev.source !== window.parent) return;
      var m = ev.data;
      if (!m || m.jsonrpc !== '2.0') return;
      if (m.id != null && !m.method) {
        var w = waiting.get(m.id); if (!w) return; waiting.delete(m.id);
        if (m.error) w.reject(new Error(m.error.message || 'Fehler')); else w.resolve(m.result);
        return;
      }
      if (m.method === 'ui/resource-teardown') { stopped = true; if (m.id != null) post({ jsonrpc: '2.0', id: m.id, result: {} }); return; }
      if (m.method === 'ping' && m.id != null) { post({ jsonrpc: '2.0', id: m.id, result: {} }); return; }
      (listeners[m.method] || []).forEach(function (fn) { try { fn(m.params || {}); } catch (e) { console.warn('dwg mcp', e); } });
      if (m.id != null && m.method) post({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unbekannt: ' + m.method } });
    });
  }
  function on(method, fn) { (listeners[method] = listeners[method] || []).push(fn); }

  // ------------------------------------------------------------------ Abgleich
  function call(body) {
    if (link.kind === 'http') {
      return fetch('/__dwg/sync', { method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json', 'X-DWG-Token': link.token }, body: JSON.stringify(body) })
        .then(function (res) { return res.json().catch(function () { return {}; }).then(function (b) { if (!res.ok) { var e = new Error(b.error || ('HTTP ' + res.status)); e.status = res.status; throw e; } return b; }); });
    }
    return request('tools/call', { name: 'kitchen_sync', arguments: body }).then(function (r) {
      if (r && r.isError) { var txt = (r.content && r.content[0] && r.content[0].text) || 'Fehler'; var e = new Error(txt); e.status = /Sitzung/.test(txt) ? 410 : 500; throw e; }
      return (r && r.structuredContent) || {};
    });
  }

  var busy = false, dirty = false, stopped = false, applying = false, sentPrint = null, timer = null, started = false;
  function printOf(spec) { var s = JSON.stringify(spec); var h = 0; for (var i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; } return s.length + ':' + h; }

  function tick(handover) {
    if (stopped || !link.session) return Promise.resolve(null);
    if (busy) { if (handover) return new Promise(function (r) { setTimeout(function () { r(tick(true)); }, 200); }); return Promise.resolve(null); }
    var MK = window.MK, EX = window.MK_EXPORT;
    if (!MK || !EX) return Promise.resolve(null);
    busy = true;
    var draft = null, print = null;
    try {
      if (API.rev >= 0 && (dirty || handover)) {
        var spec = EX.buildSpec(); print = printOf(spec);
        if (print !== sentPrint || handover) draft = { spec: spec, state: MK.state };
      }
    } catch (e) { console.warn('dwg mcp: Entwurf', e); }
    var wasDirty = dirty; dirty = false;
    return call({ session: link.session, rev: API.rev, draft: draft || undefined, handover: !!handover })
      .then(function (r) {
        API.error = null;
        if (draft && r.accepted) { sentPrint = print; API.sent++; }
        else if (draft) dirty = true;   // nicht angenommen (Agent war schneller): nach dem Übernehmen nicht erneut senden
        if (r.state && r.rev !== API.rev) {
          var first = API.rev < 0;
          applying = true;
          try { MK.state = r.state; if (MK.markClean) MK.markClean(); } finally { applying = false; }
          API.rev = r.rev; API.file = r.file || API.file; dirty = false;
          try { sentPrint = printOf(EX.buildSpec()); } catch (e) { sentPrint = null; }
          toast(first ? t('loaded', { f: API.file, p: (r.state.pages || []).length }) : t('agent'));
          if (first && link.kind === 'host' && mode !== 'fullscreen' && window.innerWidth < 1100) setTimeout(function () { toast(t('tipFull')); }, 2500);
          mountButtons(); label();
        }
        return r;
      }, function (e) {
        dirty = dirty || wasDirty;
        API.error = e.message;
        if (e.status === 410) { stopped = true; toast(t('stale')); }
        else if (e instanceof TypeError) toast(t('gone'));
        throw e;
      })
      .finally(function () { busy = false; });
  }
  function soon(ms) { clearTimeout(timer); timer = setTimeout(loop, ms); }
  function loop() {
    if (stopped) return;
    tick(false).catch(function () { /* Toast zeigt es */ }).then(function () { soon(document.visibilityState === 'hidden' ? 5000 : 1500); });
  }
  window.addEventListener('mk:changed', function () { if (!applying && API.rev >= 0) { dirty = true; soon(700); } });

  // ------------------------------------------------------------------ Knöpfe in der Kopfleiste
  var btn = null, fsBtn = null, mode = 'inline';
  function label() {
    if (btn) { btn.textContent = '⇠ ' + t('back'); btn.title = t('backTip', { f: API.file || 'app-spec.json' }); }
    if (fsBtn) fsBtn.textContent = mode === 'fullscreen' ? '⤡ ' + t('inline') : '⤢ ' + t('full');
  }
  function mountButtons() {
    var exp = document.querySelector('#btnExport');
    if (!exp) return;
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button'; btn.id = 'btnDwgBack'; btn.className = 'btn accent hide-present';
      exp.parentNode.insertBefore(btn, exp);
      exp.classList.remove('accent');
      btn.addEventListener('click', handover);
    }
    var modes = (API.host && API.host.hostContext && API.host.hostContext.availableDisplayModes) || [];
    if (!fsBtn && link.kind === 'host' && modes.indexOf('fullscreen') >= 0) {
      fsBtn = document.createElement('button');
      fsBtn.type = 'button'; fsBtn.id = 'btnDwgFull'; fsBtn.className = 'btn hide-present';
      exp.parentNode.insertBefore(fsBtn, btn);
      fsBtn.addEventListener('click', function () {
        request('ui/request-display-mode', { mode: mode === 'fullscreen' ? 'inline' : 'fullscreen' })
          .then(function (r) { mode = (r && r.mode) || mode; label(); }, function () { /* Host lehnt ab */ });
      });
    }
    label();
  }
  function handover() {
    if (btn) btn.disabled = true;
    return tick(true).then(function (r) {
      if (!r) return r;
      // Agent war schneller: dessen Stand ist jetzt in der Seite, die Übergabe ging nicht durch
      if (!r.handed) { setTimeout(function () { toast(t('clash')); }, 1200); return r; }
      var p = (window.MK.state.pages || []).length;
      if (link.kind === 'host') {
        request('ui/message', { role: 'user', content: { type: 'text', text: t('msg', { p: p }) } })
          .then(function () { toast(t('sent', { p: p })); }, function () { toast(t('noMsg')); });
      } else toast(t(r.waiting ? 'sent' : 'sentUrl', { p: p }));
      return r;
    }, function () { return null; }).finally(function () { if (btn) btn.disabled = false; });
  }
  API.send = handover;
  API.ready = new Promise(function (resolve) { API._ready = resolve; });
  API.info = function () { return { active: API.active, kind: API.kind, rev: API.rev, file: API.file, sent: API.sent, error: API.error, session: link.session }; };

  // ------------------------------------------------------------------ Start
  function start() {
    if (started) return; started = true;
    tick(false).then(function (r) { API._ready(!!r); }, function () { API._ready(false); }).then(function () { soon(1500); });
  }
  function whenKitchen(fn) {
    if (window.MK && window.MK_EXPORT) { fn(); return; }
    var n = 0, iv = setInterval(function () { if ((window.MK && window.MK_EXPORT) || ++n > 200) { clearInterval(iv); fn(); } }, 50);
  }
  if (link.kind === 'http') {
    document.addEventListener('DOMContentLoaded', function () { whenKitchen(start); });
  } else {
    on('ui/notifications/tool-result', function (p) {
      var sc = p && (p.structuredContent || (p.result && p.result.structuredContent));
      if (sc && sc.session && !link.session) { link.session = sc.session; whenKitchen(start); }
    });
    on('ui/notifications/host-context-changed', function (p) { if (p && p.displayMode) { mode = p.displayMode; label(); } });
    document.addEventListener('DOMContentLoaded', function () {
      request('ui/initialize', { protocolVersion: PROTOCOL, appInfo: { name: 'dwg-mockupkitchen', version: '1' }, appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] } })
        .then(function (r) {
          API.host = r || {};
          if (r && r.hostContext && r.hostContext.displayMode) mode = r.hostContext.displayMode;
          notify('ui/notifications/initialized', {});
          var dim = (r && r.hostContext && r.hostContext.containerDimensions) || {};
          notify('ui/notifications/size-changed', { height: Math.min(780, dim.maxHeight || 780) });
          // Ohne Ergebnis des Werkzeugs (manche Hosts schicken es nicht): die laufende Sitzung des Servers
          setTimeout(function () { if (!link.session) { link.session = 'current'; whenKitchen(start); } }, 6000);
        }, function (e) { API.error = 'host: ' + e.message; });
    });
  }
})();
