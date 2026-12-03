// Comunicación con el Cloudflare Worker (que guarda las claves de Groq/OpenRouter)
// y descarga de datos de PubMed/ClinicalTrials con respaldo por el Worker.

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- Memoria de respuestas (ahorra consultas sin cambiar el razonamiento) ----------
// Una consulta IDÉNTICA (mismo paso, mismas instrucciones, mismo texto, mismas imágenes, mismo modelo a evitar)
// devuelve la misma respuesta guardada durante 24 h. Solo se guardan respuestas exitosas: si un paso falló,
// al volver a analizar se repite únicamente ese paso. Cualquier cambio en el caso cambia la llave y se consulta de nuevo.
const CACHE_PREFIX = "ac-ia:", CACHE_TTL = 24 * 3600e3, CACHE_MAX = 400;
async function cacheKey(obj) {
  const data = new TextEncoder().encode(JSON.stringify(obj));
  const h = await crypto.subtle.digest("SHA-256", data);
  return CACHE_PREFIX + [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("");
}
export function createMemory(store = (typeof localStorage !== "undefined" ? localStorage : null)) {
  const ok = () => { try { return !!store; } catch { return false; } };
  return {
    get(k) { if (!ok()) return null; try { const v = JSON.parse(store.getItem(k)); if (v && Date.now() - v.t < CACHE_TTL) return v.d; store.removeItem(k); } catch { /* sin memoria */ } return null; },
    set(k, d) {
      if (!ok()) return;
      const put = () => store.setItem(k, JSON.stringify({ t: Date.now(), d }));
      try { put(); } catch { this.prune(CACHE_MAX / 2); try { put(); } catch { /* sin espacio: no se guarda */ } }
      if (Math.random() < 0.05) this.prune(CACHE_MAX);
    },
    keys() { const out = []; try { for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && k.startsWith(CACHE_PREFIX)) out.push(k); } } catch { /* */ } return out; },
    prune(max) {
      const items = this.keys().map(k => { try { return [k, JSON.parse(store.getItem(k)).t || 0]; } catch { return [k, 0]; } }).sort((a, b) => b[1] - a[1]);
      for (const [k, t] of items.slice(max)) store.removeItem(k);
      for (const [k, t] of items) if (Date.now() - t > CACHE_TTL) store.removeItem(k);
    },
    clear() { for (const k of this.keys()) store.removeItem(k); },
    count() { return this.keys().length; },
  };
}

