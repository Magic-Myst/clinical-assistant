import { loadSettings, saveSettings } from "./config.js?v=1.3";
import { createClient, parseJSONLoose } from "./ai.js?v=1.3";
import { createSources, buildQueries } from "./sources.js?v=1.3";
import * as P from "./prompts.js?v=1.3";
import { deidentify } from "./deid.js?v=1.3";
import { translateQuery, looksSpanish } from "./dict.js?v=1.3";
import { citationGate, renderMarkdown } from "./markdown.js?v=1.3";
import { CALCULATORS } from "./calculators.js?v=1.3";
import { calcsBlock, bayes } from "./labs.js?v=1.3";
import { codeChecks, applyFixes, findLoose } from "./verify.js?v=1.3";
import { shrinkImage } from "./images.js?v=1.3";
export const APP_VERSION = "1.3";

// ---------------- Estado y utilidades ----------------
let settings = loadSettings();
const client = createClient(() => settings);
const sources = createSources({ getText: client.getText, parseXML: t => new DOMParser().parseFromString(t, "text/xml") });
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const today = () => new Date().toLocaleDateString("es-MX", { year: "numeric", month: "long", day: "numeric" });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const countryName = () => ({ Mexico: "México" }[settings.COUNTRY] || settings.COUNTRY);

function show(el, html, cls) {
  el.hidden = false; if (html !== undefined) el.innerHTML = html;
  if (cls !== undefined) el.className = "notice" + (cls ? " " + cls : "");
}
function busy(btn, on, label) {
  btn.disabled = on; btn.setAttribute("aria-busy", on ? "true" : "false");
  if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || "Trabajando…"; }
  else if (btn.dataset.label) btn.textContent = btn.dataset.label;
}
const waitText = secs => secs ? `Límite gratuito: esperando ${secs} s` : "Reintentando…";

function stepper(ol, labels) {
  ol.hidden = false; ol.innerHTML = labels.map(l => `<li>${esc(l)}</li>`).join("");
  const items = [...ol.children];
  const set = (i, cls, extra) => { items[i].className = cls; items[i].textContent = labels[i] + (extra ? ": " + extra : ""); };
  return {
    start: (i, extra) => set(i, "doing", extra), done: (i, extra) => set(i, "done", extra),
    fail: (i, msg) => set(i, "fail", msg), skip: (i, msg) => set(i, "skip", msg), note: (i, msg) => set(i, "doing", msg),
  };
}

// ---------------- Enlace personal y conexión ----------------
// El código llega en el enlace (#k=…), se guarda en este navegador y se borra de la barra de direcciones.
function readMagicLink() {
  const m = location.hash.match(/[#&]k=([^&]+)/);
  if (!m) return false;
  settings = { ...settings, ACCESS_CODE: decodeURIComponent(m[1]) };
  saveSettings({ ...pickSaved(), ACCESS_CODE: settings.ACCESS_CODE });
  history.replaceState(null, "", location.pathname + location.search + "#caso");
  return true;
}
const pickSaved = () => ({ WORKER_URL: settings.WORKER_URL, ACCESS_CODE: settings.ACCESS_CODE || "", COUNTRY: settings.COUNTRY });
const personalLink = () => settings.ACCESS_CODE ? `${location.origin}${location.pathname}#k=${encodeURIComponent(settings.ACCESS_CODE)}` : "";

async function refreshStatus() {
  const st = $("status"), band = $("activar");
  if (!settings.ACCESS_CODE) {
    st.textContent = "IA sin activar"; st.className = "status bad"; band.hidden = false; return { ok: false, reason: "codigo" };
  }
  const h = await client.health();
  if (h.ok) { st.textContent = "IA lista"; st.className = "status ok"; band.hidden = true; }
  else if (h.reason === "codigo") {
    st.textContent = "Código no válido"; st.className = "status bad"; band.hidden = false;
    $("activar-msg").textContent = "El código guardado no funciona. Abra de nuevo su enlace personal o escriba el código.";
  } else { st.textContent = "IA sin conexión; búsquedas y calculadoras sí funcionan"; st.className = "status bad"; }
  return h;
}

$("activar-form").addEventListener("submit", async e => {
  e.preventDefault();
  const code = $("activar-codigo").value.trim(); if (!code) return;
  settings = { ...settings, ACCESS_CODE: code }; saveSettings(pickSaved());
  $("activar-msg").textContent = "Comprobando…";
  const h = await refreshStatus();
  $("activar-msg").textContent = h.ok ? "" : "Ese código no funcionó. Revíselo e intente de nuevo.";
  fillSettings();
});

function onAuthError(e) {
  if (e && e.code === 401) { refreshStatus(); }
}

// ---------------- Pestañas (la pestaña vive en la dirección: #caso, #evidencia…) ----------------
function selectTab(name, push = true) {
  const btn = document.querySelector(`.tabs [data-tab="${name}"]`) || document.querySelector('.tabs [data-tab="caso"]');
  document.querySelectorAll(".tabs button").forEach(x => x.setAttribute("aria-selected", x === btn ? "true" : "false"));
  document.querySelectorAll(".panel").forEach(p => { p.hidden = p.id !== "tab-" + btn.dataset.tab; });
  if (push) history.replaceState(null, "", "#" + btn.dataset.tab);
}
document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => selectTab(b.dataset.tab)));
window.addEventListener("hashchange", () => {
  if (readMagicLink()) { fillSettings(); refreshStatus(); }
  selectTab(location.hash.slice(1), false);
});

