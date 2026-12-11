/* Cuenta global · service worker.
   Guarda la libreta cifrada en chrome.storage.local y la llave solo en chrome.storage.session (memoria,
   se borra al cerrar el navegador; los content scripts no tienen acceso). Nunca recibe contraseñas. */
importScripts("lib/vault.js");

var DOC_KEY = "cg_boveda";

async function getDoc() { return (await chrome.storage.local.get(DOC_KEY))[DOC_KEY] || null; }
/* La llave vive en la memoria de la sesión. Con "No bloquear al cerrar Chrome" queda también en este equipo (cg_llave_fija),
   y al abrir Chrome se copia de vuelta a la sesión. */
async function getRaw() {
  var r = (await chrome.storage.session.get("cg_llave")).cg_llave;
  if (!r) {
    r = (await chrome.storage.local.get("cg_llave_fija")).cg_llave_fija;
    if (r) await chrome.storage.session.set({ cg_llave: r });
  }
  return r ? CG.unb64(r) : null;
}
async function setRaw(raw) {
  var b = CG.b64(raw); await chrome.storage.session.set({ cg_llave: b });
  if ((await chrome.storage.local.get("cg_pref_fija")).cg_pref_fija) await chrome.storage.local.set({ cg_llave_fija: b });
  else await chrome.storage.local.remove("cg_llave_fija");
}
async function getPending() { return (await chrome.storage.session.get("cg_pendientes")).cg_pendientes || []; }

/* Serializa las escrituras para no perder cambios entre pestañas. */
var chain = Promise.resolve();
function serial(fn) { var p = chain.then(fn, fn); chain = p.catch(function () {}); return p; }

async function load() {
  var raw = await getRaw(), doc = await getDoc();
  if (!raw || !doc) return null;
  var key = await CG.keyFromRaw(raw);
  return { key: key, salt: CG.unb64(doc.salt), state: CG.cleanState(await CG.unseal(key, doc)) };
}
async function save(v, quiet) {
  var obj = {}; obj[DOC_KEY] = await CG.seal(v.key, v.salt, v.state);
  await chrome.storage.local.set(obj);
  if (!quiet) soon();
}
async function badge() {
  var raw = await getRaw(), n = (await getPending()).length;
  await chrome.action.setBadgeBackgroundColor({ color: raw ? "#2f6f4e" : "#a15c00" });
  await chrome.action.setBadgeText({ text: raw ? "" : (n ? String(n) : "") });
}

/* Aplica un evento de registro o de ingreso a la libreta. */
function apply(state, ev) {
  var site = CG.siteOf(ev.host), c = state.cuentas.filter(function (a) { return a.dominio && CG.siteOf(a.dominio) === site; })[0];
  if (ev.tipo === "registro") {
    if (c) { if (!c.correo && ev.correo) c.correo = ev.correo; c.ultimoIngreso = ev.fecha; c.mod = CG.now(); return "ya estaba"; }
    state.cuentas.push(CG.clean({ mod: CG.now(), nombre: CG.niceName(site), dominio: site, correo: ev.correo, creada: ev.fecha, ultimoIngreso: ev.fecha, tarjeta: "?", origen: "extension", notas: "Registrada desde la extensión" }));
    return "agregada";
  }
  if (ev.tipo === "ingreso" && c) { if (c.ultimoIngreso === ev.fecha) return "sin cambios"; c.ultimoIngreso = ev.fecha; c.mod = CG.now(); return "ingreso"; }
  return "sin cambios";
}

async function record(ev) {
  return serial(async function () {
    var v = await load();
    if (!v) {
      var p = await getPending();
      if (p.length < 50) { p.push(ev); await chrome.storage.session.set({ cg_pendientes: p }); }
      await badge(); return { ok: true, bloqueada: true };
    }
    var r = apply(v.state, ev); if (r !== "sin cambios") await save(v);
    return { ok: true, resultado: r };
  });
}

async function flushPending(v) {
  var p = await getPending(); if (!p.length) return 0;
  p.forEach(function (ev) { apply(v.state, ev); });
  await save(v); await chrome.storage.session.remove("cg_pendientes"); return p.length;
}

function hostFromSender(sender) {
  try { var u = new URL(sender.tab && sender.tab.url || sender.url); return /^https?:$/.test(u.protocol) ? u.hostname : ""; } catch (e) { return ""; }
}
/* Páginas propias de la extensión (popup, abierto o en pestaña). Los content scripts traen la URL del sitio, no esta. */
function fromPopup(sender) { return sender.id === chrome.runtime.id && String(sender.url || "").indexOf(chrome.runtime.getURL("")) === 0; }


