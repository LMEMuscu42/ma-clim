// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-blue; icon-glyph: tv;
// Ma télé — télécommande Fire TV pour iPhone (appli Scriptable, gratuite).
// Parle directement au Fire TV sur le Wi-Fi de la maison : pas de serveur, pas de compte.
// Utilise l'API locale de l'appli « Fire TV » d'Amazon (port 8080, appairage par code PIN),
// telle que documentée par les projets libres FireTVRest et uc-intg-firetv.
//
// Lancer le script : la télécommande s'ouvre.
// En widget : petit = ouvre la télécommande ; moyen = 4 boutons rapides.
// Depuis Raccourcis / Siri : paramètre = home, back, play, sleep, wake, netflix, youtube, prime, disney…

const API_KEY = "0987654321"; // clé fixe de l'appli Fire TV (ce n'est pas un secret)
const KC = Keychain;
const get = k => (KC.contains(k) ? KC.get(k) : "");
let IP = get("firetv_ip");
let TOKEN = get("firetv_token");

const APPS = {
  prime: ["com.amazon.avod", "com.amazon.cloud9", "com.amazon.firebat"],
  netflix: ["com.netflix.ninja"],
  disney: ["com.disney.disneyplus"],
  youtube: ["com.amazon.firetv.youtube"],
};

// ---------- réseau ----------
async function req(url, { method = "POST", body, headers = {}, timeout = 4 } = {}) {
  const r = new Request(url);
  r.method = method;
  r.allowInsecureRequest = true; // le Fire TV a un certificat auto-signé
  r.timeoutInterval = timeout;
  r.headers = headers;
  if (body !== undefined) r.body = typeof body === "string" ? body : JSON.stringify(body);
  const text = await r.loadString();
  return { status: r.response.statusCode, text };
}

const headers = (withToken = true) => {
  const h = { "X-Api-Key": API_KEY, "Content-Type": "application/json; charset=utf-8", "User-Agent": "okhttp/4.10.0" };
  if (withToken && TOKEN) h["X-Client-Token"] = TOKEN;
  return h;
};

// Réveille l'appli de contrôle du Fire TV (et le Fire TV lui-même s'il est en veille)
async function wake() {
  try {
    await req(`http://${IP}:8009/apps/FireTVRemote`, { headers: { "Content-Type": "text/plain; charset=utf-8", "User-Agent": "okhttp/4.10.0" }, body: "", timeout: 4 });
    return true;
  } catch (e) { return false; }
}

// Envoie une commande ; si le Fire TV ne répond pas, le réveille et réessaie une fois
async function fire(path, body, withToken = true) {
  if (!IP) return { ok: false, err: "Adresse du Fire TV manquante" };
  const go = () => req(`https://${IP}:8080${path}`, { headers: headers(withToken), body });
  let r;
  try { r = await go(); }
  catch (e) {
    await wake();
    await new Promise(ok => Timer.schedule(1800, false, ok));
    try { r = await go(); } catch (e2) { return { ok: false, err: "Fire TV injoignable (même Wi-Fi ?)" }; }
  }
  if (r.status === 401 || r.status === 403) return { ok: false, auth: true, err: "Code expiré" };
  return { ok: r.status === 200 || r.status === 500, status: r.status, text: r.text };
}

const KEY = { keyActionType: "keyDownUp" };
const nav = a => fire(`/v1/FireTV?action=${a}`, KEY);
async function media(a) {
  if (a === "play") return fire("/v1/media?action=play");
  return fire("/v1/media?action=scan", { direction: a === "back" ? "back" : "forward", keyAction: { keyActionType: "keyDownUp" } });
}
async function app(pks) {
  let r;
  for (const pk of pks) { r = await fire(`/v1/FireTV/app/${pk}`); if (r.ok) return r; }
  return r;
}
async function text(t) {
  const r = await fire("/v1/FireTV/text", { text: t });
  return r.ok ? r : fire("/v1/FireTV/keyboard", { text: t });
}

// Cherche le Fire TV sur la Livebox (192.168.1.x par défaut)
async function scan(prefix = "192.168.1") {
  const found = [];
  const probe = async i => {
    const ip = `${prefix}.${i}`;
    try {
      const r = await req(`http://${ip}:8009/apps/FireTVRemote`, { method: "GET", timeout: 3 });
      if (r.status > 0) found.push(ip);
    } catch (e) {}
  };
  for (let s = 1; s < 255; s += 64) {
    await Promise.all(Array.from({ length: Math.min(64, 255 - s) }, (_, k) => probe(s + k)));
  }
  return found.sort((a, b) => +a.split(".")[3] - +b.split(".")[3]);
}