// ---------------- Presentación de evidencia ----------------
async function toPubmedQuery(text) {
  if (!looksSpanish(text)) return { query: text.trim(), how: "texto original" };
  if (client.hasAI() && settings.ACCESS_CODE) {
    try {
      const r = await client.chat({ system: P.TRANSLATE_QUERY, user: text, maxTokens: 500 });
      const q = r.content.trim().split("\n").filter(Boolean).pop().replace(/^["'`]+|["'`]+$/g, "");
      if (q && q.length < 300) return { query: q, how: "traducida con IA" };
    } catch (e) { onAuthError(e); }
  }
  const t = translateQuery(text);
  return { query: t.query, how: "traducida con diccionario", unknown: t.unknown };
}

function articleHTML(a) {
  const doi = a.doi ? `, <a href="https://doi.org/${esc(a.doi)}" target="_blank" rel="noopener">DOI</a>` : "";
  return `<div class="art">
    <div class="art-side"><span class="lvl">${esc(a.levelLabel)}</span>${esc(a.year)}<br>${esc(a.grade)}<br>Nivel máximo ${esc(a.ntier)}${a.flags.map(f => `<span class="flag">${esc(f)}</span>`).join("")}</div>
    <div>
      <div class="t"><a href="${a.url}" target="_blank" rel="noopener">${esc(a.title)}</a></div>
      <p class="m">${esc(a.authors)}. ${esc(a.journal)}, ${esc(a.year)}. PMID ${a.pmid}${doi}</p>
      <p class="s">${esc(a.snippet)}</p>
      <details><summary>Ver resumen completo</summary><pre>${esc(a.abstract || "Sin resumen")}</pre></details>
    </div></div>`;
}
function trialHTML(t) {
  return `<div class="art"><div class="art-side"><span class="lvl">${esc(t.status)}</span>${t.local ? "Sede en " + esc(countryName()) + "<br>" : ""}N2, investigación</div>
    <div><div class="t"><a href="${t.url}" target="_blank" rel="noopener">${esc(t.title)}</a></div>
    <p class="m">${t.nct}, ${esc(t.phase || "fase no indicada")}. Países: ${esc(t.countries.slice(0, 8).join(", ") || "sin países listados")}.</p></div></div>`;
}
function evidenceListHTML(articles, retracted, title = "Artículos recuperados") {
  if (!articles.length) return `<div class="notice warn">No se encontraron artículos con esa búsqueda. Pruebe con términos más generales o amplíe los años.</div>`;
  const groups = {};
  for (const a of articles) (groups[a.levelLabel] ||= []).push(a);
  let h = `<h2 class="group-title">${esc(title)}, ${articles.length}</h2>`;
  for (const [g, list] of Object.entries(groups)) h += `<h3>${esc(g)}, ${list.length}</h3>` + list.map(articleHTML).join("");
  if (retracted?.length) h += `<div class="notice warn">Se excluyeron ${plural(retracted.length, "artículo retractado", "artículos retractados")}: ${retracted.map(r => "PMID " + r.pmid).join(", ")}.</div>`;
  h += `<p class="log">El "nivel inicial" es el punto de partida de GRADE según el diseño; no incluye la evaluación de sesgos, inconsistencia ni imprecisión. El nivel máximo N lo fija la página y la IA no puede subirlo.</p>`;
  return h;
}
function logHTML(log, how) {
  return `<details class="log"><summary>Registro de búsqueda, para reproducirla</summary><ul>${log.map(l =>
    `<li>${esc(l.label)}: ${l.error ? "error, " + esc(l.error) : `${l.found} encontrados, ${l.used} usados`}<br><code>${esc(l.term)}</code></li>`).join("")}</ul>
    <p>Consulta ${esc(how || "")}, PubMed, ${today()}.</p></details>`;
}
function actionsHTML(id) {
  return `<div class="actions"><button type="button" class="btn btn-small" data-print>Imprimir o guardar en PDF</button><button type="button" class="btn btn-small" data-copy="${id}">Copiar texto</button></div>`;
}
document.addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.matches("[data-print]")) window.print();
  if (t.matches("[data-copy]")) {
    try { await navigator.clipboard.writeText($(t.dataset.copy).innerText); t.textContent = "Copiado"; }
    catch { t.textContent = "No se pudo copiar"; }
  }
});

// ---------------- Revisión del análisis (P7): código + segundo modelo ----------------
const TIPOS = { dato_inventado: "Dato que no está en el caso", termino_incorrecto: "Término médico mal usado", contradice_calculo: "Contradice un cálculo verificado",
  urgencia_sin_criterio: "Urgencia sin criterios", recomendacion_debil: "Recomendación sin respaldo suficiente", nivel_inflado: "Nivel de evidencia inflado",
  descartado_sin_dato: "Descartado sin dato del caso", contradice_contexto: "Contradice la situación del paciente",
  dosis_sin_verificar: "Dosis o umbral sin verificar", cita_desviada: "La cita no dice eso" };

async function reviewAnalysis(content, ctx, onWait) {
  const issues = codeChecks(content, { ...ctx, caseText: [ctx.caseText, ctx.calcs, ctx.memoText].filter(Boolean).join("\n") });
  let problems = [], verifier = null, verifierError = "";
  try {
    const r = await client.chat({
      task: "verify", system: P.VERIFY, json: true, maxTokens: 1500,
      user: `CASO ORIGINAL:\n${ctx.caseText}\n\n${ctx.calcs || "CÁLCULOS VERIFICADOS: ninguno"}\n\n${ctx.memoText || "MEMO DE IMAGEN: no hay"}\n\n${P.evidenceBlock(ctx.articles || [])}\n\nPROBLEMAS DETECTADOS POR LA PÁGINA:\n${
        issues.length ? issues.map(i => `- ${i.tipo}: «${i.cita}» (${i.explicacion})`).join("\n") : "ninguno"}\n\nANÁLISIS:\n${content.slice(0, 8000)}`,
    }, onWait);
    verifier = r;
    problems = (parseJSONLoose(r.content).problemas || []).filter(p => p && p.cita && findLoose(content, p.cita) !== -1).slice(0, 10);
  } catch (e) { onAuthError(e); verifierError = e.message; }
  const fx = applyFixes(content, problems);
  const pending = [...fx.notFound,
    ...issues.filter(i => findLoose(fx.text, i.cita) !== -1 && !fx.applied.some(a => findLoose(a.cita, i.cita) !== -1 || findLoose(i.cita, a.cita) !== -1))];
  return { text: fx.text, applied: fx.applied, pending, verifier, verifierError };
}

function reviewHTML(rv) {
  let h = `<section class="review" aria-labelledby="rev-h"><h2 id="rev-h">Revisión automática</h2>`;
  if (rv.verifier) h += `<p class="meta">Un segundo modelo (${esc(rv.verifier.model)}) revisó el análisis contra el caso, y la página comprobó citas, cálculos y niveles de evidencia.</p>`;
  else h += `<p class="meta">El segundo modelo no estuvo disponible (${esc(rv.verifierError || "sin respuesta")}); solo se aplicaron las comprobaciones de la página.</p>`;
  if (!rv.applied.length && !rv.pending.length) return h + `<p class="ok-line">No se encontraron datos inventados, términos mal usados ni contradicciones con los cálculos.</p></section>`;
  for (const a of rv.applied) h += `<div class="item"><p class="tipo">${esc(TIPOS[a.tipo] || a.tipo)}, corregido</p><p>Decía: «${esc(a.cita)}»</p><p>${a.reemplazo ? "Ahora dice: «" + esc(a.reemplazo) + "»" : "Se eliminó."}</p>${a.explicacion ? `<p class="hint">${esc(a.explicacion)}</p>` : ""}</div>`;
  for (const p of rv.pending) h += `<div class="item"><p class="tipo">${esc(TIPOS[p.tipo] || p.tipo)}, sin corregir: verifíquelo</p><p>«${esc(p.cita)}»</p>${p.explicacion ? `<p class="hint">${esc(p.explicacion)}</p>` : ""}</div>`;
  return h + `<p class="hint">Las frases corregidas aparecen resaltadas en el análisis.</p></section>`;
}

