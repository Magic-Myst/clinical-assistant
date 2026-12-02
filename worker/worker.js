// Cloudflare Worker del Asistente Clínico.
// - Guarda las claves de IA (nunca llegan al navegador ni a GitHub).
// - Pide un código de acceso para que nadie más gaste tu cuota gratuita.
// - Prueba proveedores en orden (Groq, Gemini, Mistral, OpenRouter, IA de Cloudflare) y pasa al siguiente si uno está saturado.
// - Sirve de puente hacia PubMed / ClinicalTrials.gov / Europe PMC.
// No guarda ni registra el contenido de las consultas.
//
// Variables (Cloudflare → tu Worker → Settings → Variables and Secrets):
//   ACCESS_CODE         (secreto, obligatorio) código que escribirá tu suegro en la página
//   GROQ_API_KEY        (secreto) clave de https://console.groq.com
//   OPENROUTER_API_KEY  (secreto, opcional) clave de https://openrouter.ai
//   GEMINI_API_KEY      (secreto, opcional) clave gratuita de https://aistudio.google.com/apikey
//   MISTRAL_API_KEY     (secreto, opcional) clave gratuita de https://console.mistral.ai
//   AI                  (enlace "Workers AI", opcional) IA incluida en Cloudflare, sin clave
//   NCBI_API_KEY        (secreto, opcional) clave gratuita de NCBI: sube el límite de PubMed
//   ALLOWED_ORIGIN      (texto, recomendado) ej. https://tu-usuario.github.io
//   PROVIDERS           (texto, opcional) JSON {"main":[...],"verify":[...],"vision_a":[...],"vision_b":[...]}
//                       para cambiar modelos sin tocar el código

// Proveedores por tarea. Cada lista se prueba en orden; si uno está saturado o falta su clave, pasa al siguiente.
//   main → redacta el análisis.   verify y council_* → consejo de revisores, uno por familia de modelos.
//   vision_a / vision_b → dos lectores independientes de imágenes.
const GROQ = "https://api.groq.com/openai/v1/chat/completions";
const OR = "https://openrouter.ai/api/v1/chat/completions";
const GEM = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MIS = "https://api.mistral.ai/v1/chat/completions";
const groq = (model, extra = {}) => ({ name: "groq", url: GROQ, key: "GROQ_API_KEY", model, extra });
const or = model => ({ name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model, extra: {} });
const gem = model => ({ name: "gemini", url: GEM, key: "GEMINI_API_KEY", model, extra: { reasoning_effort: "low" } });
const mis = model => ({ name: "mistral", url: MIS, key: "MISTRAL_API_KEY", model, extra: {} });
const cf = model => ({ name: "cloudflare", key: "AI", model, extra: {}, text: true }); // Workers AI: sin clave, 10,000 "neuronas" diarias
const CF_LLAMA = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const DEFAULT_PROVIDERS = {
  main: [groq("openai/gpt-oss-120b", { reasoning_effort: "low" }), gem("gemini-flash-latest"), mis("mistral-medium-latest"), or("openrouter/free"), cf(CF_LLAMA)],
  // Consejo: cada revisor es de una familia distinta (Qwen, Google, Meta, Mistral, DeepSeek/GLM) y tiene respaldos.
  verify: [groq("qwen/qwen3.8-27b"), or("qwen/qwen3-235b-a22b:free"), or("openrouter/free")],
  council_b: [gem("gemini-flash-latest"), gem("gemini-3-flash-preview"), gem("gemini-flash-lite-latest"), or("google/gemma-3-27b-it:free")],
  council_c: [groq("llama-3.3-70b-versatile"), cf(CF_LLAMA), or("meta-llama/llama-3.3-70b-instruct:free")],
  council_d: [mis("mistral-medium-latest"), mis("mistral-small-latest"), or("mistralai/mistral-small-3.2-24b-instruct:free")],
  council_e: [or("deepseek/deepseek-chat-v3:free"), or("z-ai/glm-4.7-flash:free"), or("deepseek/deepseek-r1:free"), or("openrouter/free")],
  vision_a: [groq("qwen/qwen3.8-27b"), mis("mistral-medium-latest"), groq("meta-models/muse-spark-open")],
  vision_b: [gem("gemini-flash-latest"), gem("gemini-3-flash-preview"), or("openrouter/free"), groq("meta-models/muse-spark-open")],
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
  if (p.name === "cloudflare") { // IA incluida en Cloudflare: se llama por el enlace, no por internet
    try {
      const out = await env.AI.run(p.model, { messages: body.messages, max_tokens: body.max_tokens, temperature: body.temperature });
      let content = out?.response ?? out?.choices?.[0]?.message?.content ?? "";
      if (typeof content !== "string") content = JSON.stringify(content);
      return { status: content ? 200 : 502, data: { model: p.model, choices: [{ message: { content }, finish_reason: out?.choices?.[0]?.finish_reason || null }], usage: out?.usage || null }, wait: null };
    } catch (e) {
      const msg = String(e?.message || e); return { status: /limit|neuron|quota|429/i.test(msg) ? 429 : 502, data: { error: { message: msg } }, wait: null };
    }
  }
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

  const list = providers(env, task).filter(p => !(p.text && budget.images)); // los de solo texto no leen imágenes
  if (!list.length) return json({ error: `No hay proveedor configurado para la tarea "${task}" (revise las claves GROQ_API_KEY, GEMINI_API_KEY, MISTRAL_API_KEY u OPENROUTER_API_KEY).` }, 503, cors);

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
      return json({ ok: true, version: "1.8", providers: byTask.main, tasks: byTask, ncbi_key: !!env.NCBI_API_KEY }, 200, cors);
    }
    if (path === "/api/chat" && req.method === "POST") return handleChat(req, env, cors);
    if (path === "/api/proxy" && req.method === "GET") return handleProxy(req, env, cors);
    return json({ error: "No encontrado" }, 404, cors);
  },
};