export function createClient(getSettings, memory = createMemory()) {
  const stats = { calls: 0, cached: 0 };
  const base = () => (getSettings().WORKER_URL || "").replace(/\/+$/, "");
  const headers = () => ({ "Content-Type": "application/json", "X-Access-Code": getSettings().ACCESS_CODE || "" });

  async function timed(url, opts = {}, ms = 20000) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
    try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
  }

  async function viaProxy(url) {
    if (!base()) throw new Error("Sin Worker configurado");
    const r = await timed(`${base()}/api/proxy?url=${encodeURIComponent(url)}`, { headers: headers() }, 30000);
    if (r.status === 401) throw new Error("El código de acceso no es válido.");
    if (!r.ok) throw new Error(`Proxy ${r.status}`);
    return r.text();
  }

  // NCBI: si hay Worker, va primero por él (usa la clave de NCBI y evita el límite de 3 consultas/seg).
  async function getText(url, kind) {
    if ((kind === "ncbi" || kind === "cima") && base()) { // CIMA no permite llamadas directas desde el navegador
      try { return await viaProxy(url); } catch (e) { if (/acceso/.test(e.message)) throw e; }
    }
    try {
      const r = await timed(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (base()) return viaProxy(url);
      throw new Error(`No se pudo consultar ${new URL(url).hostname} (${e.message})`);
    }
  }

  // Llamada a la IA. Si el plan gratuito está saturado, espera lo que pida el proveedor y reintenta.
  async function chat({ system, user, json = false, maxTokens = 2500, partial = "", task = "main", images = [], avoid = "", accept = null, deadline = 0 }, onWait = () => {}) {
    if (!base()) throw new Error("La IA no está configurada.");
    const userContent = images.length
      ? [{ type: "text", text: user }, ...images.map(url => ({ type: "image_url", image_url: { url } }))] : user;
    const messages = [{ role: "system", content: system }, { role: "user", content: userContent }];
    if (partial) messages.push({ role: "assistant", content: partial },
      { role: "user", content: "Tu respuesta se cortó. Continúa EXACTAMENTE desde donde quedó, sin repetir nada de lo anterior y sin encabezado introductorio. Termina todas las secciones que falten." });
    const key = getSettings().NO_CACHE ? null : await cacheKey({ v: 1, task, system, user, partial, json, maxTokens, avoid, images });
    const hit = key && memory.get(key);
    if (hit) { stats.cached++; return { ...hit, fromCache: true }; }
    stats.calls++;
    // deadline: hora límite (ms). Pasada esa hora la consulta se abandona: vale más entregar a tiempo que esperar sin fin.
    const left = () => deadline ? deadline - Date.now() : Infinity;
    const late = () => Object.assign(new Error("El modelo no respondió dentro del tiempo límite."), { code: "tiempo" });
    for (let attempt = 0; attempt < 3; attempt++) {
      if (left() < 5000) throw late();
      let r;
      try { r = await timed(`${base()}/api/chat`, {
        method: "POST", headers: headers(),
        body: JSON.stringify({ messages, json, max_tokens: maxTokens, task, ...(avoid ? { avoid } : {}) }),
      }, Math.min(240000, left())); // los modelos que razonan pueden tardar
      } catch (e) { if (e.name === "AbortError" && deadline) throw late(); throw e; }
      if (r.status === 401) throw Object.assign(new Error("El código de acceso no es válido. Abra de nuevo su enlace personal."), { code: 401 });
      const data = await r.json().catch(() => ({}));
      // Solo se guarda en memoria una respuesta utilizable: JSON que se puede leer y, si el paso lo pide, completa.
      const usable = c => { try { if (json) parseJSONLoose(c); return !accept || accept(c); } catch { return false; } };
      if (r.ok && data.content) { if (key && usable(data.content)) memory.set(key, { content: data.content, model: data.model, provider: data.provider, finish_reason: data.finish_reason, task: data.task }); return data; }
      if (r.status === 429 && attempt < 2) {
        const secs = Math.min(65, Math.max(5, Math.ceil(+data.retry_after || 20)));
        if ((secs + 15) * 1000 > left()) throw late();
        for (let s = secs; s > 0; s--) { onWait(s); await sleep(1000); }
        onWait(0); continue;
      }
      throw new Error((data.error || `Error del servicio de IA (${r.status})`) + (data.details?.length ? " Detalle: " + data.details.join(" | ").slice(0, 300) : ""));
    }
    throw new Error("El servicio gratuito de IA está saturado. Intente de nuevo en unos minutos.");
  }

  // Igual que chat(), pero si la respuesta llega cortada (falta la sección final "endMarker")
  // pide hasta 2 continuaciones y las une.
  async function complete(opts, endMarker, onWait = () => {}, onContinue = () => {}) {
    const first = await chat(opts, onWait);
    let content = first.content;
    for (let i = 0; i < 2 && endMarker && !content.includes(endMarker); i++) {
      onContinue(i + 1);
      try {
        const more = await chat({ ...opts, partial: content.slice(-6000) }, onWait);
        content = joinContinuation(content, more.content);
      } catch { break; }
    }
    return { ...first, content, truncated: !!endMarker && !content.includes(endMarker) };
  }

  async function health(probe = false) {
    if (!base()) return { ok: false, reason: "sin-worker" };
    try {
      const r = await timed(`${base()}/api/health${probe ? "?probe=1" : ""}`, { headers: headers() }, probe ? 60000 : 10000);
      if (r.status === 401) return { ok: false, reason: "codigo" };
      return { ok: r.ok, ...(await r.json()) };
    } catch { return { ok: false, reason: "sin-conexion" }; }
  }

  async function cimaSearch(seccion, texto) {
    if (!base()) throw new Error("Sin Worker configurado");
    const r = await timed(`${base()}/api/cima-buscar?seccion=${encodeURIComponent(seccion)}&texto=${encodeURIComponent(texto)}`, { headers: headers() }, 30000);
    if (r.status === 404) throw new Error("El Worker tiene una versión anterior: actualícelo para buscar por indicación.");
    if (!r.ok) throw new Error(`CIMA ${r.status}`);
    return r.text();
  }

  async function usage() {
    if (!base()) return { ok: false, reason: "sin-worker" };
    try {
      const r = await timed(`${base()}/api/usage`, { headers: headers() }, 10000);
      if (r.status === 404) return { ok: false, reason: "version" };
      return { ok: r.ok, ...(await r.json()) };
    } catch { return { ok: false, reason: "sin-conexion" }; }
  }

  return { stats, memory, getText, chat, complete, health, usage, cimaSearch, hasAI: () => !!base() };
}

