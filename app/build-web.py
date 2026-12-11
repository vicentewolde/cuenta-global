"""Arma web/cuenta/ (para agentpey.com/cuenta) desde el panel del artefacto.
Quita lo que es solo de Claude y las fuentes externas: la página no llama a ningún otro host.
Guarda la libreta cifrada en el dispositivo (localStorage)."""
import json, pathlib, re
src = pathlib.Path(__file__).with_name("cuenta-global.html").read_text()
out = pathlib.Path(__file__).parent.parent / "web" / "cuenta"
body = re.sub(r'<meta name="claude:[^>]*>\n?', "", src)
body = re.sub(r'<link rel="stylesheet" href="https://fonts\.googleapis\.com[^>]*>\n?', "", body)
body = body.replace("<title>Cuenta global</title>\n", "")
assert "https://fonts" not in body and "<title>" not in body
head = """<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Cuenta global</title>
<meta name="description" content="Todas tus cuentas, cobros y tarjetas en un solo lugar, cifrado en tu dispositivo.">
<meta name="theme-color" content="#163a2b">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Cuenta global">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icono-180.png">
<link rel="icon" href="icono-128.png">
<script src="/wallet-kit.js" data-needs="message"></script>
</head>
<body>
"""
(out / "index.html").write_text(head + body + "\n</body>\n</html>\n")
(out / "manifest.webmanifest").write_text(json.dumps({
  "name": "Cuenta global", "short_name": "Cuenta global", "start_url": "./", "scope": "./", "display": "standalone",
  "background_color": "#f6f5f1", "theme_color": "#163a2b", "lang": "es",
  "icons": [{"src": "icono-180.png", "sizes": "180x180", "type": "image/png"}, {"src": "icono-512.png", "sizes": "512x512", "type": "image/png"}]
}, ensure_ascii=False, indent=2))
print("ok", out)
