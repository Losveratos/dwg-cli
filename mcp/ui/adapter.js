/* dwg mcp · Adapter für MockupKitchen im Chat (MCP Apps).
 *
 * Läuft vor den Kitchen-Skripten (bundle.mjs setzt ihn an den Anfang von <head>). Den Abgleich macht dwg-bridge.js aus
 * MockupKitchen, genau wie im Browser bei `dwg mockup open` (GET state, POST draft, POST return). Im Chat gibt es kein
 * HTTP: der Adapter gibt der Brücke eine Scheinadresse und leitet ihre Anfragen dorthin als Werkzeug kitchen_sync über
 * den Host (JSON-RPC 2.0 per postMessage). Dazu:
 *   - Speicher im Arbeitsspeicher statt localStorage/sessionStorage: die Sitzung bei dwg ist die Quelle
 *   - nach „Zurück an dwg“ eine Nachricht an den Agenten (ui/message)
 *   - Knopf „Vollbild“, wenn der Host ihn anbietet
 * In einem normalen Browser-Tab tut er nichts (dort spricht die Brücke direkt mit dwg).
 */
(function () {
  'use strict';
  if (!(window.parent && window.parent !== window)) return;
  var PROTOCOL = '2026-01-26';
  var BASE = 'http://127.0.0.1:9/__dwg/';   // Scheinadresse: wird nie angefragt, siehe fetch unten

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
  // Einstieg, Start-Assistent und Tour gelten als gesehen; die Verbindung der Brücke liegt schon im Tab-Speicher
  var token = ''; var abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (var i = 0; i < 32; i++) token += abc[Math.floor(Math.random() * abc.length)];
  var SEEN = { 'mockupkitchen.start.v1': 'off', 'mockupkitchen.wizard.v1': 'seen', 'mockupkitchen.tour.v1': 'later' };
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    var mem = memoryStorage();
    if (name === 'localStorage') Object.keys(SEEN).forEach(function (k) { mem.setItem(k, SEEN[k]); });
    else mem.setItem('mockupkitchen.dwg', JSON.stringify({ url: BASE, token: token, loaded: false, file: '' }));
    try { Object.defineProperty(window, name, { value: mem, configurable: true }); } catch (e) { /* bleibt, wie es ist */ }
  });

  var T = {
    de: { sent: 'Übergeben: {f} geschrieben. Der Agent übernimmt.', noMsg: 'Übergeben: {f} geschrieben. Sag dem Agenten im Chat Bescheid.',
      tipFull: 'Tipp: „Vollbild“ oben gibt MockupKitchen mehr Platz.', full: 'Vollbild', inline: 'Im Chat',
      msg: 'Ich habe die Skizze in MockupKitchen übergeben, dwg hat {f} geschrieben ({p} Seiten). Bitte mit kitchen_handover übernehmen.' },
    en: { sent: 'Handed over: wrote {f}. The agent takes it from here.', noMsg: 'Handed over: wrote {f}. Tell the agent in the chat.',
      tipFull: 'Tip: „Full screen“ at the top gives MockupKitchen more room.', full: 'Full screen', inline: 'In chat',
      msg: 'I handed the sketch over in MockupKitchen, dwg wrote {f} ({p} pages). Please take it with kitchen_handover.' },
  };
  function t(key, vars) {
    var lang = (window.MK && window.MK.lang === 'en') ? 'en' : 'de';
    return String(T[lang][key] || key).replace(/\{(\w+)\}/g, function (_, k) { return vars && vars[k] != null ? vars[k] : ''; });
  }
  function toast(msg) { try { window.MK.toast(msg); } catch (e) { /* ohne MK */ } }

  // ------------------------------------------------------------------ JSON-RPC mit dem Host (postMessage)
  var nextId = 1, waiting = new Map(), listeners = {}, stopped = false;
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
  function on(method, fn) { (listeners[method] = listeners[method] || []).push(fn); }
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

  // ------------------------------------------------------------------ Sitzung: aus dem Ergebnis von kitchen_open
  var session = null, gotSession;
  var sessionReady = new Promise(function (r) { gotSession = r; });
  function setSession(id) { if (!session && id) { session = id; gotSession(id); } }
  on('ui/notifications/tool-result', function (p) {
    var sc = p && (p.structuredContent || (p.result && p.result.structuredContent));
    if (sc && sc.session) setSession(sc.session);
  });

  // ------------------------------------------------------------------ fetch der Brücke → kitchen_sync
  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  function answer(status, body) {
    return new Response(status === 204 ? null : JSON.stringify(body || {}), { status: status, headers: { 'content-type': 'application/json' } });
  }
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf(BASE) !== 0) return realFetch ? realFetch(input, init) : Promise.reject(new TypeError('fetch'));
    if (stopped) return Promise.reject(new TypeError('dwg: Ansicht beendet'));
    var path = url.slice(BASE.length), method = (init && init.method) || 'GET', body;
    try { body = init && init.body ? JSON.parse(init.body) : undefined; } catch (e) { body = undefined; }
    return sessionReady.then(function (sid) {
      return request('tools/call', { name: 'kitchen_sync', arguments: { session: sid, path: path, method: method, body: body } });
    }).then(function (r) {
      var d = (r && (r.structuredContent || (r._meta && r._meta['dwg/data']))) || {};
      if (r && r.isError) return answer(500, { error: (r.content && r.content[0] && r.content[0].text) || 'Fehler' });
      if (/^return/.test(path) && d.status === 200) setTimeout(function () { handedOver(d.body || {}, !!d.waiting); }, 50);
      return answer(d.status || 500, d.body);
    }, function (e) { throw new TypeError('dwg: ' + e.message); });   // TypeError: die Brücke meldet „dwg läuft nicht mehr“
  };

  // nach „Zurück an dwg“: dwg hat geschrieben; der Agent erfährt es über eine Nachricht im Chat
  function handedOver(r, agentWaits) {
    var vars = { f: r.file || 'app-spec.json', p: r.pages || 0 };
    if (agentWaits) { toast(t('sent', vars)); return; }
    request('ui/message', { role: 'user', content: { type: 'text', text: t('msg', vars) } })
      .then(function () { toast(t('sent', vars)); }, function () { toast(t('noMsg', vars)); });
  }

  // ------------------------------------------------------------------ Knopf „Vollbild“ neben „Zurück an dwg“
  var fsBtn = null, mode = 'inline', host = {};
  function label() { if (fsBtn) fsBtn.textContent = mode === 'fullscreen' ? '⤡ ' + t('inline') : '⤢ ' + t('full'); }
  function mountFull() {
    var back = document.querySelector('#btnDwgBack');
    var modes = (host.hostContext && host.hostContext.availableDisplayModes) || [];
    if (!back || fsBtn || modes.indexOf('fullscreen') < 0) return !!back;
    fsBtn = document.createElement('button');
    fsBtn.type = 'button'; fsBtn.id = 'btnDwgFull'; fsBtn.className = 'btn hide-present';
    back.parentNode.insertBefore(fsBtn, back);
    fsBtn.addEventListener('click', function () {
      request('ui/request-display-mode', { mode: mode === 'fullscreen' ? 'inline' : 'fullscreen' })
        .then(function (r) { mode = (r && r.mode) || mode; label(); }, function () { /* Host lehnt ab */ });
    });
    label();
    if (mode !== 'fullscreen' && window.innerWidth < 1100) setTimeout(function () { toast(t('tipFull')); }, 2500);
    return true;
  }
  on('ui/notifications/host-context-changed', function (p) { if (p && p.displayMode) { mode = p.displayMode; label(); } });

  // ------------------------------------------------------------------ Start
  document.addEventListener('DOMContentLoaded', function () {
    request('ui/initialize', { protocolVersion: PROTOCOL, appInfo: { name: 'dwg-mockupkitchen', version: '2' }, appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] } })
      .then(function (r) {
        host = r || {};
        if (host.hostContext && host.hostContext.displayMode) mode = host.hostContext.displayMode;
        notify('ui/notifications/initialized', {});
        var dim = (host.hostContext && host.hostContext.containerDimensions) || {};
        notify('ui/notifications/size-changed', { height: Math.min(780, dim.maxHeight || 780) });
        // Ohne Ergebnis des Werkzeugs (manche Hosts schicken es nicht): die laufende Sitzung des Servers
        setTimeout(function () { setSession('current'); }, 6000);
        var n = 0, iv = setInterval(function () { if (mountFull() || ++n > 600) clearInterval(iv); }, 100);
      }, function (e) { console.warn('dwg mcp: host', e); });
  });
})();
