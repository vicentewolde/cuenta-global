/* Cuenta global · popup de la extensión. Habla solo con el service worker; la frase maestra no se guarda. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var state = null, editing = null, delArmed = false, curTab = null;

  function send(msg) { return new Promise(function (res) { chrome.runtime.sendMessage(msg, function (r) { res(r || { ok: false, error: chrome.runtime.lastError && chrome.runtime.lastError.message }); }); }); }
  function show(id) { ["gate", "perfilBox", "app", "edit"].forEach(function (s) { $(s).hidden = s !== id; }); $("lock").hidden = id === "gate"; }
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function msg(t) { $("appMsg").textContent = t || ""; if (t) setTimeout(function () { if ($("appMsg").textContent === t) $("appMsg").textContent = ""; }, 5000); }

  async function start() {
    try { var tabs = await chrome.tabs.query({ active: true, currentWindow: true }); curTab = tabs[0] || null; } catch (e) {}
    var s = await send({ t: "estado" });
    if (s.abierta) return openApp();
    show("gate"); $("frase").value = ""; $("frase2").value = ""; $("frase").type = "password"; $("frase2").type = "password"; $("ver").textContent = "Mostrar"; $("gateErr").textContent = "";
    var nuevo = !s.existe;
    $("frase2Box").hidden = !nuevo; $("restoreBox").hidden = !nuevo;
    $("gateTxt").textContent = nuevo
      ? "Crea una frase maestra de al menos 12 caracteres. Cifra tu libreta en este navegador. Guárdala en Bitwarden: si la pierdes, no hay forma de recuperarla."
      : "Escribe tu frase maestra para abrir la libreta." + (s.pendientes ? " Hay " + s.pendientes + " registros esperando para anotarse." : "");
    $("gateBtn").textContent = nuevo ? "Crear libreta" : "Abrir";
    $("gateBtn").dataset.mode = nuevo ? "crear" : "abrir";
    $("frase").focus();
  }

  async function gate() {
    var mode = $("gateBtn").dataset.mode, p = $("frase").value;
    $("gateErr").textContent = "";
    if (mode === "crear") {
      if (p.length < 12) { $("gateErr").textContent = "Usa al menos 12 caracteres."; return; }
      if (p !== $("frase2").value) { $("gateErr").textContent = "Las frases no coinciden."; return; }
    }
    $("gateBtn").disabled = true; $("gateBtn").textContent = "Abriendo…";
    var r = await send({ t: mode, frase: p });
    $("gateBtn").disabled = false; $("frase").value = ""; $("frase2").value = ""; $("frase").type = "password"; $("frase2").type = "password"; $("ver").textContent = "Mostrar";
    if (!r.ok) { $("gateErr").textContent = r.error || "No se pudo."; $("gateBtn").textContent = mode === "crear" ? "Crear libreta" : "Abrir"; return; }
    await openApp(r.aplicados ? r.aplicados + " registros pendientes anotados." : "");
  }

  async function openApp(note) {
    var r = await send({ t: "leer" }); if (!r.ok) return start();
    state = r.state;
    if (!state.perfil.correo) return openPerfil(true);
    show("app"); render(); msg(note); syncInfo();
  }

  /* --- sincronía y bloqueo --- */
  function ago(iso) { if (!iso) return ""; var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? "recién" : m < 60 ? "hace " + m + " min" : "hace " + Math.round(m / 60) + " h"; }
  async function syncInfo() {
    var r = await send({ t: "estadoSync" }); if (!r.ok) return;
    $("fija").checked = r.fija;
    var sy = r.sync, short = sy && sy.address ? sy.address.slice(0, 4) + "…" + sy.address.slice(-4) : "";
    $("syncGo").hidden = !sy || sy.vencida; $("syncOff").hidden = !sy; $("joinBox").hidden = !(sy && sy.necesitaFrase);
    $("syncLink").hidden = !!sy && !sy.vencida; $("syncLink").textContent = sy && sy.vencida ? "Vincular otra vez" : "Vincular con mi wallet";
    $("syncTxt").textContent = !sy ? "Sin sincronizar: la libreta está solo en este navegador."
      : sy.error ? sy.error
      : sy.necesitaFrase ? "Vinculada a " + short + ". Falta juntar las libretas."
      : "Sincronizada con la wallet " + short + (sy.at ? ", " + ago(sy.at) : "") + ".";
  }
  async function syncGo() {
    $("syncTxt").textContent = "Sincronizando…";
    var r = await send({ t: "sincronizar" });
    var x = await send({ t: "leer" }); if (x.ok) { state = x.state; render(); }
    await syncInfo(); if (r.ok) msg("Libreta al día.");
  }
  async function joinGo() {
    var r = await send({ t: "unirConFrase", frase: $("joinFrase").value }); $("joinFrase").value = ""; $("joinFrase").type = "password";
    if (!r.ok) { $("syncTxt").textContent = r.error || "No se pudo."; return; }
    var x = await send({ t: "leer" }); if (x.ok) { state = x.state; render(); }
    await syncInfo(); msg("Libretas juntas: " + r.cuentas + " cuentas.");
  }

  function openPerfil(first) {
    var p = state.perfil; show("perfilBox");
    $("pNombre").value = p.nombre; $("pApellido").value = p.apellido; $("pCorreo").value = p.correo; $("pAlias").checked = p.alias !== false;
    $("pCancel").hidden = !!first; $("pErr").textContent = "";
  }
  async function savePerfil() {
    var p = { nombre: $("pNombre").value, apellido: $("pApellido").value, correo: $("pCorreo").value.trim(), alias: $("pAlias").checked };
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.correo)) { $("pErr").textContent = "Escribe un correo válido."; return; }
    var r = await send({ t: "perfil", perfil: p }); if (!r.ok) { $("pErr").textContent = r.error || "No se pudo guardar."; return; }
    openApp("Datos guardados.");
  }

  function render() {
    var c = state.cuentas, q = $("q").value.trim().toLowerCase(), mes = CG.today().slice(0, 7);
    $("sTotal").textContent = c.length;
    $("sPay").textContent = c.filter(function (a) { return a.estado === "activa" && (a.tarjeta === "si" || (a.monto || 0) > 0); }).length;
    $("sNew").textContent = c.filter(function (a) { return (a.creada || "").slice(0, 7) === mes; }).length;
    var list = $("list"); list.textContent = "";
    var site = curSite(), rows = c.slice().sort(function (a, b) {
      var sa = site && a.dominio && CG.siteOf(a.dominio) === site ? 1 : 0, sb = site && b.dominio && CG.siteOf(b.dominio) === site ? 1 : 0;
      if (sa !== sb) return sb - sa;
      return (b.ultimoIngreso || b.creada || "").localeCompare(a.ultimoIngreso || a.creada || "");
    }).filter(function (a) { return !q || (a.nombre + " " + a.dominio + " " + a.correo).toLowerCase().indexOf(q) >= 0; });
    rows.slice(0, 200).forEach(function (a) {
      var li = el("li"), top = el("div"); top.appendChild(el("b", null, a.nombre || a.dominio));
      if (a.estado === "cancelada") top.appendChild(el("span", "tag", "cancelada"));
      else if (a.tarjeta === "si" || (a.monto || 0) > 0) top.appendChild(el("span", "tag pay", a.monto ? (a.moneda + " " + a.monto + (a.ciclo ? " " + a.ciclo : "")) : "cobra"));
      li.appendChild(top);
      li.appendChild(el("div", "muted", [a.dominio, a.correo].filter(Boolean).join(" · ")));
      li.appendChild(el("div", "muted", "Creada " + (a.creada || "?") + " · último ingreso " + (a.ultimoIngreso || "?")));
      li.addEventListener("click", function () { openEdit(a); });
      list.appendChild(li);
    });
    if (!rows.length) list.appendChild(el("p", "muted", c.length ? "Nada coincide con la búsqueda." : "Tu libreta está vacía. Anota este sitio o importa tus cuentas."));
    var here = site && c.some(function (a) { return a.dominio && CG.siteOf(a.dominio) === site; });
    $("addSite").disabled = !site || here; $("addSite").textContent = !site ? "Abre un sitio para anotarlo" : here ? CG.niceName(site) + " ya está anotado" : "Anotar " + site;
  }
  function curSite() { try { var u = new URL(curTab && curTab.url); return /^https?:$/.test(u.protocol) ? CG.siteOf(u.hostname) : ""; } catch (e) { return ""; } }

  function openEdit(a) {
    editing = a; delArmed = false; show("edit"); $("eErr").textContent = ""; $("eDel").textContent = "Borrar"; $("eDel").hidden = !a.id;
    $("eNombre").value = a.nombre || ""; $("eDominio").value = a.dominio || ""; $("eCorreo").value = a.correo || "";
    $("eCreada").value = a.creada || ""; $("eUlt").value = a.ultimoIngreso || ""; $("eTarjeta").value = a.tarjeta || "?"; $("eU4").value = a.ultimos4 || "";
    $("eMonto").value = a.monto == null ? "" : a.monto; $("eMoneda").value = a.moneda || "CLP"; $("eCiclo").value = a.ciclo || ""; $("eEstado").value = a.estado || "activa"; $("eNotas").value = a.notas || "";
  }
  async function saveEdit() {
    var notas = $("eNotas").value;
    if (/\d[\d \-]{10,}\d/.test(notas + " " + $("eCorreo").value)) { $("eErr").textContent = "No guardes números de tarjeta completos. Solo los últimos 4."; return; }
    var a = Object.assign({}, editing, {
      nombre: $("eNombre").value, dominio: $("eDominio").value, correo: $("eCorreo").value, creada: $("eCreada").value, ultimoIngreso: $("eUlt").value,
      tarjeta: $("eTarjeta").value, ultimos4: $("eU4").value, monto: $("eMonto").value.replace(/\./g, "").replace(",", "."), moneda: $("eMoneda").value,
      ciclo: $("eCiclo").value, estado: $("eEstado").value, notas: notas
    });
    if (!a.nombre.trim() && !a.dominio.trim()) { $("eErr").textContent = "Pon al menos el nombre o el sitio."; return; }
    var r = await send({ t: "guardarCuenta", cuenta: a }); if (!r.ok) { $("eErr").textContent = r.error || "No se pudo guardar."; return; }
    openApp("Guardado.");
  }
  async function delEdit() {
    if (!delArmed) { delArmed = true; $("eDel").textContent = "Confirmar borrar"; return; }
    var r = await send({ t: "borrarCuenta", id: editing.id }); if (!r.ok) { $("eErr").textContent = r.error || "No se pudo borrar."; return; }
    openApp("Borrada.");
  }
  function addSite() {
    var s = curSite(); if (!s) return;
    openEdit(CG.clean({ id: "", nombre: CG.niceName(s), dominio: s, creada: "", tarjeta: "?", origen: "extension" }));
    editing.id = CG.newId(); $("eDel").hidden = true;
  }

  function readFile(input) { return new Promise(function (res, rej) { var f = input.files[0]; if (!f) return rej(new Error("Elige un archivo.")); if (f.size > 5e6) return rej(new Error("El archivo es muy grande.")); var fr = new FileReader(); fr.onload = function () { res(String(fr.result)); }; fr.onerror = function () { rej(new Error("No se pudo leer el archivo.")); }; fr.readAsText(f); }); }
  async function doImport() {
    var t; try { t = await readFile($("impFile")); } catch (e) { msg(e.message); return; } finally { $("impFile").value = ""; }
    var r = await send({ t: "importar", texto: t });
    if (!r.ok) { msg(r.error || "No se pudo importar."); return; }
    var x = await send({ t: "leer" }); if (x.ok) state = x.state; render();
    msg("Se agregaron " + r.agregadas + " cuentas. " + r.repetidas + " ya estaban.");
  }
  async function backup() {
    var r = await send({ t: "respaldo" }); if (!r.ok) return;
    var url = URL.createObjectURL(new Blob([JSON.stringify(r.doc)], { type: "application/json" }));
    var a = document.createElement("a"); a.href = url; a.download = "cuenta-global-respaldo-" + CG.today() + ".json"; a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    msg("Respaldo descargado. Está cifrado con tu frase.");
  }
  async function restore() {
    var t; try { t = await readFile($("restoreFile")); } catch (e) { $("gateErr").textContent = e.message; return; }
    var doc; try { doc = JSON.parse(t); } catch (e) { $("gateErr").textContent = "No es un respaldo de Cuenta global."; return; }
    var p = $("frase").value; if (!p) { $("gateErr").textContent = "Escribe arriba la frase del respaldo."; $("restoreFile").value = ""; return; }
    var r = await send({ t: "restaurar", doc: doc, frase: p }); $("frase").value = ""; $("restoreFile").value = "";
    if (!r.ok) { $("gateErr").textContent = r.error; return; }
    openApp("Respaldo restaurado.");
  }

  $("gateBtn").addEventListener("click", gate);
  // En una pestaña propia la ventana no se cierra si el foco sale de Chrome (por ejemplo, con una app de atajos).
  if (location.search.indexOf("tab=1") >= 0) $("tab").hidden = true;
  $("tab").addEventListener("click", function () { chrome.tabs.create({ url: chrome.runtime.getURL("popup.html?tab=1") }); window.close(); });
  // Mostrar la frase: en un campo oculto el Mac no aplica los atajos de texto. Se vuelve a ocultar al abrir o al enviar.
  $("ver").addEventListener("click", function () {
    var t = $("frase").type === "password" ? "text" : "password";
    $("frase").type = t; $("frase2").type = t; $("ver").textContent = t === "text" ? "Ocultar" : "Mostrar"; $("frase").focus();
  });
  $("frase").addEventListener("keydown", function (e) { if (e.key === "Enter" && $("frase2Box").hidden) gate(); });
  $("frase2").addEventListener("keydown", function (e) { if (e.key === "Enter") gate(); });
  $("restoreFile").addEventListener("change", restore);
  $("lock").addEventListener("click", async function () { await send({ t: "cerrar" }); state = null; start(); });
  $("pSave").addEventListener("click", savePerfil);
  $("pCancel").addEventListener("click", function () { openApp(); });
  $("editPerfil").addEventListener("click", function () { openPerfil(false); });
  $("addSite").addEventListener("click", addSite);
  $("q").addEventListener("input", render);
  $("eSave").addEventListener("click", saveEdit);
  $("eCancel").addEventListener("click", function () { openApp(); });
  $("eDel").addEventListener("click", delEdit);
  $("impFile").addEventListener("change", doImport);
  $("backup").addEventListener("click", backup);
  $("syncGo").addEventListener("click", syncGo);
  $("joinGo").addEventListener("click", joinGo);
  $("joinVer").addEventListener("click", function () { var t = $("joinFrase").type === "password" ? "text" : "password"; $("joinFrase").type = t; $("joinVer").textContent = t === "text" ? "Ocultar" : "Mostrar"; $("joinFrase").focus(); });
  $("joinFrase").addEventListener("keydown", function (e) { if (e.key === "Enter") joinGo(); });
  $("syncLink").addEventListener("click", function () { chrome.tabs.create({ url: "https://agentpey.com/cuenta/#vincular" }); });
  $("syncOff").addEventListener("click", async function () { await send({ t: "desvincular" }); syncInfo(); msg("Desvinculada. La libreta sigue en este navegador."); });
  $("fija").addEventListener("change", async function () { await send({ t: "fija", activa: $("fija").checked }); msg($("fija").checked ? "No se bloqueará al cerrar Chrome." : "Se bloqueará al cerrar Chrome."); });
  start();
})();
