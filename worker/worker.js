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
//   PROVIDERS           (texto, opcional) JSON {"main":[...],"verify":[...],"vision_a":[...],"vision_b":[...]}
//                       para cambiar modelos sin tocar el código

// Proveedores por tarea. Cada lista se prueba en orden; si uno está saturado pasa al siguiente.
//   main    → redacta el análisis      verify, council_b, council_c → consejo de revisores de otras familias
//   vision_a / vision_b → dos lectores independientes de imágenes
const GROQ = "https://api.groq.com/openai/v1/chat/completions";
const OR = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_PROVIDERS = {
  main: [
    { name: "groq", url: GROQ, key: "GROQ_API_KEY", model: "openai/gpt-oss-120b", extra: { reasoning_effort: "low" } },
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "openrouter/free", extra: {} },
  ],
  verify: [
    { name: "groq", url: GROQ, key: "GROQ_API_KEY", model: "qwen/qwen3.8-27b", extra: {} },
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "openrouter/free", extra: {} },
  ],
  // Consejo de revisores: familias distintas del redactor (GPT-OSS). Si un modelo gratuito desaparece,
  // la lista pasa al siguiente; openrouter/free elige un modelo gratuito disponible.
  council_b: [
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "deepseek/deepseek-chat-v3:free", extra: {} },
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "deepseek/deepseek-r1:free", extra: {} },
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "openrouter/free", extra: {} },
  ],
  council_c: [
    { name: "groq", url: GROQ, key: "GROQ_API_KEY", model: "llama-3.3-70b-versatile", extra: {} },
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "meta-llama/llama-3.3-70b-instruct:free", extra: {} },
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "google/gemma-3-27b-it:free", extra: {} },
  ],
  council_d: [
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "z-ai/glm-4.7-flash:free", extra: {} },
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "mistralai/mistral-small-3.2-24b-instruct:free", extra: {} },
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "openrouter/free", extra: {} },
  ],
  vision_a: [
    { name: "groq", url: GROQ, key: "GROQ_API_KEY", model: "qwen/qwen3.8-27b", extra: {} },
    { name: "groq", url: GROQ, key: "GROQ_API_KEY", model: "meta-models/muse-spark-open", extra: {} },
  ],
  vision_b: [
    { name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "openrouter/free", extra: {} },
    { name: "groq", url: GROQ, key: "GROQ_API_KEY", model: "meta-models/muse-spark-open", extra: {} },
  ],
};
function allProviders(env) {
  if (!env.PROVIDERS) return DEFAULT_PROVIDERS;
  try { const p = JSON.parse(env.PROVIDERS); return Array.isArray(p) ? { ...DEFAULT_PROVIDERS, main: p } : { ...DEFAULT_PROVIDERS, ...p }; }
  catch { return DEFAULT_PROVIDERS; }
}
// Tareas válidas: las predeterminadas más cualquiera que se agregue en la variable PROVIDERS (p. ej. "council_e").
const tasksOf = env => Object.keys(allProviders(env)).filter(t => /^[a-z_]{3,20}$/.test(t));
const MAX_IMAGE_CHARS = 1_800_000; // ~1.3 MB por imagen (la página las reduce antes de enviarlas)

const PROXY_HOSTS = new Set(["eutils.ncbi.nlm.nih.gov", "clinicaltrials.gov", "www.ebi.ac.uk", "api.fda.gov", "clinicaltables.nlm.nih.gov", "api-v3.monarchinitiative.org", "wsearch.nlm.nih.gov"]);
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

function providers(env, task = "main") {
  const all = allProviders(env);
  return (all[task] || all.main).filter(p => env[p.key]);
}

// Acepta texto o partes {type:"text"} / {type:"image_url"} (formato OpenAI). Devuelve null si algo no cuadra.
function cleanContent(c, budget) {
  if (typeof c === "string") { budget.text += c.length; return c; }
  if (!Array.isArray(c) || c.length > 4) return null;
  const parts = [];
  for (const p of c) {
    if (p?.type === "text" && typeof p.text === "string") { budget.text += p.text.length; parts.push({ type: "text", text: p.text }); }
    else if (p?.type === "image_url" && typeof p.image_url?.url === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(p.image_url.url)) {
      if (p.image_url.url.length > MAX_IMAGE_CHARS || ++budget.images > 2) return null;
      parts.push({ type: "image_url", image_url: { url: p.image_url.url } });
    } else return null;
  }
  return parts;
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
  const budget = { text: 0, images: 0 };
  const messages = [];
  for (const m of (Array.isArray(input.messages) ? input.messages.slice(0, 6) : [])) {
    if (!["system", "user", "assistant"].includes(m?.role)) continue;
    const content = cleanContent(m.content, budget);
    if (content === null) return json({ error: "Imagen o mensaje no válido (máximo 2 imágenes JPG/PNG de ~1 MB)." }, 400, cors);
    messages.push({ role: m.role, content });
  }
  if (!messages.length) return json({ error: "Sin mensajes" }, 400, cors);
  if (budget.text > MAX_INPUT_CHARS) return json({ error: "El texto es demasiado largo para el plan gratuito. Resuma el caso." }, 413, cors);
  const task = tasksOf(env).includes(input.task) ? input.task : "main";
  const maxTokens = Math.min(MAX_OUTPUT_TOKENS, Math.max(200, +input.max_tokens || 2500));

  const list = providers(env, task);
  if (!list.length) return json({ error: `No hay proveedor configurado para la tarea "${task}" (revise GROQ_API_KEY / OPENROUTER_API_KEY).` }, 503, cors);

  let minWait = null; const errors = [];
  for (const p of list) {
    const body = { model: p.model, messages, max_tokens: maxTokens, temperature: 0.2, ...(p.extra || {}) };
    if (input.json) body.response_format = { type: "json_object" };
    let r = await callProvider(p, env, body);
    if (r.status === 400) { // un parámetro que este modelo no acepta (modo JSON, razonamiento…): reintento mínimo
      r = await callProvider(p, env, { model: p.model, messages, max_tokens: maxTokens, temperature: 0.2 });
    }
    const content = r.data?.choices?.[0]?.message?.content;
    if (r.status === 200 && content && content.trim()) {
      return json({ content: content.replace(/<think>[\s\S]*?<\/think>/g, "").trim(), provider: p.name, model: r.data.model || p.model,
        finish_reason: r.data.choices[0].finish_reason || null, usage: r.data.usage || null, task }, 200, cors);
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
      const byTask = Object.fromEntries(tasksOf(env).map(t => [t, providers(env, t).map(p => `${p.name} (${p.model})`)]));
      return json({ ok: true, version: "1.7", providers: byTask.main, tasks: byTask, ncbi_key: !!env.NCBI_API_KEY }, 200, cors);
    }
    if (path === "/api/chat" && req.method === "POST") return handleChat(req, env, cors);
    if (path === "/api/proxy" && req.method === "GET") return handleProxy(req, env, cors);
    return json({ error: "No encontrado" }, 404, cors);
  },
};
