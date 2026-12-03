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
//   GITHUB_MODELS_TOKEN (secreto, opcional) token de GitHub con permiso "Models: read": GPT-4.1 gratis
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
// NVIDIA (build.nvidia.com): modelos abiertos grandes gratis con una clave de desarrollador (sin tarjeta).
const NV = "https://integrate.api.nvidia.com/v1/chat/completions";
// "nv:patrón" = el primer modelo del catálogo de NVIDIA cuyo nombre coincida (catálogo consultado cada 6 h).
const nvp = pattern => ({ name: "nvidia", url: NV, key: "NVIDIA_API_KEY", model: "nv:" + pattern, extra: {}, timeoutMs: 90000 });
const groq = (model, extra = {}) => ({ name: "groq", url: GROQ, key: "GROQ_API_KEY", model, extra });
const or = model => ({ name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model, extra: model === "openrouter/free" ? { reasoning: { effort: "low", max_tokens: 1500 } } : {}, minTokens: model === "openrouter/free" ? 6000 : 0 });
const gmp = pattern => ({ name: "gemini", url: GEM, key: "GEMINI_API_KEY", model: "gm:" + pattern, extra: {} });
const gem = model => ({ name: "gemini", url: GEM, key: "GEMINI_API_KEY", model, extra: { reasoning_effort: "low" } });
const mis = model => ({ name: "mistral", url: MIS, key: "MISTRAL_API_KEY", model, extra: {} });
const GHM = "https://models.github.ai/inference/chat/completions";
// GitHub Models: gratis pero con tope de ~8,000 tokens por consulta; maxChars evita gastar intentos que no caben.
const GHA = "https://models.inference.ai.azure.com/chat/completions"; // dirección anterior de GitHub Models, mismo token
const gha = (model, opts = {}) => ({ name: "github", url: GHA, key: "GITHUB_MODELS_TOKEN", model, extra: {}, maxChars: 26000, legacy: true, ...opts });
const ghm = model => ({ name: "github", url: GHM, key: "GITHUB_MODELS_TOKEN", model, extra: {}, maxChars: 26000 });
// "gh:patrón" = el primer modelo del catálogo de GitHub Models cuyo nombre coincida (catálogo consultado cada 6 h).
// minTokens: los modelos que razonan en voz alta (DeepSeek R1, MAI-DS-R1) necesitan más espacio de respuesta.
const ghp = (pattern, opts = {}) => ({ name: "github", url: GHM, key: "GITHUB_MODELS_TOKEN", model: "gh:" + pattern, extra: {}, maxChars: 26000, ...opts });
// "free:patrón" = el primer modelo GRATUITO de OpenRouter cuyo nombre coincida (la lista se consulta sola cada 6 h).
const orf = pattern => ({ name: "openrouter", url: OR, key: "OPENROUTER_API_KEY", model: "free:" + pattern, extra: { reasoning: { effort: "low", max_tokens: 1500 } }, minTokens: 6000 });
const cf = model => ({ name: "cloudflare", key: "AI", model, extra: {}, text: true }); // Workers AI: sin clave, 10,000 "neuronas" diarias
const CF_LLAMA = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const CF = { // Workers AI: modelos que respondieron en la prueba real (DeepSeek, Kimi y Nemotron se retiraron de Cloudflare el 20 de nov de 2026).
  gptoss: "@cf/openai/gpt-oss-120b", gptoss20: "@cf/openai/gpt-oss-20b", qwen: "@cf/qwen/qwen3.8-27b", gemma: "@cf/google/gemma-4-26b-a4b-it",
  glm: "@cf/zai-org/glm-4.7-flash", mistral: "@cf/mistralai/mistral-small-3.1-24b-instruct", scout: "@cf/meta/llama-4-scout-17b-16e-instruct",
};
const NVP = { // patrones del catálogo de NVIDIA (sin Nemotron: no terminó los casos complejos en las pruebas)
  deepseek: "deepseek-(v4|v3\\.2|v3\\.1|r1)", kimi: "kimi-k2", glm: "glm-?(5|4\\.7)",
  qwenBig: "qwen3[^/]*(235b|397b|480b|next-80b)|qwen3\\.5-(397|122)b",
  big: "mistral-large|llama-3\\.1-405b|llama-4-maverick|mistral-medium|magistral|minimax|step-3",
};
const DEFAULT_PROVIDERS = {
  // Redactor: Gemini Flash razonando; GPT-OSS 120B en Groq y en Workers AI; DeepSeek de NVIDIA; luego respaldos.
  main: [{ ...gem("gemini-flash-latest"), extra: { reasoning_effort: "medium" } }, groq("openai/gpt-oss-120b", { reasoning_effort: "medium" }), cf(CF.gptoss),
    nvp("deepseek-v3\\.2|deepseek-v4|deepseek-v3\\.1"), gem("gemini-flash-lite-latest"), cf(CF.glm), cf(CF_LLAMA), or("openrouter/free")],
  // Consejo: solo modelos fuertes, medidos con el examen de revisores. Sin modelos "gratuitos al azar":
  // si uno falla, su lugar queda vacío y el aviso de capacidad lo dice (mejor un hueco que una voz que objeta en falso).
  verify: [groq("qwen/qwen3.8-27b"), cf(CF.qwen)],                                                      // Qwen 3.8 (el mejor del examen)
  council_b: [gem("gemini-flash-lite-latest"), gem("gemini-flash-latest"), cf(CF.gemma)],               // Google (el más preciso)
  council_c: [cf(CF.gptoss), groq("openai/gpt-oss-120b")],                                              // OpenAI GPT-OSS 120B
  // NVIDIA: el catálogo de cada cuenta cambia; se toma el primer modelo grande que exista, por orden de preferencia.
  council_d: [nvp(NVP.deepseek), nvp(NVP.qwenBig), nvp(NVP.glm), cf(CF.glm)],                           // DeepSeek; si no hay, Qwen grande; luego GLM
  council_e: [nvp(NVP.kimi), nvp(NVP.big), nvp(NVP.glm), cf(CF.glm)],                                   // Kimi K2; si no hay, otro modelo grande; luego GLM
  council_f: [nvp(NVP.big), nvp(NVP.qwenBig), cf(CF.qwen), groq("qwen/qwen3.8-27b")],                   // un sexto modelo grande de NVIDIA; si no, Qwen otra vez (vota una vez)
  vision_a: [groq("qwen/qwen3.8-27b"), groq("meta-models/muse-spark-open"), or("openrouter/free")],
  vision_b: [gem("gemini-flash-latest"), gem("gemini-flash-lite-latest"), or("openrouter/free")],
};

