/* Cuenta global · libreta cifrada compartida por el popup y el service worker.
   Mismo cifrado y mismo formato que el panel web (app/cuenta-global.html):
   PBKDF2-SHA256 600.000 iteraciones -> AES-256-GCM; documento {v,kdf,salt,iv,ct,at}; contenido {v,cuentas,perfil}.
   Nunca guarda contraseñas: solo datos de la cuenta. */
var CG = (function () {
  "use strict";
  var enc = new TextEncoder(), dec = new TextDecoder();
  var ITER = 600000;

  function b64(u8) { var s = ""; for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); }
  function unb64(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }

  /* Devuelve los 32 bytes de la llave, para poder dejarlos en la memoria de la sesión del navegador. */
  async function deriveRaw(pass, salt) {
    var km = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: salt, iterations: ITER, hash: "SHA-256" }, km, 256));
  }
  function keyFromRaw(raw) { return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]); }

  async function seal(key, salt, obj) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, enc.encode(JSON.stringify(obj))));
    return { v: 1, kdf: "PBKDF2-SHA256-" + ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct), at: new Date().toISOString() };
  }
  async function unseal(key, doc) {
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(doc.iv) }, key, unb64(doc.ct));
    return JSON.parse(dec.decode(pt));
  }

  function str(v, n) { return (v == null ? "" : String(v)).slice(0, n); }
  function dateStr(v) { v = str(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ""; }
  function today() { var d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  function clean(a) {
    a = a || {};
    var m = Number(a.monto);
    return {
      id: str(a.id, 40) || newId(),
      nombre: str(a.nombre, 80).trim(), dominio: str(a.dominio, 120).trim().toLowerCase(), correo: str(a.correo, 120).trim(),
      creada: dateStr(a.creada), ultimoIngreso: dateStr(a.ultimoIngreso),
      tarjeta: ["si", "no", "?"].indexOf(a.tarjeta) >= 0 ? a.tarjeta : "?",
      tarjetaEtiqueta: str(a.tarjetaEtiqueta, 40), ultimos4: str(a.ultimos4, 4).replace(/\D/g, ""),
      monto: (a.monto === null || a.monto === "" || a.monto === undefined || !isFinite(m) || m < 0) ? null : m,
      moneda: a.moneda === "USD" ? "USD" : "CLP", ciclo: ["mensual", "anual", "unico"].indexOf(a.ciclo) >= 0 ? a.ciclo : "",
      ultimoCobro: dateStr(a.ultimoCobro), estado: a.estado === "cancelada" ? "cancelada" : "activa",
      origen: str(a.origen, 20) || "manual", notas: str(a.notas, 300), mod: isoStr(a.mod)
    };
  }
  function isoStr(v) { v = str(v, 30); return /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v) ? v : ""; }
  function now() { return new Date().toISOString(); }
  function cleanPerfil(p) {
    p = p || {};
    return { nombre: str(p.nombre, 60).trim(), apellido: str(p.apellido, 60).trim(), correo: str(p.correo, 120).trim(), alias: p.alias !== false, mod: isoStr(p.mod) };
  }
  function cleanTombs(t) {
    return (Array.isArray(t) ? t : []).filter(function (x) { return x && x.id; }).map(function (x) { return { id: str(x.id, 40), at: isoStr(x.at) }; });
  }
  function cleanState(s) {
    s = s && typeof s === "object" ? s : {};
    return { v: 1, cuentas: Array.isArray(s.cuentas) ? s.cuentas.map(clean) : [], perfil: cleanPerfil(s.perfil), borradas: cleanTombs(s.borradas) };
  }

  /* Junta dos copias de la libreta (este equipo y la nube). Por cuenta gana la editada más tarde (campo mod);
     una cuenta borrada en un lado no vuelve si no se editó después de borrarla. Los datos personales, igual. */
  function merge(a, b) {
    a = cleanState(a); b = cleanState(b);
    var tombs = {}, items = {}, order = [];
    a.borradas.concat(b.borradas).forEach(function (t) { if (!tombs[t.id] || t.at > tombs[t.id]) tombs[t.id] = t.at; });
    a.cuentas.concat(b.cuentas).forEach(function (c) {
      if (!items[c.id]) { items[c.id] = c; order.push(c.id); }
      else if (c.mod > items[c.id].mod) items[c.id] = c;
    });
    var cuentas = order.map(function (id) { return items[id]; }).filter(function (c) { return !(tombs[c.id] && tombs[c.id] >= c.mod); });
    var borradas = Object.keys(tombs).map(function (id) { return { id: id, at: tombs[id] }; })
      .sort(function (x, y) { return x.at < y.at ? 1 : -1; }).slice(0, 1000);
    var perfil = b.perfil.mod > a.perfil.mod || (!a.perfil.correo && b.perfil.correo) ? b.perfil : a.perfil;
    return { v: 1, cuentas: cuentas, perfil: perfil, borradas: borradas };
  }

  /* Dominio "registrable" aproximado: quita www y subdominios comunes, respeta .cl/.com.ar/.co.uk, etc. */
  function siteOf(hostname) {
    var h = str(hostname, 200).toLowerCase().replace(/^www\./, "");
    var p = h.split(".");
    if (p.length <= 2) return h;
    var two = p.slice(-2).join(".");
    if (/^(com|co|org|net|gob|gov|edu|ac)\.[a-z]{2}$/.test(two)) return p.slice(-3).join(".");
    return two;
  }
  function labelOf(site) { return site.split(".")[0].replace(/[^a-z0-9]/g, "").slice(0, 20); }
  function niceName(site) { var l = site.split(".")[0]; return l.charAt(0).toUpperCase() + l.slice(1); }

  /* Correo para un sitio: con alias "+sitio" de Gmail si el perfil lo pide. */
  function emailFor(perfil, site) {
    var c = perfil.correo; if (!c || c.indexOf("@") < 0) return c || "";
    if (!perfil.alias) return c;
    var at = c.indexOf("@"), user = c.slice(0, at).split("+")[0], dom = c.slice(at + 1).toLowerCase();
    if (dom !== "gmail.com" && dom !== "googlemail.com") return c;
    var l = labelOf(site); return l ? user + "+" + l + "@" + dom : c;
  }

  function host(u) {
    u = str(u, 300).trim(); if (!u || /^androidapp:|^iosapp:/.test(u)) return "";
    try { return new URL(u.indexOf("://") > 0 ? u : "https://" + u).hostname.replace(/^www\./, "").toLowerCase(); } catch (e) { return ""; }
  }
  function parseCSV(t) {
    var rows = [], row = [], cur = "", q = false;
    for (var i = 0; i < t.length; i++) { var c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true; else if (c === ",") { row.push(cur); cur = ""; }
      else if (c === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; } else if (c !== "\r") cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }
  /* Importa: archivo de Gmail ({cuentas}), exportación de Bitwarden sin cifrar (.json/.csv). Las contraseñas nunca se leen. */
  function parseImport(text) {
    text = String(text || "").replace(/^﻿/, "").trim();
    if (!text) throw new Error("No hay nada que importar.");
    if (text[0] === "{" || text[0] === "[") {
      var j; try { j = JSON.parse(text); } catch (e) { throw new Error("El archivo no se pudo leer como JSON."); }
      if (j && j.encrypted) throw new Error("Esa exportación de Bitwarden está cifrada. Exporta en .json sin cifrar y borra el archivo después.");
      if (j && j.ct && j.iv && j.salt) throw new Error("Ese es un respaldo cifrado. Usa \"Restaurar respaldo\".");
      if (j && Array.isArray(j.items)) return j.items.filter(function (i) { return i && i.login; }).map(function (i) {
        var u = (i.login.uris && i.login.uris[0] && i.login.uris[0].uri) || "";
        return clean({ nombre: i.name, dominio: host(u), correo: i.login.username, creada: str(i.creationDate, 10), tarjeta: "?", origen: "bitwarden" });
      });
      var arr = Array.isArray(j) ? j : (j && j.cuentas);
      if (Array.isArray(arr)) return arr.map(function (a) { var c = clean(a || {}); c.id = newId(); return c; });
      throw new Error("No reconozco el formato del archivo.");
    }
    var rows = parseCSV(text), h = rows.shift() || [];
    var iN = h.indexOf("name"), iU = h.indexOf("login_uri"), iL = h.indexOf("login_username"), iT = h.indexOf("type");
    if (iN < 0 || iU < 0) throw new Error("No reconozco el formato del archivo.");
    return rows.filter(function (r) { return r.length > iN && (iT < 0 || r[iT] === "login"); }).map(function (r) {
      return clean({ nombre: r[iN], dominio: host(r[iU]), correo: iL >= 0 ? r[iL] : "", tarjeta: "?", origen: "bitwarden" });
    });
  }
  function keyOf(a) { return a.dominio ? siteOf(a.dominio) : ("n:" + a.nombre.toLowerCase()); }

  return {
    ITER: ITER, merge: merge, now: now, b64: b64, unb64: unb64, deriveRaw: deriveRaw, keyFromRaw: keyFromRaw, seal: seal, unseal: unseal,
    clean: clean, cleanPerfil: cleanPerfil, cleanState: cleanState, siteOf: siteOf, niceName: niceName, emailFor: emailFor,
    parseImport: parseImport, keyOf: keyOf, today: today, newId: newId
  };
})();
if (typeof module !== "undefined") module.exports = CG;
