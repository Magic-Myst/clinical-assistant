// Cloudflare Worker del Asistente Clínico.
// - Guarda las claves de IA (nunca llegan al navegador ni a GitHub).
// - Pide un código de acceso para que nadie más gaste tu cuota gratuita.
// - Prueba proveedores en orden (Groq → OpenRouter) y pasa al siguiente si uno está saturado.
// - Sirve de puente hacia PubMed / ClinicalTrials.gov / Europe PMC.
// No guarda ni registra el contenido de las consultas.
//
// Variables (Cloudflare → tu Worker → Settings → Variables and Secrets):
//   ACCESS_CODE         (secreto, obligatorio) código que escribirá tu suegro en la página
//   GROQ_API_KEY        (secreto) clave de https://console.groq.com
//   OPENROUTER_API_KEY  (secreto, opcional) clave de https://openrouter.ai — respaldo
//   NCBI_API_KEY        (secreto, opcional) clave gratuita de NCBI: sube el límite de PubMed
//   ALLOWED_ORIGIN      (texto, recomendado) ej. https://tu-usuario.github.io
//   PROVIDERS           (texto, opcional) JSON para cambiar modelos sin tocar el código

const DEFAULT_PROVIDERS = [
  { name: "groq", url: "https://api.groq.com/openai/v1/chat/completions", key: "GROQ_API_KEY",
    model: "openai/gpt-oss-120b", extra: { reasoning_effort: "low" } },
  { name: "openrouter", url: "https://openrouter.ai/api/v1/chat/completions", key: "OPENROUTER_API_KEY",
    model: "openrouter/free", extra: {} },
];

const PROXY_HOSTS = new Set(["eutils.ncbi.nlm.nih.gov", "clinicaltrials.gov", "www.ebi.ac.uk"]);
const MAX_INPUT_CHARS = 40000;   // ~10k tokens: protege la cuota gratuita
const MAX_OUTPUT_TOKENS = 4000;

function corsHeaders(req, env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGIN || "").split(",").map(s => s.trim().replace(/\/+$/, "")).filter(Boolean);
  const ok = !allowed.length || allowed.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? (origin || "*") : allowed[0],
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Access-Code",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(data, status, cors) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors } });
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// "7.66s", "2m59.5s", "1h2m" o "30" → segundos
export function parseWait(v) {
  if (!v) return null;
  if (/^\d+(\.\d+)?$/.test(v)) return +v;
  let s = 0; const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g; let m;
  while ((m = re.exec(v))) s += +m[1] * ({ h: 3600, m: 60, s: 1, ms: 0.001 })[m[2]];
  return s || null;
}

function providers(env) {
  let list = DEFAULT_PROVIDERS;
  if (env.PROVIDERS) { try { list = JSON.parse(env.PROVIDERS); } catch { /* se usan los predeterminados */ } }
  return list.filter(p => env[p.key]);
}

async function callProvider(p, env, body) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 90000);
  try {
    const r = await fetch(p.url, {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${env[p.key]}`,
        "HTTP-Referer": env.ALLOWED_ORIGIN || "https://github.io", "X-Title": "Asistente Clinico" },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    let data = {}; try { data = JSON.parse(text); } catch { /* respuesta no JSON */ }
    const wait = parseWait(r.headers.get("retry-after")) ?? parseWait(r.headers.get("x-ratelimit-reset-tokens")) ?? parseWait(r.headers.get("x-ratelimit-reset-requests"));
    return { status: r.status, data, wait };
  } catch (e) {
    return { status: 599, data: { error: { message: String(e) } }, wait: null };
  } finally { clearTimeout(t); }
}

async function handleChat(req, env, cors) {
  let input; try { input = await req.json(); } catch { return json({ error: "Solicitud inválida" }, 400, cors); }
  const messages = Array.isArray(input.messages) ? input.messages.slice(0, 6)
    .filter(m => ["system", "user", "assistant"].includes(m.role) && typeof m.content === "string") : [];
  if (!messages.length) return json({ error: "Sin mensajes" }, 400, cors);
  const size = messages.reduce((s, m) => s + m.content.length, 0);
  if (size > MAX_INPUT_CHARS) return json({ error: "El texto es demasiado largo para el plan gratuito. Resuma el caso." }, 413, cors);
  const maxTokens = Math.min(MAX_OUTPUT_TOKENS, Math.max(200, +input.max_tokens || 2500));

  const list = providers(env);
  if (!list.length) return json({ error: "El Worker no tiene ninguna clave de IA configurada (GROQ_API_KEY u OPENROUTER_API_KEY)." }, 500, cors);

  let minWait = null; const errors = [];
  for (const p of list) {
    const body = { model: p.model, messages, max_tokens: maxTokens, temperature: 0.2, ...(p.extra || {}) };
    if (input.json) body.response_format = { type: "json_object" };
    let r = await callProvider(p, env, body);
    if (r.status === 400 && body.response_format) { // algunos modelos no aceptan modo JSON
      delete body.response_format; r = await callProvider(p, env, body);
    }
    const content = r.data?.choices?.[0]?.message?.content;
    if (r.status === 200 && content && content.trim()) {
      return json({ content, provider: p.name, model: r.data.model || p.model, usage: r.data.usage || null }, 200, cors);
    }
    if (r.status === 429 && r.wait != null) minWait = minWait == null ? r.wait : Math.min(minWait, r.wait);
    errors.push(`${p.name}: ${r.status}${r.data?.error?.message ? " " + String(r.data.error.message).slice(0, 120) : ""}`);
  }
  if (minWait != null || errors.every(e => / 429/.test(e))) {
    return json({ error: "Límite gratuito alcanzado por ahora.", retry_after: Math.ceil(minWait ?? 30), details: errors }, 429, cors);
  }
  return json({ error: "Ningún proveedor de IA respondió.", details: errors }, 502, cors);
}

async function handleProxy(req, env, cors) {
  const target = new URL(req.url).searchParams.get("url") || "";
  let u; try { u = new URL(target); } catch { return json({ error: "URL inválida" }, 400, cors); }
  if (u.protocol !== "https:" || !PROXY_HOSTS.has(u.hostname)) return json({ error: "Destino no permitido" }, 403, cors);
  if (u.hostname === "eutils.ncbi.nlm.nih.gov") {
    u.searchParams.set("tool", "asistente-clinico");
    if (env.NCBI_API_KEY) u.searchParams.set("api_key", env.NCBI_API_KEY);
  }
  const r = await fetch(u.toString(), { headers: { "Accept": "application/json, text/xml, */*" }, cf: { cacheTtl: 3600, cacheEverything: true } });
  return new Response(r.body, { status: r.status, headers: { "Content-Type": r.headers.get("Content-Type") || "text/plain", ...cors } });
}

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const path = new URL(req.url).pathname;
    if (!env.ACCESS_CODE) return json({ error: "Falta configurar ACCESS_CODE en el Worker." }, 500, cors);
    if (!safeEqual(req.headers.get("X-Access-Code") || "", env.ACCESS_CODE)) return json({ error: "Código de acceso incorrecto" }, 401, cors);

    if (path === "/api/health") {
      return json({ ok: true, providers: providers(env).map(p => `${p.name} (${p.model})`), ncbi_key: !!env.NCBI_API_KEY }, 200, cors);
    }
    if (path === "/api/chat" && req.method === "POST") return handleChat(req, env, cors);
    if (path === "/api/proxy" && req.method === "GET") return handleProxy(req, env, cors);
    return json({ error: "No encontrado" }, 404, cors);
  },
};