// Une una respuesta cortada con su continuación. Si la continuación reinicia algo que ya estaba (un encabezado
// de tabla o de sección), se corta el original en ese punto para no duplicarlo; la última línea a medias se descarta.
export function joinContinuation(content, more) {
  const norm = l => l.replace(/[*_`\s]+/g, " ").trim().toLowerCase();
  const a = content.replace(/\s+$/, "").split("\n"), b = more.replace(/^\s+/, "").split("\n");
  const firstB = b.findIndex(l => norm(l).length >= 6 && !/^[|\-\s:]+$/.test(l)); // un separador de tabla no identifica nada
  if (firstB !== -1) {
    const key = norm(b[firstB]);
    for (let k = a.length - 1; k >= Math.max(0, a.length - 60); k--) {
      if (norm(a[k]) === key) return [...a.slice(0, k), ...b.slice(firstB)].join("\n");
    }
  }
  if (a.length && !/[.:|)\]]\s*$/.test(a[a.length - 1]) && /^\s*[|#-]/.test(b[firstB] || "")) a.pop(); // fila o frase cortada a la mitad
  return a.join("\n") + "\n" + b.join("\n");
}

// Extrae un objeto JSON aunque el modelo lo envuelva en texto o en ```json.
export function parseJSONLoose(text) {
  const t = String(text).replace(/```(?:json)?/gi, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0) throw new Error("La IA no devolvió el formato esperado.");
  if (b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* se intenta reparar abajo */ } }
  const fixed = repairJSON(t.slice(a));
  if (fixed) return fixed;
  throw new Error("La IA no devolvió el formato esperado.");
}

// Repara un JSON cortado por falta de espacio: descarta el último elemento incompleto y cierra lo abierto.
export function repairJSON(t) {
  let inStr = false, esc = false; const stack = []; let lastSafe = -1;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") stack.push(c);
    else if (c === "}" || c === "]") { stack.pop(); if (!stack.length) { try { return JSON.parse(t.slice(0, i + 1)); } catch { return null; } } }
    if (!inStr && (c === "," || c === "{" || c === "[")) lastSafe = i;
  }
  // Cortado: volver al último punto seguro (antes de una coma o justo después de una apertura) y cerrar.
  for (let cut = lastSafe; cut > 0; cut = t.lastIndexOf(",", cut - 1)) {
    let head = t.slice(0, t[cut] === "," ? cut : cut + 1);
    const st = []; let s2 = false, e2 = false;
    for (const c of head) { if (s2) { if (e2) e2 = false; else if (c === "\\") e2 = true; else if (c === '"') s2 = false; continue; }
      if (c === '"') s2 = true; else if (c === "{" || c === "[") st.push(c); else if (c === "}" || c === "]") st.pop(); }
    if (s2) continue;
    head = head.replace(/,\s*$/, "").replace(/:\s*$/, ": null");
    const close = st.reverse().map(c => c === "{" ? "}" : "]").join("");
    try { return JSON.parse(head + close); } catch { /* probar un punto anterior */ }
  }
  return null;
}
