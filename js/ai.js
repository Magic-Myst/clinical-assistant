// Comunicación con el Cloudflare Worker (que guarda las claves de Groq/OpenRouter)
// y descarga de datos de PubMed/ClinicalTrials con respaldo por el Worker.

const sleep = ms => new Promise(r => setTimeout(r, ms));

export function createClient(getSettings) {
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
    if (kind === "ncbi" && base()) {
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
  async function chat({ system, user, json = false, maxTokens = 2500, partial = "", task = "main", images = [], avoid = "" }, onWait = () => {}) {
    if (!base()) throw new Error("La IA no está configurada.");
    const userContent = images.length
      ? [{ type: "text", text: user }, ...images.map(url => ({ type: "image_url", image_url: { url } }))] : user;
    const messages = [{ role: "system", content: system }, { role: "user", content: userContent }];
    if (partial) messages.push({ role: "assistant", content: partial },
      { role: "user", content: "Tu respuesta se cortó. Continúa EXACTAMENTE desde donde quedó, sin repetir nada de lo anterior y sin encabezado introductorio. Termina todas las secciones que falten." });
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await timed(`${base()}/api/chat`, {
        method: "POST", headers: headers(),
        body: JSON.stringify({ messages, json, max_tokens: maxTokens, task, ...(avoid ? { avoid } : {}) }),
      }, 240000); // los modelos que razonan pueden tardar
      if (r.status === 401) throw Object.assign(new Error("El código de acceso no es válido. Abra de nuevo su enlace personal."), { code: 401 });
      const data = await r.json().catch(() => ({}));
      if (r.ok && data.content) return data;
      if (r.status === 429 && attempt < 2) {
        const secs = Math.min(65, Math.max(5, Math.ceil(+data.retry_after || 20)));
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
        content = content.replace(/\s*\**\s*$/, "") + (/\n$/.test(content) ? "" : "\n") + more.content.trimStart();
      } catch { break; }
    }
    return { ...first, content, truncated: !!endMarker && !content.includes(endMarker) };
  }

  async function health() {
    if (!base()) return { ok: false, reason: "sin-worker" };
    try {
      const r = await timed(`${base()}/api/health`, { headers: headers() }, 10000);
      if (r.status === 401) return { ok: false, reason: "codigo" };
      return { ok: r.ok, ...(await r.json()) };
    } catch { return { ok: false, reason: "sin-conexion" }; }
  }

  return { getText, chat, complete, health, hasAI: () => !!base() };
}

// Extrae un objeto JSON aunque el modelo lo envuelva en texto o en ```json.
export function parseJSONLoose(text) {
  const t = String(text).replace(/```(?:json)?/gi, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("La IA no devolvió el formato esperado.");
  return JSON.parse(t.slice(a, b + 1));
}