function analysisHTML(content, articles, trials) {
  const gate = citationGate(content, new Set(articles.map(a => a.pmid)), new Set((trials || []).map(t => t.nct)));
  let h = renderMarkdown(gate.md);
  if (gate.removed.length) h += `<div class="notice warn">La IA mencionó ${gate.removed.length === 1 ? "una referencia que no estaba" : gate.removed.length + " referencias que no estaban"} en la búsqueda (${esc(gate.removed.join(", "))}); se ${gate.removed.length === 1 ? "eliminó porque no se pudo" : "eliminaron porque no se pudieron"} verificar.</div>`;
  return { html: h, gate };
}
const draftBanner = () => `<p class="draft-banner">Borrador de apoyo a la decisión para revisión del médico tratante, ${today()}.</p>`;

// ---------------- Imágenes (P2b): doble lectura independiente ----------------
let images = [];
function renderImages() {
  $("img-lista").innerHTML = images.map((im, i) => `<li><img src="${im.dataUrl}" alt="" width="${im.width}" height="${im.height}">
    <span>${esc(im.name)}</span><button type="button" class="link" data-quitar="${i}">Quitar</button></li>`).join("");
  $("img-input").disabled = images.length >= 2;
}
$("img-input").addEventListener("change", async e => {
  for (const f of [...e.target.files].slice(0, 2 - images.length)) {
    try { images.push(await shrinkImage(f)); } catch (err) { alert(err.message); }
  }
  e.target.value = ""; renderImages();
});
$("img-lista").addEventListener("click", e => {
  const b = e.target.closest("[data-quitar]"); if (!b) return;
  images.splice(+b.dataset.quitar, 1); renderImages();
});

async function readOneImage(im, onWait) {
  const ask = task => client.chat({ task, system: P.VISION_READ, user: "Describe esta imagen médica según tus reglas.", json: true, maxTokens: 1200, images: [im.dataUrl] }, onWait)
    .then(r => ({ ...parseJSONLoose(r.content), _model: r.model }));
  const [a, b] = await Promise.allSettled([ask("vision_a"), ask("vision_b")]);
  const A = a.status === "fulfilled" ? a.value : null, B = b.status === "fulfilled" ? b.value : null;
  if (!A && !B) throw new Error(`No se pudo leer "${im.name}": ${a.reason?.message || ""}`);
  if ((A && A.identificadores) || (B && B.identificadores)) return { name: im.name, phi: true };
  if (A && B) {
    let cmp;
    try {
      const r = await client.chat({ system: P.VISION_COMPARE, json: true, maxTokens: 1000,
        user: `LECTURA A (${A._model}):\n${JSON.stringify(A)}\n\nLECTURA B (${B._model}):\n${JSON.stringify(B)}` }, onWait);
      cmp = parseJSONLoose(r.content);
    } catch { cmp = null; }
    if (cmp) return { name: im.name, both: true, models: [A._model, B._model], modalidad: cmp.modalidad || A.modalidad, calidad: A.calidad,
      concordantes: cmp.concordantes || [], discordantes: cmp.discordantes || [], limitaciones: cmp.limitaciones || [], noEval: [...(A.no_evaluable || []), ...(B.no_evaluable || [])] };
  }
  const R = A || B;
  return { name: im.name, both: false, models: [R._model], modalidad: R.modalidad, calidad: R.calidad,
    concordantes: [], discordantes: [], single: (R.hallazgos || []).map(h => `${h.hallazgo}${h.localizacion ? ", " + h.localizacion : ""} (certeza ${h.certeza || "no indicada"})`),
    limitaciones: R.limitaciones || [], noEval: R.no_evaluable || [] };
}