// Modelos de Workers AI retirados o inexistentes: se recuerdan 24 h y se saltan sin gastar tiempo.
const DEAD = new Map();
export const _resetDead = () => DEAD.clear(); // solo para pruebas
const GONE = /deprecat|not available|not found|no such model|unknown model|invalid model|does not exist|\b50(07|28|35)\b/i;
// Cuota diaria gratuita de Workers AI (10 000 "neuronas"): al agotarse, Cloudflare se salta hasta las 00:00 UTC (18:00 en México).
let CF_QUOTA_UNTIL = 0;
export const _resetCfQuota = () => { CF_QUOTA_UNTIL = 0; };
const nextUtcMidnight = () => { const d = new Date(); d.setUTCHours(24, 0, 0, 0); return d.getTime(); };
const cfQuotaOut = () => Date.now() < CF_QUOTA_UNTIL;
const isDead = m => { const d = DEAD.get(m); if (d && d.until > Date.now()) return d.why; if (d) DEAD.delete(m); return ""; };

// Lista de modelos gratuitos de OpenRouter, consultada cada 6 horas (es pública, no gasta cuota).
let FREE = { until: 0, ids: [], status: "sin consultar" };
export const _resetFreeCache = () => { FREE = { until: 0, ids: [], status: "sin consultar" }; }; // solo para pruebas
async function freeModels(env = {}) {
  if (Date.now() < FREE.until) return FREE.ids;
  FREE.until = Date.now() + 5 * 60e3; // si la consulta falla, se reintenta en 5 minutos (no en cada llamada)
  for (const url of ["https://openrouter.ai/api/v1/models", "https://openrouter.ai/api/v1/models?output_modalities=text"]) {
    try {
      const r = await fetch(url, { headers: { "Accept": "application/json", "User-Agent": "asistente-clinico/1.0",
        ...(env.OPENROUTER_API_KEY ? { "Authorization": `Bearer ${env.OPENROUTER_API_KEY}` } : {}) } });
      if (!r.ok) { FREE.status = `OpenRouter respondió ${r.status}`; continue; }
      const j = await r.json();
      const all = Array.isArray(j) ? j : (j.data || []);
      const isFree = m => String(m.id).endsWith(":free") || (m.pricing && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0);
      // Solo modelos de texto capaces: fuera música, audio, imagen, embeddings y modelos diminutos.
      const NOT_LLM = /lyria|music|audio|tts|speech|whisper|image|imagen|veo|clip|embed|rerank|guard|moderation|toolcall|flint|ocr/i;
      const TINY = /(?:^|[^\d.])(?:0?\.\d+|[1-9](?:\.\d)?)b\b|nano|tiny|lfm|small|mini\b/i; // menos de 10B de parámetros
      const size = id => { const b = [...id.matchAll(/(\d+(?:\.\d+)?)b\b/gi)].map(x => +x[1]); return b.length ? Math.max(...b) : 60; }; // sin tamaño: suponer mediano
      const ids = all.filter(m => m && m.id && isFree(m) && m.id !== "openrouter/free" && !NOT_LLM.test(m.id) && !TINY.test(m.id))
        .filter(m => { const o = m.architecture?.output_modalities, i = m.architecture?.input_modalities;
          return (!Array.isArray(o) || (o.includes("text") && !o.some(x => /audio|image/.test(x)))) && (!Array.isArray(i) || i.includes("text")); })
        .sort((a, b) => size(b.id) - size(a.id) || (b.context_length || 0) - (a.context_length || 0)).map(m => m.id);
      if (ids.length) { FREE = { until: Date.now() + 6 * 3600e3, ids, status: `${ids.length} modelos gratuitos` }; return ids; }
      FREE.status = `la lista llegó con ${all.length} modelos, ninguno gratuito`;
    } catch (e) { FREE.status = "no se pudo leer la lista: " + String(e?.message || e).slice(0, 80); }
  }
  return FREE.ids;
}
// Catálogo de GitHub Models (requiere el token). Si no se puede leer, los "gh:" se omiten y quedan los nombres fijos.
let GHCAT = { until: 0, ids: [], status: "sin consultar" };
export const _resetGhCache = () => { GHCAT = { until: 0, ids: [], status: "sin consultar" }; };
async function ghCatalog(env = {}) {
  if (!env.GITHUB_MODELS_TOKEN) return [];
  if (Date.now() < GHCAT.until) return GHCAT.ids;
  GHCAT.until = Date.now() + 5 * 60e3;
  try {
    let arr = [];
    for (const h of [{ "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }, { "Accept": "application/json" }]) {
      const r = await fetch("https://models.github.ai/catalog/models", { headers: { ...h, "Authorization": `Bearer ${env.GITHUB_MODELS_TOKEN}`, "User-Agent": "asistente-clinico/1.0" } });
      const txt = await r.text();
      if (!r.ok) { GHCAT.status = `GitHub respondió ${r.status}`; continue; }
      try { const j = JSON.parse(txt); arr = Array.isArray(j) ? j : (j.data || j.models || []); if (arr.length) break; }
      catch { GHCAT.status = `GitHub respondió algo que no es una lista: «${txt.slice(0, 40)}»`; }
    }
    const ids = arr.filter(m => m && m.id && (!m.supported_output_modalities || m.supported_output_modalities.includes("text")) && !/embed/i.test(m.id)).map(m => m.id);
    if (ids.length) GHCAT = { until: Date.now() + 6 * 3600e3, ids, status: `${ids.length} modelos` };
  } catch (e) { GHCAT.status = "no se pudo leer el catálogo: " + String(e?.message || e).slice(0, 80); }
  return GHCAT.ids;
}

// Modelos de Gemini disponibles con la clave (consultado cada 6 h). "gm:patrón" elige el primero que coincida.
let GMCAT = { until: 0, ids: [] };
async function gmCatalog(env = {}) {
  if (!env.GEMINI_API_KEY) return [];
  if (Date.now() < GMCAT.until) return GMCAT.ids;
  GMCAT.until = Date.now() + 5 * 60e3;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${env.GEMINI_API_KEY}`);
    const j = await r.json();
    const ids = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map(m => String(m.name).replace(/^models\//, "")).filter(id => !/image|tts|audio|live|embedding|aqa|robotics|computer-use/i.test(id));
    if (ids.length) GMCAT = { until: Date.now() + 6 * 3600e3, ids };
  } catch { /* sin lista: quedan los nombres fijos */ }
  return GMCAT.ids;
}

// Catálogo de NVIDIA (requiere la clave). Si no se puede leer, los "nv:" se omiten.
let NVCAT = { until: 0, ids: [], status: "sin consultar" };
export const _resetNvCache = () => { NVCAT = { until: 0, ids: [], status: "sin consultar" }; }; // solo para pruebas
async function nvCatalog(env = {}) {
  if (!env.NVIDIA_API_KEY) return [];
  if (Date.now() < NVCAT.until) return NVCAT.ids;
  NVCAT.until = Date.now() + 5 * 60e3;
  try {
    const r = await fetch("https://integrate.api.nvidia.com/v1/models", { headers: { "Authorization": `Bearer ${env.NVIDIA_API_KEY}` } });
    if (!r.ok) { NVCAT.status = `NVIDIA respondió ${r.status}`; return NVCAT.ids; }
    const ids = ((await r.json()).data || []).map(m => m.id).filter(id => id && !/embed|rerank|guard|safety|vision|vl\b|-vl-|parse|reward|clip|whisper|tts|asr/i.test(id));
    if (ids.length) NVCAT = { until: Date.now() + 6 * 3600e3, ids, status: `${ids.length} modelos` };
  } catch (e) { NVCAT.status = "no se pudo leer el catálogo: " + String(e?.message || e).slice(0, 80); }
  return NVCAT.ids;
}

// Familias que ya tienen revisor propio (Groq, Gemini, GitHub): un "free:any" las evita para que el consejo siga siendo diverso.
const TAKEN = /qwen|gemini|gemma|llama|gpt|openai/i;
async function resolveFree(list, env) {
  if (!list.some(p => /^(free|gh|gm|nv):/.test(p.model))) return list;
  const needFree = list.some(p => p.model.startsWith("free:")), needGh = list.some(p => p.model.startsWith("gh:")), needGm = list.some(p => p.model.startsWith("gm:")), needNv = list.some(p => p.model.startsWith("nv:"));
  const ids = needFree ? await freeModels(env) : [], gh = needGh ? await ghCatalog(env) : [], gm = needGm ? await gmCatalog(env) : [], nv = needNv ? await nvCatalog(env) : [], used = new Set(), out = [];
  for (const p of list) {
    if (p.model.startsWith("nv:")) {
      const re = new RegExp(p.model.slice(3), "i"); const id = nv.find(x => re.test(x) && !used.has(x));
      if (id) { used.add(id); out.push({ ...p, model: id }); }
      continue;
    }
    if (p.model.startsWith("gm:")) {
      const re = new RegExp(p.model.slice(3), "i"); const id = gm.find(x => re.test(x) && !used.has(x));
      if (id) { used.add(id); out.push({ ...p, model: id }); }
      continue;
    }
    if (p.model.startsWith("gh:")) {
      const re = new RegExp(p.model.slice(3), "i"); const id = gh.find(x => re.test(x) && !used.has(x));
      if (id) { used.add(id); out.push({ ...p, model: id }); }
      continue;
    }
    if (!p.model.startsWith("free:")) { if (!used.has(p.model)) { used.add(p.model); out.push(p); } continue; }
    const pat = p.model.slice(5);
    let id;
    const any = pat.match(/^any#(\d+)$/);
    if (any) id = ids.filter(x => !TAKEN.test(x) && !used.has(x))[+any[1]] || ids.filter(x => !used.has(x))[+any[1]];
    else { const re = new RegExp(pat, "i"); id = ids.find(x => re.test(x) && !used.has(x)); }
    if (id) { used.add(id); out.push({ ...p, model: id }); }
  }
  return out;
}
const baseModel = m => String(m || "").toLowerCase().replace(/^@cf\//, "").replace(/^nv:|^gm:|^gh:|^free:/, "").split("/").pop().replace(/:free$/, "");
function allProviders(env) {
  if (!env.PROVIDERS) return DEFAULT_PROVIDERS;
  try { const p = JSON.parse(env.PROVIDERS); return Array.isArray(p) ? { ...DEFAULT_PROVIDERS, main: p } : { ...DEFAULT_PROVIDERS, ...p }; }
  catch { return DEFAULT_PROVIDERS; }
}
// Tareas válidas: las predeterminadas más cualquiera que se agregue en la variable PROVIDERS (p. ej. "council_e").
const tasksOf = env => Object.keys(allProviders(env)).filter(t => /^[a-z_]{3,20}$/.test(t));
const MAX_IMAGE_CHARS = 1_800_000; // ~1.3 MB por imagen (la página las reduce antes de enviarlas)

const PROXY_HOSTS = new Set(["eutils.ncbi.nlm.nih.gov", "clinicaltrials.gov", "www.ebi.ac.uk", "api.fda.gov", "clinicaltables.nlm.nih.gov", "api-v3.monarchinitiative.org", "wsearch.nlm.nih.gov", "icite.od.nih.gov", "api.openalex.org"]);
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
      const out = await env.AI.run(p.model, { messages: body.messages, max_tokens: Math.min(body.max_tokens || 2500, 8000), temperature: body.temperature });
      // Los modelos de Workers AI devuelven el texto en formatos distintos (response, choices, output de la API de respuestas).
      let content = out?.response ?? out?.choices?.[0]?.message?.content ?? out?.output_text
        ?? (Array.isArray(out?.output) ? out.output.flatMap(o => o?.content || []).map(c => c?.text || "").join("") : "") ?? "";
      if (typeof content !== "string") content = JSON.stringify(content);
      content = content.replace(/<think>[\s\S]*?<\/think>\s*/g, "").trim(); // los que razonan en voz alta
      return { status: content ? 200 : 502, data: { model: p.model, choices: [{ message: { content }, finish_reason: out?.choices?.[0]?.finish_reason || null }], usage: out?.usage || null }, wait: null };
    } catch (e) {
      const msg = String(e?.message || e);
      if (/\b4006\b|daily free allocation/i.test(msg)) CF_QUOTA_UNTIL = nextUtcMidnight();
      else if (GONE.test(msg)) DEAD.set(p.model, { until: Date.now() + 24 * 3600e3, why: msg.slice(0, 120) });
      return { status: /limit|neuron|quota|429/i.test(msg) ? 429 : 502, data: { error: { message: msg } }, wait: null };
    }
  }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), p.timeoutMs || 150000); // NVIDIA gratis a veces no responde: se corta antes
  try {
    const r = await fetch(p.url, {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${env[p.key]}`,
        "HTTP-Referer": env.ALLOWED_ORIGIN || "https://github.io", "X-Title": "Asistente Clinico",
        ...(p.name === "github" && !p.legacy ? { "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "asistente-clinico/1.0" } : {}) },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    let data = {}; try { data = JSON.parse(text); } catch { data = { _raw: text.slice(0, 60) }; } // respuesta no JSON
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

  const list = (await resolveFree(providers(env, task), env))
    .filter(p => !(p.text && budget.images))                  // los de solo texto no leen imágenes
    .filter(p => !(p.maxChars && budget.text > p.maxChars))   // los de consulta corta no reciben textos largos
    .filter(p => !(typeof input.avoid === "string" && input.avoid && baseModel(p.model) === baseModel(input.avoid))) // un revisor no puede ser el redactor (aunque venga de otro proveedor)
    .filter(p => !(p.name === "cloudflare" && (isDead(p.model) || cfQuotaOut())));                                 // retirados: no se intentan
  if (!list.length) return json({ error: `No hay proveedor configurado para la tarea "${task}" (revise las claves GROQ_API_KEY, GEMINI_API_KEY, MISTRAL_API_KEY u OPENROUTER_API_KEY).` }, 503, cors);

  let minWait = null; const errors = [];
  for (const p of list) {
    const mt = Math.min(p.minTokens ? 8000 : MAX_OUTPUT_TOKENS, Math.max(maxTokens, p.minTokens || 0)); // los que razonan necesitan más espacio
    const body = { model: p.model, messages, max_tokens: mt, temperature: 0.2, ...(p.extra || {}) };
    if (input.json) body.response_format = { type: "json_object" };
    let r = await callProvider(p, env, body);
    // Saturación pasajera (503) o límite por minuto con espera corta (429 ≤ 8 s): se espera y se reintenta una vez.
    for (const pause of [3, 8]) { // hasta dos reintentos: vale más esperar al modelo fuerte que bajar a uno débil
      if (!(r.status === 503 || r.status === 529 || (r.status === 429 && r.wait != null && r.wait <= 10))) break;
      await new Promise(res => setTimeout(res, Math.max(pause, r.wait || 0) * 1000));
      r = await callProvider(p, env, body);
    }
    if (r.status === 400) { // un parámetro que este modelo no acepta (modo JSON, razonamiento…): reintento mínimo
      r = await callProvider(p, env, { model: p.model, messages, max_tokens: mt, temperature: 0.2 });
    }
    const msg = r.data?.choices?.[0]?.message || {};
    let content = typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map(x => x?.text || "").join("") : "";
    // Modelos que razonan: si el texto final quedó vacío pero el JSON pedido está al final del razonamiento, se rescata.
    if (!content.trim() && input.json && typeof msg.reasoning === "string") { const m = msg.reasoning.match(/\{[\s\S]*\}\s*$/); if (m) content = m[0]; }
    if (r.status === 200 && content && content.trim()) {
      return json({ content: content.replace(/<think>[\s\S]*?<\/think>/g, "").trim(), provider: p.name, model: r.data.model || p.model,
        finish_reason: r.data.choices[0].finish_reason || null, usage: r.data.usage || null, task, fallbacks: errors }, 200, cors);
    }
    if (r.status === 429 && r.wait != null) minWait = minWait == null ? r.wait : Math.min(minWait, r.wait);
    const why = r.data?.error?.message ? " " + String(r.data.error.message).slice(0, 100)
      : r.status === 200 ? (r.data?._raw !== undefined ? ` respuesta que no es JSON: «${r.data._raw}»` : ` sin texto (fin: ${r.data?.choices?.[0]?.finish_reason || "?"}${msg.reasoning ? ", se le fue en razonar" : ""})`) : "";
    errors.push(`${p.name} ${p.model}: ${r.status}${why}`);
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

    if (path === "/api/health" && new URL(req.url).searchParams.get("probe") === "1" && env.AI) {
      // Prueba real de cada modelo de Workers AI (consulta mínima): dice cuáles responden y descarta los retirados.
      const models = [...new Set(Object.values(DEFAULT_PROVIDERS).flat().filter(p => p.name === "cloudflare").map(p => p.model))];
      if (cfQuotaOut()) return json({ ok: true, version: "1.22", cloudflare_cuota: new Date(CF_QUOTA_UNTIL).toISOString(), probe: Object.fromEntries(models.map(m => [m, "cuota diaria agotada"])) }, 200, cors);
      const res = await Promise.all(models.map(async m => {
        try { const out = await env.AI.run(m, { messages: [{ role: "user", content: "Responde solo: OK" }], max_tokens: 16 });
          DEAD.delete(m); return [m, out ? "responde" : "sin respuesta"]; }
        catch (e) { const msg = String(e?.message || e); if (/\b4006\b|daily free allocation/i.test(msg)) CF_QUOTA_UNTIL = nextUtcMidnight(); else if (GONE.test(msg)) DEAD.set(m, { until: Date.now() + 24 * 3600e3, why: msg.slice(0, 120) }); return [m, "error: " + msg.slice(0, 140)]; }
      }));
      return json({ ok: true, version: "1.22", probe: Object.fromEntries(res) }, 200, cors);
    }
    if (path === "/api/health") {
      const byTask = {};
      for (const t of tasksOf(env)) byTask[t] = (await resolveFree(providers(env, t), env)).map(p => `${p.name} (${p.model})`);
      const resolved = {}; for (const t of tasksOf(env)) resolved[t] = await resolveFree(providers(env, t), env);
      const compact = Object.keys(resolved).filter(t => resolved[t].length && resolved[t][0].maxChars); // tareas que reciben la versión corta
      return json({ ok: true, version: "1.22", compact_tasks: compact, openrouter_free: env.OPENROUTER_API_KEY ? FREE.status : "sin clave de OpenRouter", openrouter_free_ids: FREE.ids, github_models: env.GITHUB_MODELS_TOKEN ? GHCAT.status : "sin token", nvidia: env.NVIDIA_API_KEY ? NVCAT.status : "sin clave", nvidia_ids: NVCAT.ids, cloudflare_cuota: cfQuotaOut() ? new Date(CF_QUOTA_UNTIL).toISOString() : "", providers: byTask.main, tasks: byTask, ncbi_key: !!env.NCBI_API_KEY }, 200, cors);
    }
    if (path === "/api/chat" && req.method === "POST") return handleChat(req, env, cors);
    if (path === "/api/proxy" && req.method === "GET") return handleProxy(req, env, cors);
    return json({ error: "No encontrado" }, 404, cors);
  },
};