// ---------- traitement des messages de l'interface ----------
async function handle(m) {
  const d = m.data || {};
  switch (m.type) {
    case "key": return nav(d.action);
    case "media": return media(d.action);
    case "app": return app(d.pk);
    case "text": return text(d.text);
    case "sleep": return nav("sleep");
    case "wake": { const ok = await wake(); if (ok) { await new Promise(r => Timer.schedule(1500, false, r)); await nav("home"); } return { ok }; }
    case "setIp": IP = d.ip; KC.set("firetv_ip", IP); return { ok: true };
    case "scan": return { ok: true, found: await scan() };
    case "pinShow": {
      if (d.ip) { IP = d.ip; KC.set("firetv_ip", IP); }
      await wake();
      await new Promise(r => Timer.schedule(1200, false, r));
      return fire("/v1/FireTV/pin/display", { friendlyName: "Ma télé (iPhone)" }, false);
    }
    case "pinVerify": {
      const r = await fire("/v1/FireTV/pin/verify", { pin: d.pin }, false);
      if (!r.ok) return { ok: false, err: "Code refusé, redemande un code" };
      try { TOKEN = JSON.parse(r.text).description; } catch (e) {}
      if (!TOKEN) return { ok: false, err: "Réponse inattendue du Fire TV" };
      KC.set("firetv_token", TOKEN);
      return { ok: true };
    }
  }
  return { ok: false, err: "Commande inconnue" };
}

// ---------- commande rapide (widget, Raccourcis, Siri) ----------
async function quick(c) {
  c = String(c).toLowerCase().trim();
  if (APPS[c]) return app(APPS[c]);
  if (c === "play" || c === "pause") return media("play");
  if (c === "forward" || c === "rewind") return media(c === "rewind" ? "back" : "forward");
  if (c === "wake") return handle({ type: "wake" });
  return nav(c === "ok" ? "select" : c);
}

// ---------- widget ----------
function widget() {
  const w = new ListWidget();
  const g = new LinearGradient();
  g.colors = [new Color("#13203a"), new Color("#0b1220")];
  g.locations = [0, 1];
  w.backgroundGradient = g;
  w.setPadding(14, 14, 14, 14);
  const run = c => `scriptable:///run/${encodeURIComponent(Script.name())}${c ? "?cmd=" + c : ""}`;
  w.url = run("");
  const t = w.addText("Ma télé");
  t.font = Font.heavySystemFont(18); t.textColor = Color.white();
  const s = w.addText(IP && TOKEN ? "Fire TV · " + IP : "Touche pour relier");
  s.font = Font.mediumSystemFont(12); s.textColor = new Color("#93a1b3");
  w.addSpacer();
  if (config.widgetFamily !== "small") {
    const row = w.addStack(); row.spacing = 8;
    [["playpause.fill", "play", "#35c8ff"], ["house.fill", "home", "#1f2b40"], ["power", "sleep", "#1f2b40"], ["n.square.fill", "netflix", "#e50914"]].forEach(([sym, c, col]) => {
      const b = row.addStack(); b.size = new Size(0, 46); b.cornerRadius = 14; b.backgroundColor = new Color(col);
      b.centerAlignContent(); b.url = run(c); b.addSpacer();
      const i = b.addImage(SFSymbol.named(sym).image); i.imageSize = new Size(22, 22); i.tintColor = Color.white();
      b.addSpacer();
    });
  } else {
    const i = w.addImage(SFSymbol.named("appletvremote.gen4.fill").image); i.imageSize = new Size(30, 30); i.tintColor = new Color("#35c8ff");
  }
  return w;
}

// ---------- démarrage ----------
const cmd = args.queryParameters.cmd || args.shortcutParameter;

