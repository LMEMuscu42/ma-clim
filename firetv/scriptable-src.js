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
  const HTML = __HTML__;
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