function memoText(memos) {
  if (!memos.length) return "";
  return "MEMO DE IMAGEN (descripción, no diagnóstico):\n" + memos.map(m => [
    `Imagen ${m.name}: ${m.modalidad || "modalidad no indicada"}${m.calidad ? ", calidad " + m.calidad : ""}.`,
    m.both ? `Hallazgos en que coinciden los dos lectores: ${m.concordantes.join("; ") || "ninguno"}.` : `Una sola lectura (sin contraste): ${m.single.join("; ") || "sin hallazgos"}.`,
    m.discordantes.length ? `Discordantes, VERIFICAR: ${m.discordantes.map(d => `A: ${d.a} / B: ${d.b}`).join("; ")}.` : "",
    `Limitaciones: ${[...m.limitaciones, ...m.noEval].join("; ") || "no indicadas"}.`,
  ].filter(Boolean).join("\n")).join("\n\n");
}
function memoHTML(memos) {
  if (!memos.length) return "";
  return memos.map(m => `<section class="memo"><h2>Memo de imagen: ${esc(m.modalidad || m.name)}</h2>
    <p class="meta">${m.both ? `Dos lectores independientes (${esc(m.models.join(" y "))}).` : `Una sola lectura (${esc(m.models[0])}); la segunda no estuvo disponible, así que no se pudo contrastar.`}${m.calidad ? " Calidad: " + esc(m.calidad) + "." : ""}</p>
    ${m.both ? `<h3>Coinciden ambos lectores</h3><ul>${m.concordantes.map(c => `<li>${esc(c)}</li>`).join("") || "<li>Ningún hallazgo en común.</li>"}</ul>` : `<h3>Hallazgos descritos</h3><ul>${m.single.map(c => `<li>${esc(c)}</li>`).join("") || "<li>Sin hallazgos descritos.</li>"}</ul>`}
    ${m.discordantes.length ? `<h3>No coinciden: verifíquelo usted</h3><div class="table-wrap"><table><thead><tr><th>Lector A</th><th>Lector B</th></tr></thead><tbody>${m.discordantes.map(d => `<tr><td>${esc(d.a)}</td><td>${esc(d.b)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <h3>Lo que la imagen no permite valorar</h3><ul>${[...m.limitaciones, ...m.noEval].map(c => `<li>${esc(c)}</li>`).join("") || "<li>No indicado.</li>"}</ul>
    <p class="hint">Descripción estructurada, no un informe radiológico ni anatomopatológico. Requiere revisión de un especialista.</p></section>`).join("");
}

// Prueba clave: la IA solo extrae sens/esp de un resumen recuperado; la página comprueba que la frase exista y calcula.
async function keyTest(pc, articles, onWait) {
  if (!pc || !pc.prueba) return { ok: false, why: "sin prueba clave definida" };
  const pre = +pc.pretest_pct;
  if (!(pre > 0 && pre < 100)) return { ok: false, why: "sin probabilidad pre-prueba" };
  const cands = articles.filter(a => /sensitiv|specificit/i.test(a.abstract)).slice(0, 5);
  if (!cands.length) return { ok: false, why: "la evidencia recuperada no trae sensibilidad ni especificidad" };
  try {
    const block = cands.map(a => `[PMID:${a.pmid}] ${a.title}\n${a.abstract.slice(0, 1400)}`).join("\n\n");
    const r = await client.chat({ task: "verify", system: P.TEST_ACCURACY, json: true, maxTokens: 600,
      user: `PRUEBA: ${pc.prueba}\nENTIDAD: ${pc.entidad}\n\nEVIDENCIA:\n${block}` }, onWait);
    const j = parseJSONLoose(r.content);
    const art = cands.find(a => a.pmid === String(j.pmid || "").replace(/\D/g, ""));
    const sens = +j.sens_pct, esp = +j.esp_pct;
    if (!j.encontrado || !art || !(sens > 0 && esp > 0)) return { ok: false, why: "no se encontraron cifras de exactitud confiables" };
    const nums = String(j.frase || "").match(/\d+(?:[.,]\d+)?/g) || [];
    const has = v => nums.some(n => Math.abs(parseFloat(n.replace(",", ".")) - v) < 0.6 || Math.abs(parseFloat(n.replace(",", ".")) * 100 - v) < 0.6);
    if (findLoose(art.abstract, j.frase) === -1 || !has(sens) || !has(esp)) return { ok: false, why: "las cifras no coinciden con el resumen; no se calculó" };
    const res = bayes(pre, sens, esp);
    if (!res) return { ok: false, why: "cifras fuera de rango" };
    const text = `PRUEBA CLAVE (calculada por la página): ${pc.prueba} para ${pc.entidad}. Pre-prueba ${pre}% (${pc.base_pretest || "estimación"}); sensibilidad ${sens}% y especificidad ${esp}% [PMID:${art.pmid}] → si positiva ${res.postPos}%, si negativa ${res.postNeg}% (LR+ ${res.lrPos}, LR− ${res.lrNeg}).`;
    return { ok: true, prueba: pc.prueba, entidad: pc.entidad, pre, base: pc.base_pretest, sens, esp, poblacion: j.poblacion, article: art, res, text };
  } catch (e) { onAuthError(e); return { ok: false, why: "no disponible (" + e.message + ")" }; }
}

// =====================================================================
// ANALIZAR CASO (modo M1 del skill)
// =====================================================================
let lastCase = null;
const EJEMPLO = `Mujer de 63 años, internada por descontrol glucémico. DM2 de 15 años de evolución, HTA, dislipidemia.
Motivo: poliuria, polidipsia y pérdida de 7 kg en 3 meses (peso actual 64 kg, IMC 26.2; hace 1 año IMC 29). Refiere dolor epigástrico vago y heces claras ocasionales.
Laboratorios: glucosa 342 mg/dL, HbA1c 11.8% (hace 8 meses 7.4%), Cr 0.9 mg/dL, Na 136, K 4.2, BUN 18, TG 280, HDL 38, ALT 52, AST 41, FA 310, GGT 280, bilirrubina total 1.9, plaquetas 245. Sin cetonuria. Lipasa normal.
Medicamentos: metformina 850 mg c/12 h, glimepirida 4 mg/día, losartán 50 mg/día, atorvastatina 20 mg/día, omeprazol 20 mg/día.
En otra unidad le dijeron que "solo es mal apego a la dieta". Niega alcohol. Exfumadora (30 paquetes-año).`;

$("caso-ejemplo").onclick = () => { $("caso-texto").value = EJEMPLO; updateCounter(); };
const updateCounter = () => { const n = $("caso-texto").value.length; $("caso-contador").textContent = n ? `${n} caracteres${n > 4000 ? "; es largo y se recortará a 4,000" : ""}` : ""; };
$("caso-texto").addEventListener("input", updateCounter);

$("caso-btn").onclick = async () => {
  const raw = $("caso-texto").value.trim(); const out = $("caso-resultado");
  const say = (html, cls = "warn") => { out.hidden = false; out.innerHTML = `<div class="notice ${cls}">${html}</div>`; };
  if (raw.length < 40) return say("Describa el caso con más detalle: edad, motivo, evolución, laboratorios y medicamentos.");
  if (!$("caso-privacidad").checked) return say("Marque la casilla de privacidad para continuar.");
  if (!settings.ACCESS_CODE) { $("activar").hidden = false; $("activar-codigo").focus(); return say("Primero active la inteligencia artificial en el recuadro de arriba. Mientras tanto puede usar Buscar evidencia y Calculadoras."); }

  const btn = $("caso-btn"); busy(btn, true, "Analizando…");
  out.hidden = true; $("caso-seguimiento").hidden = true;
  const s = stepper($("caso-pasos"), ["Protegiendo la privacidad", "Leyendo las imágenes con dos modelos", "Estructurando el caso", "Buscando evidencia en PubMed",
    "Buscando ensayos clínicos", "Calculando la prueba clave", "Junta clínica y plan", "Revisión con un segundo modelo", "Verificando citas"]);
  const wait = i => secs => s.note(i, waitText(secs));

  try {
    s.start(0);
    const di = deidentify(raw.slice(0, 4000));
    const calcs = calcsBlock(di.text);
    s.done(0, di.removed.length ? "se quitaron " + di.removed.join(", ") : "sin identificadores detectados");

    // Imágenes
    const memos = [];
    if (images.length) {
      s.start(1);
      for (const im of images) {
        const m = await readOneImage(im, wait(1));
        if (m.phi) {
          s.fail(1, "la imagen muestra datos del paciente");
          out.hidden = false;
          out.innerHTML = `<div class="urgent">La imagen "${esc(im.name)}" muestra datos que pueden identificar al paciente (nombre, expediente, fecha de nacimiento o institución).</div>
            <p class="lead">Recórtelos, quite esta imagen con el botón Quitar y súbala de nuevo. Por privacidad, el análisis se detuvo aquí.</p>`;
          return;
        }
        memos.push(m);
      }
      s.done(1, memos.map(m => m.both ? "doble lectura" : "una lectura").join(", "));
    } else s.skip(1, "sin imágenes");
    const memo = memoText(memos);

    // Estructura
    s.start(2);
    const r1 = await client.chat({ system: P.CORE + "\n\n" + P.CASE_STRUCTURE, json: true, maxTokens: 2200,
      user: "CASO:\n" + di.text + (calcs ? "\n\n" + calcs : "") + (memo ? "\n\n" + memo : "") }, wait(2));
    let st;
    try { st = parseJSONLoose(r1.content); }
    catch { st = { resumen: di.text.slice(0, 1200), diferencial: [], bisagras: [], residuo: [], busquedas: [], preguntas: [] }; }
    const pendientes = (st.bisagras || []).filter(b => /PEND|INOBT/i.test(b.estado || ""));
    s.done(2, `${plural((st.diferencial || []).length, "hipótesis", "hipótesis")}, ${plural(pendientes.length, "dato pendiente", "datos pendientes")}`);

    if (st.urgencia) {
      out.hidden = false;
      out.innerHTML = `<div class="urgent">Posible urgencia: ${esc(st.mensaje_urgencia || "el cuadro descrito puede requerir atención inmediata.")}</div>
        <p class="lead">Por seguridad, el análisis se detuvo aquí. Si el paciente ya está atendido, puede continuar.</p>
        <div class="actions-row"><button type="button" class="btn btn-primary" id="caso-continuar">El paciente ya está atendido: continuar</button></div>`;
      await new Promise(res => { $("caso-continuar").onclick = res; });
      out.hidden = true;
    }

    // Evidencia
    s.start(3);
    let searches = (st.busquedas || []).filter(b => b && b.consulta).slice(0, 4);
    if (!searches.length) searches = [{ proposito: "guia", consulta: translateQuery(di.text.slice(0, 200)).query }];
    if (!searches.some(b => b.proposito === "guia")) searches[0] = { ...searches[0], proposito: "guia" };
    const focusMap = { guia: "guia", tratamiento: "caso_tx", diagnostico: "caso_dx" };
    const queries = searches.flatMap(b => buildQueries(b.consulta, { years: settings.YEARS_EVIDENCE, guideYears: 8, focus: focusMap[b.proposito] || "guia", retmax: 3,
      terms: Array.isArray(b.terminos) ? b.terminos.slice(0, 4) : [] }).map(q => ({ ...q, label: `${q.label}: ${b.consulta}` })));
    const ev = await sources.searchPubmed(queries, msg => s.note(3, msg));
    s.done(3, `${plural(ev.articles.length, "artículo pertinente", "artículos pertinentes")}${ev.offTopic.length ? `, ${ev.offTopic.length} fuera de tema descartados` : ""}${ev.retracted.length ? `, ${ev.retracted.length} retractados excluidos` : ""}`);

    s.start(4);
    let trials = [];
    try { trials = await sources.searchTrials(st.ensayos, { countryFirst: settings.COUNTRY, max: 6 }); s.done(4, `${trials.length} reclutando`); }
    catch (e) { s.fail(4, "no disponible"); }

    // Prueba clave (§3.5): sensibilidad y especificidad SOLO de la evidencia; el cálculo lo hace la página
    s.start(5);
    const forAI = ev.articles.slice(0, Math.min(8, settings.MAX_EVIDENCE_FOR_AI));
    const kt = await keyTest(st.prueba_clave, ev.articles, wait(5));
    if (kt.ok) { s.done(5, `${kt.prueba}: si positiva ${kt.res.postPos}%, si negativa ${kt.res.postNeg}%`); if (!forAI.includes(kt.article)) forAI.push(kt.article); }
    else s.skip(5, kt.why);
    const calcsAll = [calcs, kt.ok ? kt.text : ""].filter(Boolean).join("\n");

    // Junta + plan
    s.start(6);
    const structured = [
      "CASO ESTRUCTURADO:", st.resumen || "",
      st.marco_previo ? "Marco con el que llega: " + st.marco_previo : "",
      "Diferencial preliminar: " + (st.diferencial || []).map(d => `${d.entidad} (prueba: ${d.prueba || "?"})`).join("; "),
      "Residuo (no explicado): " + (st.residuo || []).join("; "),
      "Bisagras: " + (st.bisagras || []).map(b => `${b.dato} [${b.estado}]: ${b.por_que}`).join("; "),
      "", "TEXTO ORIGINAL (des-identificado, recortado):", di.text.slice(0, 1500), calcsAll, memo,
    ].filter(Boolean).join("\n");
    const r2 = await client.complete({ system: P.CORE + "\n\n" + P.CASE_BOARD, maxTokens: 2600,
      user: structured + "\n\n" + P.evidenceBlock(forAI) + "\n\n" + P.trialsBlock(trials.slice(0, 5)) }, "## 9", wait(6), n => s.note(6, `la respuesta se cortó, completando (${n})`));
    s.done(6, r2.model);

    // Revisión
    s.start(7);
    const ctx = { caseText: di.text, calcs: calcsAll, memoText: memo, articles: forAI };
    const rv = await reviewAnalysis(r2.content, ctx, wait(7));
    s.done(7, rv.verifier ? `${plural(rv.applied.length, "corrección", "correcciones")}, ${rv.pending.length} por verificar` : "segundo modelo no disponible");

    // Citas y presentación
    s.start(8);
    const an = analysisHTML(rv.text, forAI, trials);
    s.done(8, `${an.gate.used.length} verificadas${an.gate.removed.length ? `, ${an.gate.removed.length} eliminadas` : ""}`);

    const count = k => forAI.filter(a => a.level === k).length;
    const ficha = `<dl class="ficha">
      <dt>Evidencia usada</dt><dd>${plural(forAI.length, "artículo", "artículos")}: ${plural(count("guia"), "guía", "guías")}, ${plural(count("ma"), "metaanálisis o revisión sistemática", "metaanálisis o revisiones sistemáticas")}, ${plural(count("eca"), "ensayo aleatorizado", "ensayos aleatorizados")}</dd>
      <dt>Ensayos reclutando</dt><dd>${trials.length}${trials.some(t => t.local) ? `, ${trials.filter(t => t.local).length} con sede en ${esc(countryName())}` : ""}</dd>
      <dt>Imágenes</dt><dd>${memos.length ? memos.map(m => (m.both ? "doble lectura" : "una lectura") + " de " + esc(m.modalidad || m.name)).join("; ") : "ninguna"}</dd>
      <dt>Datos pendientes que cambian la conducta</dt><dd>${pendientes.length ? pendientes.map(b => esc(b.dato)).join("; ") : "ninguno"}</dd>
      <dt>Hallazgos sin explicar</dt><dd>${(st.residuo || []).length ? st.residuo.map(esc).join("; ") : "ninguno"}</dd>
      <dt>Prueba clave</dt><dd>${kt.ok ? `${esc(kt.prueba)} para ${esc(kt.entidad)}: de ${kt.pre}% a ${kt.res.postPos}% si positiva y ${kt.res.postNeg}% si negativa` : esc(kt.why)}</dd>
      <dt>Polifarmacia</dt><dd>${(st.polifarmacia || []).length ? plural(st.polifarmacia.length, "interacción a revisar", "interacciones a revisar") + ", abajo" : "no aplica o sin interacciones relevantes"}</dd>
      <dt>Exposiciones</dt><dd>${esc(st.exposiciones || "no reportado")}</dd>
      <dt>Estado funcional</dt><dd>${esc(st.funcional || "no reportado")}</dd>
      <dt>Metas de atención</dt><dd>${esc(st.metas_atencion || "no reportado")}</dd>
      <dt>Criterio paliativo</dt><dd>${st.paliativo?.activado ? "activado: " + esc(st.paliativo.motivo || "") + ". Conviene plantear en paralelo el plan de confort." : "no activado" + (st.paliativo?.motivo ? ": " + esc(st.paliativo.motivo) : "")}</dd>
      <dt>Revisión automática</dt><dd>${rv.verifier ? `${plural(rv.applied.length, "corrección aplicada", "correcciones aplicadas")}, ${plural(rv.pending.length, "punto por verificar", "puntos por verificar")}` : "solo comprobaciones de la página"}</dd>
      <dt>Citas</dt><dd>${an.gate.used.length} verificadas contra PubMed${an.gate.removed.length ? `, ${an.gate.removed.length} eliminadas` : ""}</dd>
      <dt>Modelos</dt><dd>${esc(r2.model)}${rv.verifier ? " redactó; " + esc(rv.verifier.model) + " revisó" : ""}</dd></dl>`;
    const ktHTML = kt.ok ? `<h2>Prueba clave, calculada por la página</h2>
      <p>${esc(kt.prueba)} para ${esc(kt.entidad)}. Probabilidad pre-prueba ${kt.pre}% (${esc(kt.base || "estimación del caso")}). Sensibilidad ${kt.sens}% y especificidad ${kt.esp}% según PMID <a class="cite" href="https://pubmed.ncbi.nlm.nih.gov/${kt.article.pmid}/" target="_blank" rel="noopener">${kt.article.pmid}</a>${kt.poblacion ? ", medidas en " + esc(kt.poblacion) : ""}.</p>
      <p>Si sale positiva: <strong>${kt.res.postPos}%</strong>. Si sale negativa: <strong>${kt.res.postNeg}%</strong>. Razones de verosimilitud: LR+ ${kt.res.lrPos === Infinity ? "∞" : kt.res.lrPos}, LR− ${kt.res.lrNeg}.</p>
      <p class="hint">La probabilidad pre-prueba es una estimación de la IA; cámbiela en Calculadoras → Bayes si su juicio clínico es otro. Si ningún resultado cruza su umbral para actuar, la prueba no cambia la conducta.</p>` : "";
    const ixHTML = (st.polifarmacia || []).length ? `<h2>Interacciones a revisar (5 o más fármacos)</h2><div class="table-wrap"><table><thead><tr><th>Par</th><th>Dirección</th><th>Efecto</th><th>Gravedad</th><th>Manejo</th></tr></thead><tbody>${
      st.polifarmacia.map(x => `<tr><td>${esc(x.par)}</td><td>${esc(x.direccion)}</td><td>${esc(x.efecto)}</td><td>${esc(x.gravedad)}</td><td>${esc(x.manejo)}</td></tr>`).join("")}</tbody></table></div>
      <p class="hint">Basado en el conocimiento del modelo, no en la ficha técnica: verifique cada par en la información para prescribir o en una base de interacciones.</p>` : "";
    const calcHTML = calcs ? `<h2>Cálculos hechos por la página, no por la IA</h2><ul>${calcs.split("\n- ").slice(1).map(c => `<li>${esc(c)}</li>`).join("")}</ul>` : "";
    st.preguntas = st.preguntas || [];
    const ask = (field, q) => { if (/no reportad/i.test(st[field] || "no reportado") && !st.preguntas.some(x => new RegExp(q.split(" ")[1], "i").test(x))) st.preguntas.push(q); };
    ask("exposiciones", "¿Qué trabajos ha tenido, incluidos los de hace décadas, y a qué estuvo expuesto (solventes, polvos, metales, pesticidas)?");
    ask("funcional", "¿Cómo es su estado funcional hoy y cómo era hace 3 y 6 meses?");
    ask("metas_atencion", "¿Qué metas de atención se han conversado con el paciente o la familia, y quién decide si él no puede?");
    const preguntas = (st.preguntas || []).length ? `<h2>Preguntas para completar el caso</h2><ul>${st.preguntas.map(q => `<li>${esc(q)}</li>`).join("")}</ul>` : "";

    lastCase = { structured, kt, analysis: rv.text.replace(/⟦\/?FIX⟧|⟦DEL⟧/g, ""), forAI, trials, ctx };
    out.hidden = false;
    out.innerHTML = `<div id="caso-imprimible">${draftBanner()}${ficha}${memoHTML(memos)}${an.html}${reviewHTML(rv)}${ktHTML}${ixHTML}${calcHTML}${preguntas}
      <details><summary><strong>Evidencia consultada: ${plural(ev.articles.length, "artículo", "artículos")} y ${plural(trials.length, "ensayo", "ensayos")}</strong></summary>
      ${evidenceListHTML(ev.articles, ev.retracted, "Artículos")}${trials.length ? '<h2 class="group-title">Ensayos clínicos reclutando</h2>' + trials.map(trialHTML).join("") : ""}
      ${logHTML(ev.log, "generada por IA a partir del caso")}</details></div>${actionsHTML("caso-imprimible")}`;
    $("caso-seguimiento").hidden = false; $("seg-resultado").hidden = true; $("seg-texto").value = "";
    out.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    onAuthError(e);
    out.hidden = false; out.innerHTML = `<div class="notice alert">No se pudo completar el análisis: ${esc(e.message)}</div>`;
  } finally { busy(btn, false); }
};

// Seguimiento (P8 del skill): solo lo que el dato nuevo toca, con revisión
$("seg-btn").onclick = async () => {
  const txt = $("seg-texto").value.trim(); const out = $("seg-resultado");
  if (!txt || !lastCase) return;
  const btn = $("seg-btn"); busy(btn, true, "Actualizando…");
  try {
    const di = deidentify(txt.slice(0, 2000));
    const extraCalcs = calcsBlock(di.text);
    const r = await client.complete({ system: P.CORE + "\n\n" + P.CASE_UPDATE, maxTokens: 1800,
      user: lastCase.structured.slice(0, 2500) + "\n\nANÁLISIS PREVIO (resumen):\n" + lastCase.analysis.slice(0, 4500) +
        "\n\n" + P.evidenceBlock(lastCase.forAI) + "\n\nDATO NUEVO O PREGUNTA:\n" + di.text + (extraCalcs ? "\n\n" + extraCalcs : "") },
      "## Confianza", secs => { btn.textContent = waitText(secs); });
    btn.textContent = "Revisando…";
    const ctx = { ...lastCase.ctx, caseText: lastCase.ctx.caseText + "\n\nDATO NUEVO:\n" + di.text, calcs: [lastCase.ctx.calcs, extraCalcs].filter(Boolean).join("\n") };
    const rv = await reviewAnalysis(r.content, ctx, secs => { btn.textContent = waitText(secs); });
    const an = analysisHTML(rv.text, lastCase.forAI, lastCase.trials);
    out.hidden = false;
    out.innerHTML = `<div id="seg-imprimible">${draftBanner()}${an.html}${reviewHTML(rv)}<p class="meta">Generado con ${esc(r.model)}.</p></div>${actionsHTML("seg-imprimible")}`;
    lastCase.analysis += "\n\nACTUALIZACIÓN:\n" + rv.text.replace(/⟦\/?FIX⟧|⟦DEL⟧/g, "");
    lastCase.ctx = ctx;
  } catch (e) { onAuthError(e); out.hidden = false; out.innerHTML = `<div class="notice alert">${esc(e.message)}</div>`; }
  finally { busy(btn, false); }
};

// =====================================================================
// BUSCAR EVIDENCIA (modos M2/M3): funciona sin IA
// =====================================================================
let lastEvidence = null;
async function runEvidence(queryOverride) {
  const text = $("ev-texto").value.trim(); if (!text && !queryOverride) return;
  const btn = $("ev-btn"); busy(btn, true, "Buscando…");
  const st = $("ev-estado"); $("ev-resultados").innerHTML = ""; $("ev-ia-zona").hidden = true; $("ev-ia-resultado").hidden = true;
  try {
    let q = { query: queryOverride, how: "editada por usted" };
    if (!queryOverride) { show(st, "Preparando la búsqueda en inglés…", ""); q = await toPubmedQuery(text); }
    $("ev-query").hidden = false; $("ev-query-input").value = q.query;
    if (q.unknown?.length) show(st, `Revise la búsqueda: no se tradujeron estas palabras: <strong>${esc(q.unknown.join(", "))}</strong>. Puede corregirlas y buscar de nuevo.`, "warn");
    else st.hidden = true;
    const ev = await sources.searchPubmed(buildQueries(q.query, { years: +$("ev-anios").value, focus: $("ev-enfoque").value }), msg => { btn.textContent = msg; });
    lastEvidence = { question: text || q.query, articles: ev.articles };
    $("ev-resultados").innerHTML = evidenceListHTML(ev.articles, ev.retracted) + logHTML(ev.log, q.how);
    if (ev.articles.length && settings.ACCESS_CODE) $("ev-ia-zona").hidden = false;
  } catch (e) { show(st, esc(e.message), "alert"); }
  finally { busy(btn, false); }
}
$("ev-form").addEventListener("submit", e => { e.preventDefault(); runEvidence(); });
$("ev-rebuscar").onclick = () => runEvidence($("ev-query-input").value.trim());

async function aiSummary({ btn, out, outId, system, user, articles, trials, endMarker }) {
  busy(btn, true, "Leyendo…");
  try {
    const r = await client.complete({ system, user, maxTokens: 2000 }, endMarker, secs => { btn.textContent = waitText(secs); });
    const issues = codeChecks(r.content, { articles });
    const an = analysisHTML(r.content, articles, trials);
    const flags = issues.length ? `<section class="review"><h2>Revisión automática</h2>${issues.map(i => `<div class="item"><p class="tipo">${esc(TIPOS[i.tipo] || i.tipo)}: verifíquelo</p><p>«${esc(i.cita)}»</p><p class="hint">${esc(i.explicacion)}</p></div>`).join("")}</section>` : "";
    out.hidden = false;
    out.innerHTML = `<div id="${outId}">${draftBanner()}${an.html}${flags}<p class="meta">Generado con ${esc(r.model)}; ${an.gate.used.length} citas verificadas contra PubMed.</p></div>${actionsHTML(outId)}`;
  } catch (e) { onAuthError(e); out.hidden = false; out.innerHTML = `<div class="notice alert">${esc(e.message)}</div>`; }
  finally { busy(btn, false); }
}
$("ev-ia-btn").onclick = () => {
  if (!lastEvidence) return;
  const items = lastEvidence.articles.slice(0, settings.MAX_EVIDENCE_FOR_AI);
  aiSummary({ btn: $("ev-ia-btn"), out: $("ev-ia-resultado"), outId: "ev-imprimible", articles: items, trials: [], endMarker: "## Confianza",
    system: P.CORE + "\n\n" + P.EVIDENCE_SYNTHESIS, user: "PREGUNTA: " + deidentify(lastEvidence.question).text + "\n\n" + P.evidenceBlock(items) });
};

// =====================================================================
// NOVEDADES (modo M4 / Track C)
// =====================================================================
let lastFrontier = null;
$("nov-form").addEventListener("submit", async e => {
  e.preventDefault();
  const text = $("nov-texto").value.trim(); if (!text) return;
  const btn = $("nov-btn"); busy(btn, true, "Buscando…");
  const st = $("nov-estado"); $("nov-resultados").innerHTML = ""; $("nov-ia-zona").hidden = true; $("nov-ia-resultado").hidden = true; st.hidden = true;
  try {
    const q = await toPubmedQuery(text);
    const qb = $("nov-query"); qb.hidden = false; qb.className = "query-box"; qb.innerHTML = `<p>Búsqueda usada, ${esc(q.how)}: <code>${esc(q.query)}</code></p>`;
    const years = settings.YEARS_FRONTIER;
    const [ev, trials, pre] = await Promise.all([
      sources.searchPubmed(buildQueries(q.query, { years, focus: "general", retmax: 5 }).filter(x => x.key !== "otros")),
      sources.searchTrials(q.query.replace(/["()]/g, "").replace(/\bAND\b|\bOR\b/g, " ").trim(), { countryFirst: settings.COUNTRY }).catch(() => []),
      sources.searchPreprints(q.query, { years }).catch(() => []),
    ]);
    lastFrontier = { topic: text, articles: ev.articles, trials };
    let h = `<p class="hint">Ventana: publicaciones de ${new Date().getFullYear() - years} a la fecha, ${today()}.</p>`;
    h += evidenceListHTML(ev.articles, ev.retracted, "Publicaciones recientes");
    h += `<h2 class="group-title">Ensayos clínicos reclutando, ${trials.length}</h2>` + (trials.length ? trials.map(trialHTML).join("") : "<p>Ninguno encontrado.</p>");
    h += `<h2 class="group-title">Preprints sin revisión por pares, ${pre.length}</h2>` + (pre.length ? pre.map(p =>
      `<div class="art"><div class="art-side"><span class="lvl">Preprint</span>N3, solo hipótesis</div><div><div class="t"><a href="${p.url}" target="_blank" rel="noopener">${esc(p.title)}</a></div><p class="m">${esc(p.date)}${p.doi ? ", DOI " + esc(p.doi) : ""}</p></div></div>`).join("") : "<p>Ninguno encontrado.</p>");
    h += logHTML(ev.log, q.how);
    $("nov-resultados").innerHTML = h;
    if ((ev.articles.length || trials.length) && settings.ACCESS_CODE) $("nov-ia-zona").hidden = false;
  } catch (e) { show(st, esc(e.message), "alert"); }
  finally { busy(btn, false); }
});
$("nov-ia-btn").onclick = () => {
  if (!lastFrontier) return;
  const items = lastFrontier.articles.slice(0, settings.MAX_EVIDENCE_FOR_AI);
  aiSummary({ btn: $("nov-ia-btn"), out: $("nov-ia-resultado"), outId: "nov-imprimible", articles: items, trials: lastFrontier.trials, endMarker: "Ventana",
    system: P.CORE + "\n\n" + P.FRONTIER, user: `TEMA: ${lastFrontier.topic}\nFECHA: ${today()}\n\n` + P.evidenceBlock(items) + "\n\n" + P.trialsBlock(lastFrontier.trials.slice(0, 8)) });
};

// =====================================================================
// CALCULADORAS
// =====================================================================
function renderCalculators() {
  const box = $("calc-lista"); let group = ""; let h = "";
  for (const c of CALCULATORS) {
    if (c.group !== group) { group = c.group; h += `<h2 class="calc-group">${esc(group)}</h2>`; }
    const fields = c.fields.map(f => {
      const id = `c-${c.id}-${f.id}`;
      if (f.type === "check") return `<label class="check"><input type="checkbox" id="${id}" data-f="${f.id}"> <span>${esc(f.label)}${f.pts && f.pts !== 1 ? ` <span class="unit">(${f.pts > 0 ? "+" : ""}${f.pts})</span>` : ""}</span></label>`;
      if (f.type === "select") return `<label for="${id}">${esc(f.label)}<select id="${id}" data-f="${f.id}">${f.options.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("")}</select></label>`;
      return `<label for="${id}">${esc(f.label)} ${f.unit ? `<span class="unit">${esc(f.unit)}</span>` : ""}<input type="text" inputmode="decimal" autocomplete="off" id="${id}" data-f="${f.id}"></label>`;
    }).join("");
    h += `<details class="calc" data-calc="${c.id}"><summary>${esc(c.name)}</summary><div class="calc-body">
      <div class="calc-fields">${fields}</div><div class="calc-out err" id="out-${c.id}" aria-live="polite">Escriba los datos.</div>
      <p class="calc-ref">Fuente: ${esc(c.ref)}</p></div></details>`;
  }
  box.innerHTML = h;
  box.addEventListener("input", e => {
    const d = e.target.closest("details.calc"); if (!d) return;
    const c = CALCULATORS.find(x => x.id === d.dataset.calc); const vals = {};
    d.querySelectorAll("[data-f]").forEach(el => { vals[el.dataset.f] = el.type === "checkbox" ? el.checked : String(el.value).replace(",", "."); });
    const r = c.compute(vals); const o = $("out-" + c.id);
    if (r.error) { o.className = "calc-out err"; o.textContent = r.error; return; }
    o.className = "calc-out " + (r.level === "info" ? "" : r.level || "");
    o.innerHTML = `<p class="big">${esc(r.result)}</p>` + (r.detail?.length ? `<ul>${r.detail.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
  });
}
renderCalculators();

// =====================================================================
// AJUSTES
// =====================================================================
function fillSettings() {
  $("aj-worker").value = settings.WORKER_URL || ""; $("aj-codigo").value = settings.ACCESS_CODE || ""; $("aj-pais").value = settings.COUNTRY || "Mexico";
  $("aj-enlace").value = personalLink() || "Guarde primero el código de acceso.";
}
$("aj-guardar").onclick = async () => {
  settings = { ...settings, WORKER_URL: $("aj-worker").value.trim().replace(/\/+$/, "") || settings.WORKER_URL,
    ACCESS_CODE: $("aj-codigo").value.trim(), COUNTRY: $("aj-pais").value.trim() || "Mexico" };
  const ok = saveSettings(pickSaved());
  show($("aj-estado"), ok ? "Guardado." : "Guardado solo para esta sesión: el navegador no permite almacenamiento.", ok ? "ok" : "warn");
  fillSettings(); refreshStatus();
};
$("aj-probar").onclick = async () => {
  const h = await refreshStatus();
  const t = h.tasks || {};
  show($("aj-estado"), h.ok
    ? `Conexión correcta. Redacta: ${esc((t.main || h.providers || []).join(", ") || "ninguno")}. Revisa: ${esc((t.verify || []).join(", ") || "no configurado")}. Imágenes: ${esc([...(t.vision_a || []).slice(0, 1), ...(t.vision_b || []).slice(0, 1)].join(" y ") || "no configurado")}. Clave de NCBI: ${h.ncbi_key ? "sí" : "no, es opcional"}.${h.version ? "" : " El Worker tiene una versión anterior: actualícelo para usar la revisión y las imágenes."}`
    : h.reason === "codigo" ? "El Worker respondió, pero el código de acceso no coincide." : "No se pudo conectar con el Worker.", h.ok ? "ok" : "alert");
};
$("aj-copiar").onclick = async () => {
  const link = personalLink(); if (!link) return;
  try { await navigator.clipboard.writeText(link); $("aj-copiar").textContent = "Copiado"; }
  catch { $("aj-enlace").select(); $("aj-copiar").textContent = "Selecciónelo y cópielo"; }
};

// ---------------- Inicio ----------------
readMagicLink();
selectTab(location.hash.slice(1) || "caso", false);
fillSettings();
refreshStatus();