if (config.runsInWidget) {
  Script.setWidget(widget());
  Script.complete();
} else if (cmd) {
  const r = await quick(cmd);
  if (config.runsWithSiri) Speech.speak(r && r.ok ? "C'est fait" : "Le Fire TV ne répond pas");
  Script.setShortcutOutput(r && r.ok ? "ok" : (r && r.err) || "erreur");
  Script.complete();
} else {
  const HTML = "<!DOCTYPE html>\n<html lang=\"fr\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no\">\n<title>Ma télé Fire TV</title>\n<meta name=\"claude:search\" content=\"Télécommande pour Fire TV sur téléphone, sur fond nuit avec une télé dessinée qui réagit à chaque touche. Grand pavé directionnel ou pavé tactile à glisser, retour, accueil, menu, lecture, avance et retour rapide, raccourcis Prime Video, Netflix, Disney+ et YouTube, et clavier pour écrire sur la télé. Mode démo dans le navigateur, vraie commande via l'appli Scriptable sur iPhone.\">\n<meta name=\"theme-color\" content=\"#0b1220\">\n<link rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n<link href=\"https://fonts.googleapis.com/css2?family=Manrope:wght@400;600;800&display=swap\" rel=\"stylesheet\">\n<style>\n:root{color-scheme:dark;--bg:#0b1220;--ink:#eef3f8;--mute:#93a1b3;--chip:#172133;--chip2:#1f2b40;--line:#26334a;--acc:#35c8ff;--ok:#3ddc97;--bad:#ff6b6b}\n:root[data-theme=light],:root[data-theme=dark]{color-scheme:dark}\n*{box-sizing:border-box;min-width:0;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}\nhtml,body{height:100%}\nbody{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Manrope,system-ui,-apple-system,sans-serif;overflow-x:clip}\nbutton{font:inherit;color:inherit;border:0;cursor:pointer;background:none;touch-action:manipulation}\nbutton:focus-visible,input:focus-visible{outline:3px solid var(--acc);outline-offset:2px}\nsvg{display:block}\n#app{max-width:460px;margin:0 auto;padding:calc(10px + env(safe-area-inset-top)) 18px calc(26px + env(safe-area-inset-bottom))}\nheader{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 0 12px}\nh1{font-size:32px;line-height:1.05;margin:0;font-weight:800;letter-spacing:-.5px}\n#st{display:flex;align-items:center;gap:7px;font-size:14px;color:var(--mute);font-weight:600}\n#st i{width:9px;height:9px;border-radius:5px;background:var(--mute)}\n#st.ok i{background:var(--ok);box-shadow:0 0 10px var(--ok)}#st.bad i{background:var(--bad)}#st.demo i{background:#f5b94a}\n.round{width:46px;height:46px;border-radius:23px;background:var(--chip);display:grid;place-items:center;flex:none}\n/* La télé */\n#tv{position:relative;margin:4px 6px 0;aspect-ratio:16/9.6}\n#frame{position:absolute;inset:0 0 7% 0;border-radius:14px;background:linear-gradient(160deg,#2a3446,#0d121c);padding:3.2%;box-shadow:0 18px 40px -18px #000,inset 0 1px 0 #ffffff22}\n#scr{position:relative;width:100%;height:100%;border-radius:6px;overflow:hidden;background:#05080e;transition:background .4s}\n#tv:after{content:\"\";position:absolute;left:38%;right:38%;bottom:0;height:9%;border-radius:0 0 8px 8px;background:linear-gradient(#1a2130,#0c1018)}\n#tv:before{content:\"\";position:absolute;left:8%;right:8%;bottom:-6px;height:12px;border-radius:50%;background:#000;opacity:.45;filter:blur(6px)}\n#off{position:absolute;inset:0;display:grid;place-items:center;color:#55637a;font-weight:600;font-size:14px;transition:opacity .4s}\n#ui{position:absolute;inset:0;padding:7% 6%;opacity:0;transition:opacity .4s;background:radial-gradient(120% 90% at 20% 0%,#1d3557 0%,#0a1426 60%)}\n#scr.on #ui{opacity:1}#scr.on #off{opacity:0}\n#ui b{display:block;font-size:clamp(11px,3.2vw,15px);font-weight:800;margin-bottom:5%}\n.row{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4%;margin-bottom:6%}\n.row span{aspect-ratio:16/10;border-radius:4px;background:#ffffff1c;transition:transform .15s,box-shadow .15s}\n.row span.f{transform:scale(1.13);box-shadow:0 0 0 2px #fff,0 6px 14px #0009}\n#splash{position:absolute;inset:0;display:grid;place-items:center;font-weight:800;font-size:clamp(18px,6vw,28px);opacity:0;transition:opacity .35s;pointer-events:none}\n#splash.v{opacity:1}\n#toast{position:absolute;left:50%;bottom:9%;transform:translate(-50%,8px);background:#000b;padding:4px 12px;border-radius:20px;font-size:13px;font-weight:600;white-space:nowrap;opacity:0;transition:.25s}\n#toast.v{opacity:1;transform:translate(-50%,0)}\n/* Rangée du haut */\n#top{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:22px 0 6px}\n#pw{width:56px;height:56px;border-radius:28px;background:var(--chip);color:#ff7a7a;display:grid;place-items:center}\n#pw.on{color:var(--ok)}\n#modes{display:flex;background:var(--chip);border-radius:24px;padding:4px}\n#modes button{min-height:40px;padding:0 14px;border-radius:20px;font-size:14px;font-weight:600;color:var(--mute)}\n#modes button[aria-pressed=true]{background:var(--ink);color:var(--bg)}\n#kbd{width:56px;height:56px;border-radius:28px;background:var(--chip);display:grid;place-items:center}\n/* Pavé */\n#pad{position:relative;width:min(78vw,290px);aspect-ratio:1;margin:12px auto 22px;border-radius:50%;background:radial-gradient(circle at 50% 30%,#22304a,#131c2c 70%);box-shadow:0 22px 40px -20px #000,inset 0 1px 0 #ffffff1a,inset 0 -6px 14px #0006;touch-action:none}\n#pad .d{position:absolute;display:grid;place-items:center;color:#c9d6e6;width:30%;height:30%}\n#pad .d svg{transition:transform .12s}\n#pad .d.p svg{transform:scale(.8);color:var(--acc)}\n#u{top:0;left:35%}#dn{bottom:0;left:35%}#l{left:0;top:35%}#r{right:0;top:35%}\n#ok{position:absolute;inset:29%;border-radius:50%;background:radial-gradient(circle at 50% 35%,#2b3a57,#18233a);box-shadow:0 8px 18px -6px #000,inset 0 1px 0 #ffffff22;font-weight:800;font-size:18px;letter-spacing:.5px;transition:transform .1s}\n#ok.p{transform:scale(.94);background:var(--acc);color:#04121c}\n#pad.touch .d,#pad.touch #ok{opacity:0;pointer-events:none}\n#hint{position:absolute;inset:0;display:none;place-items:center;text-align:center;color:var(--mute);font-size:14px;padding:22%}\n#pad.touch #hint{display:grid}\n#dot{position:absolute;width:56px;height:56px;margin:-28px;border-radius:50%;background:radial-gradient(var(--acc),transparent 70%);opacity:0;pointer-events:none}\n/* Touches */\n.keys{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:12px}\n.keys button{height:58px;border-radius:29px;background:var(--chip);display:grid;place-items:center;transition:transform .1s,background .15s}\n.keys button:active,.keys button.p{transform:scale(.95);background:var(--chip2)}\nh2{font-size:14px;color:var(--mute);font-weight:600;margin:22px 0 10px}\n#apps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}\n#apps button{height:56px;border-radius:16px;font-weight:800;font-size:17px;transition:transform .1s}\n#apps button:active{transform:scale(.96)}\n/* Feuilles */\ndialog{width:min(100%,460px);max-width:100%;margin:auto auto 0;border:0;border-radius:22px 22px 0 0;background:#121b2b;color:var(--ink);padding:20px 18px calc(22px + env(safe-area-inset-bottom))}\ndialog::backdrop{background:#000a}\ndialog h3{margin:0 0 4px;font-size:22px;font-weight:800}\ndialog p{margin:6px 0 14px;color:var(--mute);font-size:15px}\nlabel{display:block;font-size:14px;font-weight:600;color:var(--mute);margin:14px 0 6px}\ninput{-webkit-user-select:text;user-select:text;width:100%;height:50px;border-radius:14px;border:1px solid var(--line);background:#0b1220;color:var(--ink);font:600 17px Manrope,system-ui,sans-serif;padding:0 14px}\n#pin{letter-spacing:12px;text-align:center;font-size:26px}\n.btns{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}\n.b{flex:1 1 140px;min-height:48px;border-radius:14px;background:var(--chip2);font-weight:700;padding:0 14px}\n.b.main{background:var(--acc);color:#04121c}\n#found{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}\n#found button{min-height:40px;padding:0 14px;border-radius:20px;background:var(--chip2);font-weight:600}\n#msg{min-height:22px;font-size:14px;font-weight:600;margin-top:12px}\n#msg.ok{color:var(--ok)}#msg.bad{color:var(--bad)}\nsmall{display:block;color:var(--mute);font-size:13px;margin-top:16px;line-height:1.45}\n@media (prefers-reduced-motion:reduce){*{transition:none!important}}\n</style>\n</head>\n<body>\n<div id=\"app\">\n  <header>\n    <div>\n      <h1>Ma télé</h1>\n      <div id=\"st\" class=\"demo\"><i></i><span>Démo</span></div>\n    </div>\n    <button class=\"round\" id=\"gear\" aria-label=\"Réglages\">\n      <svg width=\"22\" height=\"22\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z\"/></svg>\n    </button>\n  </header>\n\n  <div id=\"tv\" aria-hidden=\"true\">\n    <div id=\"frame\"><div id=\"scr\" class=\"on\">\n      <div id=\"off\">En veille</div>\n      <div id=\"ui\"><b>Accueil</b><div class=\"row\" id=\"r0\"></div><div class=\"row\" id=\"r1\"></div></div>\n      <div id=\"splash\"></div>\n      <div id=\"toast\"></div>\n    </div></div>\n  </div>\n\n  <div id=\"top\">\n    <button id=\"pw\" class=\"on\" aria-label=\"Allumer ou mettre en veille\">\n      <svg width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\"><path d=\"M12 3v8\"/><path d=\"M6.3 6.6a8 8 0 1 0 11.4 0\"/></svg>\n    </button>\n    <div id=\"modes\" role=\"group\" aria-label=\"Mode du pavé\">\n      <button id=\"mArrows\" aria-pressed=\"true\">Flèches</button>\n      <button id=\"mTouch\" aria-pressed=\"false\">Glisser</button>\n    </div>\n    <button id=\"kbd\" aria-label=\"Écrire sur la télé\">\n      <svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"><rect x=\"2\" y=\"6\" width=\"20\" height=\"13\" rx=\"2\"/><path d=\"M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 15h10\"/></svg>\n    </button>\n  </div>\n\n  <div id=\"pad\">\n    <button class=\"d\" id=\"u\" data-k=\"dpad_up\" aria-label=\"Haut\"><svg width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M12 6l7 9H5z\"/></svg></button>\n    <button class=\"d\" id=\"r\" data-k=\"dpad_right\" aria-label=\"Droite\"><svg width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M18 12l-9 7V5z\"/></svg></button>\n    <button class=\"d\" id=\"dn\" data-k=\"dpad_down\" aria-label=\"Bas\"><svg width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M12 18l-7-9h14z\"/></svg></button>\n    <button class=\"d\" id=\"l\" data-k=\"dpad_left\" aria-label=\"Gauche\"><svg width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M6 12l9-7v14z\"/></svg></button>\n    <button id=\"ok\" data-k=\"select\">OK</button>\n    <div id=\"hint\">Glisse pour bouger, touche pour valider</div>\n    <div id=\"dot\"></div>\n  </div>\n\n  <div class=\"keys\">\n    <button data-k=\"back\" aria-label=\"Retour\"><svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9 14L4 9l5-5\"/><path d=\"M4 9h10a6 6 0 0 1 0 12h-3\"/></svg></button>\n    <button data-k=\"home\" aria-label=\"Accueil\"><svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linejoin=\"round\"><path d=\"M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z\"/></svg></button>\n    <button data-k=\"menu\" aria-label=\"Menu\"><svg width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\"><path d=\"M4 7h16M4 12h16M4 17h16\"/></svg></button>\n    <button data-m=\"back\" aria-label=\"Retour rapide\"><svg width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M11 6v12L3 12zM20 6v12l-8-6z\"/></svg></button>\n    <button data-m=\"play\" aria-label=\"Lecture ou pause\"><svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M3 5v14l9-7z\"/><rect x=\"14\" y=\"5\" width=\"3\" height=\"14\" rx=\"1\"/><rect x=\"19\" y=\"5\" width=\"3\" height=\"14\" rx=\"1\"/></svg></button>\n    <button data-m=\"forward\" aria-label=\"Avance rapide\"><svg width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"currentColor\"><path d=\"M13 6v12l8-6zM4 6v12l8-6z\"/></svg></button>\n  </div>\n\n  <h2>Applis</h2>\n  <div id=\"apps\"></div>\n</div>\n\n<dialog id=\"setup\">\n  <h3>Relier le Fire TV</h3>\n  <p>Ton iPhone et le Fire TV doivent être sur le Wi-Fi de la Livebox. Rien ne sort de chez toi.</p>\n  <label for=\"ip\">Adresse du Fire TV</label>\n  <input id=\"ip\" inputmode=\"decimal\" placeholder=\"192.168.1.23\" autocomplete=\"off\">\n  <div class=\"btns\"><button class=\"b\" id=\"scan\">Chercher tout seul</button><button class=\"b\" id=\"saveIp\">Enregistrer</button></div>\n  <div id=\"found\"></div>\n  <label for=\"pin\">Code affiché sur la télé</label>\n  <div class=\"btns\" style=\"margin-top:0\"><button class=\"b main\" id=\"showPin\">Afficher le code sur la télé</button></div>\n  <input id=\"pin\" inputmode=\"numeric\" maxlength=\"4\" placeholder=\"····\" autocomplete=\"one-time-code\" style=\"margin-top:10px\">\n  <div class=\"btns\"><button class=\"b main\" id=\"verify\">Valider le code</button><button class=\"b\" id=\"close1\">Fermer</button></div>\n  <div id=\"msg\" role=\"status\"></div>\n  <small>L'adresse est dans le Fire TV : Paramètres, Mon Fire TV, À propos, Réseau. Le volume reste sur la vraie télécommande : le Fire TV ne le partage pas sur le réseau.</small>\n</dialog>\n\n<dialog id=\"type\">\n  <h3>Écrire sur la télé</h3>\n  <p>Ouvre d'abord une barre de recherche sur la télé, puis tape ici.</p>\n  <input id=\"txt\" placeholder=\"Nom d'un film, d'une série…\" autocomplete=\"off\" enterkeyhint=\"send\">\n  <div class=\"btns\"><button class=\"b main\" id=\"sendTxt\">Envoyer</button><button class=\"b\" id=\"close2\">Fermer</button></div>\n</dialog>\n\n<script>\n{\nconst $ = id => document.getElementById(id);\nconst APPS = [\n  {n:'prime video', bg:'#1a73e8', fg:'#fff', pk:['com.amazon.avod','com.amazon.cloud9','com.amazon.firebat']},\n  {n:'NETFLIX', bg:'#f4f4f4', fg:'#e50914', pk:['com.netflix.ninja']},\n  {n:'Disney+', bg:'#0e4d5c', fg:'#fff', pk:['com.disney.disneyplus']},\n  {n:'YouTube', bg:'#e62117', fg:'#fff', pk:['com.amazon.firetv.youtube']}\n];\nconst LABEL = {dpad_up:'Haut',dpad_down:'Bas',dpad_left:'Gauche',dpad_right:'Droite',select:'OK',home:'Accueil',back:'Retour',menu:'Menu',play:'Lecture / pause',forward:'Avance rapide',rew:'Retour rapide'};\n\n$('apps').innerHTML = APPS.map((a,i)=>`<button data-a=\"${i}\" style=\"background:${a.bg};color:${a.fg}\">${a.n}</button>`).join('');\nconst tiles = ['#e0475b','#f5a623','#3ddc97','#35c8ff','#8f7bff','#ff8fab','#5ad1c9','#ffd166','#4f8cff','#c77dff'];\n$('r0').innerHTML = tiles.slice(0,5).map(c=>`<span style=\"background:${c}55\"></span>`).join('');\n$('r1').innerHTML = tiles.slice(5).map(c=>`<span style=\"background:${c}55\"></span>`).join('');\n\n/* ---------- pont avec Scriptable (vraie commande) ou démo ---------- */\nlet native = false, state = {ip:'', paired:false};\nconst br = {q:[], wait:null, pend:{}, id:0};\nconst flush = () => { if (br.wait && br.q.length) { const w = br.wait; br.wait = null; w(JSON.stringify(br.q.splice(0))); } };\nwindow.__wait = (cb, replies) => {\n  (replies||[]).forEach(r => { const p = br.pend[r.id]; if (p) { delete br.pend[r.id]; p(r); } });\n  br.wait = cb; flush();\n  setTimeout(() => { if (br.wait === cb) { br.wait = null; cb('[]'); } }, 300);\n};\nwindow.__init = s => { native = true; state = s; status(); if (!s.paired) openSetup(); };\nconst call = (type, data={}) => new Promise(res => {\n  if (!native) return res({ok:true, demo:true});\n  const id = ++br.id; br.pend[id] = res; br.q.push({id,type,data}); flush();\n});\n\nfunction status(txt, cls) {\n  const st = $('st');\n  if (!txt) {\n    if (!native) { txt = 'Démo, rien n\\'est envoyé'; cls = 'demo'; }\n    else if (!state.paired) { txt = 'Pas encore relié'; cls = 'bad'; }\n    else { txt = 'Fire TV ' + state.ip; cls = 'ok'; }\n  }\n  st.className = cls; st.lastChild.textContent = txt;\n}\nstatus();\n\n/* ---------- la télé dessinée ---------- */\nlet focus = 0, tvOn = true, tt;\nconst show = () => document.querySelectorAll('.row span').forEach((s,i)=>s.classList.toggle('f', i===focus));\nshow();\nfunction toast(t) { const e = $('toast'); e.textContent = t; e.classList.add('v'); clearTimeout(tt); tt = setTimeout(()=>e.classList.remove('v'), 900); }\nfunction splash(a) { const s = $('splash'); s.textContent = a ? a.n : ''; s.style.background = a ? a.bg : ''; s.style.color = a ? a.fg : ''; s.classList.toggle('v', !!a); }\nfunction mirror(k) {\n  if (!tvOn && k !== 'wake') return;\n  if (k==='dpad_right' && focus%5<4) focus++;\n  if (k==='dpad_left' && focus%5>0) focus--;\n  if (k==='dpad_down' && focus<5) focus+=5;\n  if (k==='dpad_up' && focus>=5) focus-=5;\n  if (k==='home' || k==='back') splash(null);\n  show(); toast(LABEL[k] || k);\n}\n\n/* ---------- envoi ---------- */\nasync function send(type, data, k) {\n  mirror(k);\n  const r = await call(type, data);\n  if (!r.ok) {\n    status(r.auth ? 'Code expiré, relie à nouveau' : (r.err || 'Fire TV injoignable'), 'bad');\n    if (r.auth) { state.paired = false; openSetup(); }\n  } else if (native) status();\n  return r;\n}\nconst key = k => send('key', {action:k}, k);\nconst media = m => send('media', {action:m}, m==='back'?'rew':m);\n\n/* touches simples */\ndocument.querySelectorAll('[data-k]').forEach(b => {\n  if (b.closest('#pad')) return;\n  b.addEventListener('click', () => key(b.dataset.k));\n});\ndocument.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => media(b.dataset.m)));\n$('apps').addEventListener('click', e => {\n  const b = e.target.closest('button'); if (!b) return;\n  const a = APPS[b.dataset.a]; splash(a); toast(a.n);\n  send('app', {pk:a.pk}, '');\n});\n\n/* pavé : appui maintenu = répétition */\nconst pad = $('pad');\npad.querySelectorAll('[data-k]').forEach(b => {\n  let t1, t2;\n  const stop = () => { clearTimeout(t1); clearInterval(t2); b.classList.remove('p'); };\n  b.addEventListener('pointerdown', e => {\n    if (pad.classList.contains('touch')) return;\n    e.preventDefault(); b.classList.add('p'); key(b.dataset.k);\n    if (b.dataset.k !== 'select') t1 = setTimeout(() => t2 = setInterval(() => key(b.dataset.k), 160), 420);\n  });\n  ['pointerup','pointerleave','pointercancel'].forEach(ev => b.addEventListener(ev, stop));\n  b.addEventListener('keydown', e => { if (e.key==='Enter'||e.key===' ') { e.preventDefault(); key(b.dataset.k); } });\n});\n\n/* mode glisser */\nlet sx, sy, moved, hold;\nconst dot = $('dot');\npad.addEventListener('pointerdown', e => {\n  if (!pad.classList.contains('touch')) return;\n  pad.setPointerCapture(e.pointerId); sx = e.clientX; sy = e.clientY; moved = false;\n  const r = pad.getBoundingClientRect(); dot.style.left = (e.clientX-r.left)+'px'; dot.style.top = (e.clientY-r.top)+'px'; dot.style.opacity = 1;\n});\npad.addEventListener('pointermove', e => {\n  if (!pad.classList.contains('touch') || sx == null) return;\n  const r = pad.getBoundingClientRect(); dot.style.left = (e.clientX-r.left)+'px'; dot.style.top = (e.clientY-r.top)+'px';\n  const dx = e.clientX - sx, dy = e.clientY - sy;\n  if (Math.hypot(dx,dy) > 34) {\n    moved = true;\n    key(Math.abs(dx) > Math.abs(dy) ? (dx>0?'dpad_right':'dpad_left') : (dy>0?'dpad_down':'dpad_up'));\n    sx = e.clientX; sy = e.clientY;\n  }\n});\npad.addEventListener('pointerup', () => {\n  if (!pad.classList.contains('touch') || sx == null) return;\n  if (!moved) key('select');\n  sx = null; dot.style.opacity = 0;\n});\nconst mode = t => { pad.classList.toggle('touch', t); $('mTouch').setAttribute('aria-pressed', t); $('mArrows').setAttribute('aria-pressed', !t); try{localStorage.tvMode = t?'t':'a'}catch(e){} };\n$('mArrows').onclick = () => mode(false);\n$('mTouch').onclick = () => mode(true);\ntry { if (localStorage.tvMode === 't') mode(true); } catch(e) {}\n\n/* marche / veille */\n$('pw').onclick = async () => {\n  tvOn = !tvOn;\n  $('pw').classList.toggle('on', tvOn); $('scr').classList.toggle('on', tvOn); if (!tvOn) splash(null);\n  await send(tvOn ? 'wake' : 'sleep', {}, tvOn ? 'wake' : '');\n  if (tvOn) toast('Réveil');\n};\n\n/* écrire */\n$('kbd').onclick = () => { $('type').showModal(); $('txt').focus(); };\nconst sendText = async () => { const t = $('txt').value.trim(); if (!t) return; await send('text', {text:t}, ''); toast('« ' + t + ' »'); $('txt').value=''; $('type').close(); };\n$('sendTxt').onclick = sendText;\n$('txt').addEventListener('keydown', e => { if (e.key==='Enter') sendText(); });\n$('close2').onclick = () => $('type').close();\n\n/* réglages et appairage */\nconst msg = (t, c='') => { $('msg').textContent = t; $('msg').className = c; };\nfunction openSetup() { $('ip').value = state.ip || ''; msg(native ? '' : 'Démo : dans l\\'appli Scriptable, ces boutons parlent vraiment au Fire TV.'); if (!$('setup').open) $('setup').showModal(); }\n$('gear').onclick = openSetup;\n$('close1').onclick = () => $('setup').close();\n$('saveIp').onclick = async () => { state.ip = $('ip').value.trim(); await call('setIp', {ip:state.ip}); msg('Adresse enregistrée', 'ok'); status(); };\n$('scan').onclick = async () => {\n  msg('Je cherche sur la Livebox… (10 s environ)');\n  const r = await call('scan', {});\n  const list = r.found || (r.demo ? ['192.168.1.23'] : []);\n  $('found').innerHTML = '';\n  list.forEach(ip => { const b = document.createElement('button'); b.textContent = ip; b.onclick = () => { $('ip').value = ip; $('saveIp').click(); }; $('found').append(b); });\n  msg(list.length ? 'Touche l\\'adresse trouvée' : 'Rien trouvé : allume le Fire TV, ou tape l\\'adresse', list.length ? 'ok' : 'bad');\n};\n$('showPin').onclick = async () => {\n  state.ip = $('ip').value.trim() || state.ip;\n  if (!state.ip && native) return msg('Mets d\\'abord l\\'adresse', 'bad');\n  msg('Regarde la télé…');\n  const r = await call('pinShow', {ip:state.ip});\n  r.ok ? (msg('Un code à 4 chiffres est sur la télé', 'ok'), $('pin').focus()) : msg(r.err || 'Le Fire TV ne répond pas', 'bad');\n};\n$('verify').onclick = async () => {\n  const pin = $('pin').value.trim();\n  if (!/^\\d{4}$/.test(pin)) return msg('Le code fait 4 chiffres', 'bad');\n  const r = await call('pinVerify', {pin});\n  if (r.ok) { state.paired = true; status(); msg('C\\'est relié !', 'ok'); setTimeout(() => $('setup').close(), 700); $('pin').value=''; }\n  else msg(r.err || 'Code refusé, redemande un code', 'bad');\n};\n}\n</script>\n</body>\n</html>\n";
  const wv = new WebView();
  await wv.loadHTML(HTML);
  await wv.evaluateJavaScript(`__init(${JSON.stringify({ ip: IP, paired: !!(IP && TOKEN) })})`);
  let open = true;
  wv.present(true).then(() => { open = false; Script.complete(); });
  let replies = [];
  while (open) {
    const out = replies.splice(0);
    let raw;
    try { raw = await wv.evaluateJavaScript(`__wait(completion, ${JSON.stringify(out)})`, true); }
    catch (e) { break; }
    for (const m of JSON.parse(raw || "[]")) {
      handle(m).then(r => replies.push(Object.assign({ id: m.id }, r)))
               .catch(e => replies.push({ id: m.id, ok: false, err: String(e.message || e) }));
    }
  }
}
