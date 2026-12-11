/* Cuenta global · en cada página.
   1) En formularios de registro pone un botón que llena nombre y correo (las contraseñas las genera y guarda Bitwarden).
   2) Al enviar un registro o un ingreso avisa al service worker para anotar la cuenta o la fecha de último ingreso.
   Nunca lee el valor de un campo de contraseña: solo mira si existe. */
(function () {
  "use strict";
  if (window.__cuentaGlobal) return; window.__cuentaGlobal = true;
  if (!/^https?:$/.test(location.protocol)) return;

  /* En el panel de agentpey.com/cuenta: avisa que la extensión está y le pasa a la extensión la sesión de la wallet
     cuando la persona aprieta "Vincular la extensión". Nada más cruza por aquí: ni la frase ni la libreta. */
  if (location.origin === "https://agentpey.com" && location.pathname.indexOf("/cuenta/") === 0) {
    window.addEventListener("message", function (e) {
      if (e.source !== window || e.origin !== location.origin || !e.data || typeof e.data !== "object") return;
      if (e.data.cg === "hola") window.postMessage({ cg: "extension", version: chrome.runtime.getManifest().version }, location.origin);
      if (e.data.cg === "estado") chrome.runtime.sendMessage({ t: "estadoPanel" }, function (r) {
        window.postMessage({ cg: "estadoExtension", estado: r || null }, location.origin);
      });
      if (e.data.cg === "vincular") chrome.runtime.sendMessage({ t: "vincular", token: e.data.token, address: e.data.address }, function (r) {
        window.postMessage({ cg: "vinculada", ok: !!(r && r.ok) }, location.origin);
      });
    });
    window.postMessage({ cg: "extension", version: chrome.runtime.getManifest().version }, location.origin);
    return; // el panel es de Cuenta global: ni botón de llenar ni registro de la cuenta
  }

  var SIGNUP = /(sign ?up|register|registr|crea(r)? (tu |una )?cuenta|create (an |your )?account|join|únete|unete|inscr|nueva cuenta|new account|get started|empez)/i;
  var LOGIN = /(log ?in|sign ?in|iniciar sesi|ingresa|entrar|acceder|inicia sesi)/i;
  var filled = new WeakSet(), buttons = new Map(), lastSent = new WeakMap();

  function visible(el) { var r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; }
  function attrs(el) { return [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.getAttribute("autocomplete")].join(" ").toLowerCase(); }
  function inputs(root) { return Array.prototype.slice.call(root.querySelectorAll("input")).filter(function (i) { return !i.disabled && i.type !== "hidden" && visible(i); }); }
  function pwFields(root) { return inputs(root).filter(function (i) { return i.type === "password"; }); }

  function emailField(root) {
    var c = inputs(root).filter(function (i) { return i.type !== "password"; });
    return c.filter(function (i) { return i.type === "email"; })[0]
      || c.filter(function (i) { return /(^|\s)email(\s|$)/.test(i.getAttribute("autocomplete") || ""); })[0]
      || c.filter(function (i) { return /e-?mail|correo/.test(attrs(i)); })[0] || null;
  }
  /* El formulario de un campo. Muchos sitios (React) no usan <form>: se sube por los contenedores hasta uno que tenga
     al menos tres campos visibles, o dos si uno es la contraseña (un ingreso),, sin pasar de un diálogo, main o el body. */
  function formOf(el) {
    var f = el.form || el.closest("form");
    if (f) return f;
    var stop = el.closest("[role=dialog], main") || document.body, node = el.parentElement;
    while (node && node !== stop) {
      var ins = inputs(node);
      if (ins.length >= 3 || ins.length >= 2 && ins.some(function (i) { return i.type === "password"; })) return node;
      node = node.parentElement;
    }
    return stop;
  }
  function buttonText(root) {
    var t = "";
    Array.prototype.forEach.call(root.querySelectorAll("button, input[type=submit], [role=button]"), function (b) { if (visible(b)) t += " " + (b.innerText || b.value || ""); });
    return t;
  }
  /* "registro", "ingreso" o null. El texto del botón pesa más que el de la página, porque los ingresos suelen tener un link "Regístrate". */
  function kind(root) {
    var pw = pwFields(root), em = emailField(root);
    if (!em && !pw.length) return null;
    var ac = function (re) { return pw.some(function (p) { return re.test(p.getAttribute("autocomplete") || ""); }); };
    var newPw = ac(/new-password/), curPw = ac(/current-password/);
    var names = inputs(root).some(function (i) { return /given-name|family-name|first.?name|last.?name|nombre|apellido|full.?name/.test(attrs(i)); });
    var btn = buttonText(root), where = location.pathname + " " + document.title;
    if (curPw && !em) return pw.length ? "ingreso" : null;            // cambio de clave u otra cosa
    if (newPw || pw.length >= 2) return "registro";
    if (names && em) return "registro";
    if (LOGIN.test(btn) && !SIGNUP.test(btn)) return pw.length ? "ingreso" : null;
    if (em && !curPw && (SIGNUP.test(btn) || SIGNUP.test(where))) return "registro";
    return pw.length ? "ingreso" : null;
  }

  /* --- llenar sin romper formularios de React/Vue --- */
  function setVal(el, v) {
    var proto = Object.getPrototypeOf(el), d = Object.getOwnPropertyDescriptor(proto, "value") || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    el.focus(); d.set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); el.blur();
  }
  function fill(root, data) {
    var n = 0, full = (data.nombre + " " + data.apellido).trim();
    inputs(root).forEach(function (i) {
      if (i.type === "password" || i.value) return;
      var a = attrs(i), ac = i.getAttribute("autocomplete") || "";
      if (/given-name/.test(ac) || /first.?name|nombres?(?!.*apellido)|fname|given/.test(a) && !/user|usuario|last|apellido|full/.test(a)) { if (data.nombre) { setVal(i, data.nombre); n++; } }
      else if (/family-name/.test(ac) || /last.?name|apellido|lname|surname|family/.test(a)) { if (data.apellido) { setVal(i, data.apellido); n++; } }
      else if (/(^|\s)name(\s|$)/.test(ac) || /full.?name|nombre.?completo|your name|tu nombre|^name\b/.test(a)) { if (full) { setVal(i, full); n++; } }
    });
    inputs(root).forEach(function (i) {
      if (i.type === "password") return;
      var a = attrs(i);
      if (i.type === "email" || /(^|\s)email(\s|$)/.test(i.getAttribute("autocomplete") || "") || /e-?mail|correo/.test(a)) { setVal(i, data.correo); n++; }
    });
    return n;
  }

  /* --- botón en una capa propia (shadow DOM) para no chocar con los estilos del sitio ni con Bitwarden --- */
  function makeButton(root, anchor) {
    var host = document.createElement("div"); host.style.cssText = "position:fixed;z-index:2147483646;top:0;left:0";
    var sh = host.attachShadow({ mode: "closed" });
    sh.innerHTML = '<style>button{all:initial;font:600 12px/1 -apple-system,system-ui,sans-serif;background:#163a2b;color:#fff;padding:6px 10px;border-radius:999px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.25);white-space:nowrap}button:hover{background:#1f5039}span{all:initial;font:12px -apple-system,system-ui,sans-serif;color:#163a2b;background:#fff;padding:4px 8px;border-radius:6px;margin-left:6px;box-shadow:0 1px 4px rgba(0,0,0,.2)}</style><button type="button">Llenar con Cuenta global</button><span hidden></span>';
    var btn = sh.querySelector("button"), note = sh.querySelector("span");
    function say(t) { note.textContent = t; note.hidden = !t; if (t) setTimeout(function () { note.hidden = true; }, 4000); }
    btn.addEventListener("click", function (e) {
      e.preventDefault(); e.stopPropagation();
      chrome.runtime.sendMessage({ t: "llenar" }, function (r) {
        if (chrome.runtime.lastError || !r) { say("No pude hablar con la extensión."); return; }
        if (r.bloqueada) { say("Abre Cuenta global y desbloquéala."); return; }
        if (r.sinPerfil) { say("Completa tu nombre y correo en Cuenta global."); return; }
        if (!r.ok) return;
        var n = fill(root, r); filled.add(root);
        say(n ? "Listo. La clave la crea Bitwarden." : "No encontré campos para llenar.");
      });
    });
    document.documentElement.appendChild(host);
    function place() {
      if (!anchor.isConnected) { host.remove(); buttons.delete(root); return; }
      var r = anchor.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > innerHeight) { host.style.display = "none"; return; }
      host.style.display = ""; host.style.top = Math.max(0, r.top - 30) + "px"; host.style.left = Math.max(0, r.right - 180) + "px";
    }
    place(); return { host: host, place: place };
  }

  function scan() {
    var seen = new Set();
    pwFields(document).concat(emailField(document) ? [emailField(document)] : []).forEach(function (f) {
      var root = formOf(f); if (seen.has(root)) return; seen.add(root);
      if (buttons.has(root)) return;
      var em = emailField(root);
      if (em && kind(root) === "registro") buttons.set(root, makeButton(root, em));
    });
  }
  function placeAll() { buttons.forEach(function (b) { b.place(); }); }

  /* --- avisar registros e ingresos (sin contraseñas) --- */
  function report(root) {
    if (!root || !root.querySelector) return;
    var now = Date.now(); if (now - (lastSent.get(root) || 0) < 4000) return; lastSent.set(root, now);
    var k = filled.has(root) ? "registro" : kind(root); if (!k) return;
    if (k === "ingreso" && !pwFields(root).length) return;
    var em = emailField(root), u = em ? em.value : "";
    if (!u) { var t = inputs(root).filter(function (i) { return i.type !== "password" && /user|usuario|login|correo|mail/.test(attrs(i)); })[0]; u = t ? t.value : ""; }
    try { chrome.runtime.sendMessage({ t: "evento", tipo: k, correo: u }); } catch (e) {}
  }
  document.addEventListener("submit", function (e) { report(e.target); }, true);
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("button, input[type=submit], [role=button]");
    if (!b) return; var root = formOf(b);
    if (b.type === "submit" || /continu|siguiente|next|regist|crear|create|sign|log|ingres|entrar|join|únete/i.test(b.innerText || b.value || "")) {
      if (pwFields(root).length || filled.has(root)) report(root);
    }
  }, true);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.target && e.target.tagName === "INPUT") { var root = formOf(e.target); if (pwFields(root).length) report(root); }
  }, true);

  var pending = false;
  new MutationObserver(function () { if (pending) return; pending = true; setTimeout(function () { pending = false; scan(); placeAll(); }, 600); })
    .observe(document.documentElement, { childList: true, subtree: true });
  addEventListener("scroll", placeAll, true); addEventListener("resize", placeAll);
  scan();
})();