/* --- Sincronía con agentpey.com/cuenta ---
   El servidor guarda solo la libreta ya cifrada, a nombre de la wallet de Stellar que firmó el ingreso en el panel.
   La frase y la llave nunca salen de este equipo. Las dos copias se juntan con CG.merge. */
var API = "https://agentpey.com/api/cuenta/boveda";
async function getSync() { return (await chrome.storage.local.get("cg_sync")).cg_sync || null; }
async function setSync(patch) { var s = Object.assign({}, await getSync(), patch); await chrome.storage.local.set({ cg_sync: s }); return s; }

var timer = null;
function soon(ms) { clearTimeout(timer); timer = setTimeout(function () { syncNow().catch(function () {}); }, ms == null ? 2000 : ms); }

async function api(method, token, body) {
  var r = await fetch(API, { method: method, headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  var j = {}; try { j = await r.json(); } catch (e) {}
  return { status: r.status, body: j };
}

/* Una vuelta: baja la copia de la nube, junta, guarda aquí y sube si cambió. */
async function syncNow() {
  return serial(async function () {
    var sy = await getSync(); if (!sy || !sy.token) return { ok: false, sinVincular: true };
    var v = await load(); if (!v) return { ok: false, bloqueada: true };
    for (var intento = 0; intento < 3; intento++) {
      var got;
      try { got = await api("GET", sy.token); } catch (e) { await setSync({ error: "Sin conexión con agentpey.com" }); return { ok: false, error: "sin conexión" }; }
      if (got.status === 401) { await setSync({ error: "La sesión venció. Vincula otra vez desde el panel.", vencida: true }); return { ok: false, vencida: true }; }
      if (got.status !== 200) { await setSync({ error: "agentpey.com respondió " + got.status }); return { ok: false }; }
      var remote = got.body.doc, rev = got.body.rev || 0, merged = v.state, changedRemote = true;
      if (remote) {
        if (remote.salt !== CG.b64(v.salt) || remote.kdf !== "PBKDF2-SHA256-" + CG.ITER) {
          await setSync({ error: "", necesitaFrase: true }); return { ok: false, necesitaFrase: true };
        }
        var rs;
        try { rs = CG.cleanState(await CG.unseal(v.key, remote)); } catch (e) { await setSync({ error: "La copia en la nube no abre con tu frase." }); return { ok: false }; }
        merged = CG.merge(v.state, rs);
        changedRemote = JSON.stringify(merged) !== JSON.stringify(rs);
        if (JSON.stringify(merged) !== JSON.stringify(v.state)) { v.state = merged; await save(v, true); }
      }
      if (!changedRemote) { await setSync({ rev: rev, error: "", necesitaFrase: false, at: CG.now() }); return { ok: true, rev: rev }; }
      var doc = await CG.seal(v.key, v.salt, merged);
      var put = await api("PUT", sy.token, { doc: doc, rev: rev });
      if (put.status === 200) { await setSync({ rev: put.body.rev, error: "", necesitaFrase: false, at: CG.now() }); return { ok: true, rev: put.body.rev }; }
      if (put.status !== 409) { await setSync({ error: "No se pudo subir (" + put.status + ")" }); return { ok: false }; }
      // 409: otra copia se guardó entre medio. Se vuelve a bajar y juntar.
    }
    return { ok: false, error: "conflicto" };
  });
}

/* La libreta de la nube se creó con otra frase o en otro equipo (otra sal): con la frase se abre, se junta con la de
   aquí y esta pasa a usar la misma sal, para que desde ahí baste la llave de la sesión. */
async function joinWithPhrase(frase) {
  return serial(async function () {
    var sy = await getSync(); if (!sy || !sy.token) return { ok: false, error: "No está vinculada." };
    var v = await load(); if (!v) return { ok: false, error: "Desbloquea primero." };
    var got = await api("GET", sy.token); if (got.status !== 200 || !got.body.doc) return { ok: false, error: "No pude leer la copia de la nube." };
    var remote = got.body.doc;
    if (remote.kdf !== "PBKDF2-SHA256-" + CG.ITER) return { ok: false, error: "No reconozco el cifrado de la copia de la nube." };
    var salt = CG.unb64(remote.salt), raw = await CG.deriveRaw(String(frase || ""), salt), key = await CG.keyFromRaw(raw), rs;
    try { rs = CG.cleanState(await CG.unseal(key, remote)); } catch (e) { return { ok: false, error: "Esa frase no abre la copia de la nube." } }
    var merged = CG.merge(v.state, rs), nv = { key: key, salt: salt, state: merged };
    await save(nv, true); await setRaw(raw);
    var put = await api("PUT", sy.token, { doc: await CG.seal(key, salt, merged), rev: got.body.rev });
    await setSync({ rev: put.body.rev || got.body.rev, error: put.status === 200 ? "" : "Juntada aquí; falta subirla.", necesitaFrase: false, at: CG.now() });
    if (put.status === 409) soon(0);
    return { ok: true, cuentas: merged.cuentas.length };
  });
}

function fromPanel(sender) {
  try { var u = new URL(sender.url || (sender.tab && sender.tab.url)); return u.origin === "https://agentpey.com" && u.pathname.indexOf("/cuenta/") === 0; } catch (e) { return false; }
}

chrome.alarms && chrome.alarms.create("cg_sync", { periodInMinutes: 15 });
chrome.alarms && chrome.alarms.onAlarm.addListener(function (a) { if (a.name === "cg_sync") syncNow().catch(function () {}); });

var handlers = {
  /* --- desde las páginas (content script). El sitio se toma del remitente, no del mensaje. --- */
  llenar: async function (msg, sender) {
    var h = hostFromSender(sender); if (!h) return { ok: false };
    var v = await load();
    if (!v) { try { await chrome.action.openPopup(); } catch (e) {} return { ok: false, bloqueada: true }; }
    var pf = v.state.perfil;
    if (!pf.correo) { try { await chrome.action.openPopup(); } catch (e) {} return { ok: false, sinPerfil: true }; }
    return { ok: true, nombre: pf.nombre, apellido: pf.apellido, correo: CG.emailFor(pf, CG.siteOf(h)) };
  },
  evento: async function (msg, sender) {
    var h = hostFromSender(sender); if (!h) return { ok: false };
    var tipo = msg.tipo === "registro" ? "registro" : "ingreso";
    var correo = String(msg.correo || "").slice(0, 120);
    return record({ tipo: tipo, host: h, correo: /@/.test(correo) ? correo : "", fecha: CG.today() });
  },

  /* --- desde el panel de agentpey.com/cuenta (vía content script): entrega la sesión de la wallet --- */
  vincular: async function (msg, sender) {
    if (!fromPanel(sender)) return { ok: false };
    var token = String(msg.token || ""), address = String(msg.address || "");
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token) || !/^G[A-Z2-7]{55}$/.test(address)) return { ok: false };
    var prev = await getSync();
    await chrome.storage.local.set({ cg_sync: { token: token, address: address, rev: prev && prev.address === address ? prev.rev : 0, error: "", at: "" } });
    soon(0); return { ok: true };
  },

  /* Para revisar desde el panel si la extensión está al día. Sin datos de la libreta: solo el estado. */
  estadoPanel: async function (msg, sender) {
    if (!fromPanel(sender)) return { ok: false };
    var sy = await getSync(), raw = await getRaw(), pref = (await chrome.storage.local.get("cg_pref_fija")).cg_pref_fija;
    return {
      ok: true, version: chrome.runtime.getManifest().version, abierta: !!raw, existe: !!(await getDoc()), fija: !!pref,
      pendientes: (await getPending()).length,
      sync: sy ? { wallet: sy.address ? sy.address.slice(0, 4) + "…" + sy.address.slice(-4) : "", rev: sy.rev || 0, at: sy.at || "", error: sy.error || "", necesitaFrase: !!sy.necesitaFrase, vencida: !!sy.vencida } : null
    };
  },

  /* --- desde el popup --- */
  sincronizar: function () { return syncNow(); },
  unirConFrase: function (msg) { return joinWithPhrase(msg.frase); },
  desvincular: async function () {
    var sy = await getSync();
    if (sy && sy.token) { try { await fetch("https://agentpey.com/api/cuenta/sesion", { method: "DELETE", headers: { authorization: "Bearer " + sy.token } }); } catch (e) {} }
    await chrome.storage.local.remove("cg_sync"); return { ok: true };
  },
  estadoSync: async function () {
    var sy = await getSync(), pref = (await chrome.storage.local.get("cg_pref_fija")).cg_pref_fija;
    return { ok: true, fija: !!pref, sync: sy ? { address: sy.address, at: sy.at, error: sy.error, necesitaFrase: !!sy.necesitaFrase, vencida: !!sy.vencida } : null };
  },
  estado: async function () {
    var doc = await getDoc(), raw = await getRaw();
    return { ok: true, existe: !!doc, abierta: !!(doc && raw), pendientes: (await getPending()).length };
  },
  crear: async function (msg) {
    return serial(async function () {
      if (await getDoc()) return { ok: false, error: "Ya hay una libreta en este navegador." };
      var pass = String(msg.frase || ""); if (pass.length < 12) return { ok: false, error: "La frase debe tener al menos 12 caracteres." };
      var salt = crypto.getRandomValues(new Uint8Array(16)), raw = await CG.deriveRaw(pass, salt);
      var v = { key: await CG.keyFromRaw(raw), salt: salt, state: CG.cleanState({}) };
      await save(v); await setRaw(raw);
      await flushPending(v); await badge(); return { ok: true };
    });
  },
  abrir: async function (msg) {
    return serial(async function () {
      var doc = await getDoc(); if (!doc) return { ok: false, error: "No hay libreta." };
      var salt = CG.unb64(doc.salt), raw = await CG.deriveRaw(String(msg.frase || ""), salt), key = await CG.keyFromRaw(raw), state;
      try { state = CG.cleanState(await CG.unseal(key, doc)); } catch (e) { return { ok: false, error: "Frase incorrecta." }; }
      await setRaw(raw);
      var n = await flushPending({ key: key, salt: salt, state: state }); await badge(); soon(0);
      return { ok: true, aplicados: n };
    });
  },
  cerrar: async function () { await chrome.storage.session.remove("cg_llave"); await chrome.storage.local.remove("cg_llave_fija"); await badge(); return { ok: true }; },
  fija: async function (msg) {
    await chrome.storage.local.set({ cg_pref_fija: !!msg.activa });
    var raw = await getRaw(); if (raw) await setRaw(raw); else await chrome.storage.local.remove("cg_llave_fija");
    return { ok: true, activa: !!msg.activa };
  },
  leer: async function () { var v = await load(); return v ? { ok: true, state: v.state } : { ok: false, bloqueada: true }; },
  perfil: async function (msg) {
    return serial(async function () { var v = await load(); if (!v) return { ok: false, bloqueada: true }; var pf = Object.assign({}, msg.perfil, { mod: CG.now() }); v.state.perfil = CG.cleanPerfil(pf); await save(v); return { ok: true }; });
  },
  guardarCuenta: async function (msg) {
    return serial(async function () {
      var v = await load(); if (!v) return { ok: false, bloqueada: true };
      var a = CG.clean(Object.assign({}, msg.cuenta, { mod: CG.now() })), i = v.state.cuentas.findIndex(function (x) { return x.id === a.id; });
      if (i >= 0) v.state.cuentas[i] = a; else v.state.cuentas.push(a);
      await save(v); return { ok: true };
    });
  },
  borrarCuenta: async function (msg) {
    return serial(async function () {
      var v = await load(); if (!v) return { ok: false, bloqueada: true };
      v.state.cuentas = v.state.cuentas.filter(function (x) { return x.id !== msg.id; });
      v.state.borradas.unshift({ id: String(msg.id).slice(0, 40), at: CG.now() }); await save(v); return { ok: true };
    });
  },
  importar: async function (msg) {
    return serial(async function () {
      var v = await load(); if (!v) return { ok: false, bloqueada: true };
      var items; try { items = CG.parseImport(msg.texto); } catch (e) { return { ok: false, error: e.message }; }
      var have = {}, added = 0, skipped = 0;
      v.state.cuentas.forEach(function (a) { have[CG.keyOf(a)] = 1; });
      items.forEach(function (a) { if (!a.nombre && !a.dominio) return; if (!a.nombre) a.nombre = a.dominio; var k = CG.keyOf(a); if (have[k]) { skipped++; return; } have[k] = 1; a.mod = CG.now(); v.state.cuentas.push(a); added++; });
      await save(v); return { ok: true, agregadas: added, repetidas: skipped };
    });
  },
  respaldo: async function () { var doc = await getDoc(); return doc ? { ok: true, doc: doc } : { ok: false }; },
  restaurar: async function (msg) {
    return serial(async function () {
      var d = msg.doc; if (!d || !d.salt || !d.iv || !d.ct) return { ok: false, error: "No es un respaldo de Cuenta global." };
      var raw = await CG.deriveRaw(String(msg.frase || ""), CG.unb64(d.salt)), key = await CG.keyFromRaw(raw);
      try { CG.cleanState(await CG.unseal(key, d)); } catch (e) { return { ok: false, error: "La frase no abre ese respaldo." }; }
      var obj = {}; obj[DOC_KEY] = d; await chrome.storage.local.set(obj);
      await setRaw(raw); await badge(); soon(0); return { ok: true };
    });
  }
};
var POPUP_ONLY = { fija: 1, sincronizar: 1, unirConFrase: 1, desvincular: 1, estadoSync: 1, estado: 1, crear: 1, abrir: 1, cerrar: 1, leer: 1, perfil: 1, guardarCuenta: 1, borrarCuenta: 1, importar: 1, respaldo: 1, restaurar: 1 };

chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
  var h = msg && handlers[msg.t];
  if (!h || sender.id !== chrome.runtime.id) return false;
  if (POPUP_ONLY[msg.t] && !fromPopup(sender)) return false;
  h(msg, sender).then(reply, function (e) { reply({ ok: false, error: String(e && e.message || e) }); });
  return true;
});
chrome.runtime.onStartup.addListener(badge);
chrome.runtime.onInstalled.addListener(badge);
