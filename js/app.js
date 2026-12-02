import { loadSettings, saveSettings } from "./config.js?v=1.1";
import { createClient, parseJSONLoose } from "./ai.js?v=1.1";
import { createSources, buildQueries } from "./sources.js?v=1.1";
import * as P from "./prompts.js?v=1.1";
import { deidentify } from "./deid.js?v=1.1";
import { translateQuery, looksSpanish } from "./dict.js?v=1.1";
import { citationGate, renderMarkdown } from "./markdown.js?v=1.1";
import { CALCULATORS } from "./calculators.js?v=1.1";
import { calcsBlock } from "./labs.js?v=1.1";
export const APP_VERSION = "1.1";

// ---------------- Estado y utilidades ----------------
let settings = loadSettings();
const client = createClient(() => settings);
const sources = createSources({ getText: client.getText, parseXML: t => new DOMParser().parseFromString(t, "text/xml") });
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const today = () => new Date().toLocaleDateString("es-MX", { year: "numeric", month: "long", day: "numeric" });

function show(el, html, cls) {
  el.hidden = false; if (html !== undefined) el.innerHTML = html;
  if (cls !== undefined) el.className = "notice" + (cls ? " " + cls : "");
}
function busy(btn, on, label) {
  btn.disabled = on;
  if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || "Trabajando…"; }
  else if (btn.dataset.label) btn.textContent = btn.dataset.label;
}

// Lista de pasos visible ("1. Estructurando el caso…")
function stepper(ol, labels) {
  ol.hidden = false; ol.innerHTML = labels.map(l => `<li>${esc(l)}</li>`).join("");
  const items = [...ol.children];
  return {
    start(i, extra) { items[i].className = "doing"; if (extra) items[i].textContent = labels[i] + " — " + extra; },
    done(i, extra) { items[i].className = "done"; items[i].textContent = labels[i] + (extra ? " — " + extra : ""); },
    fail(i, msg) { items[i].className = "fail"; items[i].textContent = labels[i] + " — " + msg; },
    note(i, msg) { items[i].textContent = labels[i] + " — " + msg; },
  };
}

// Traduce la pregunta a una búsqueda de PubMed: con IA si está disponible, si no con diccionario.
async function toPubmedQuery(text) {
  if (!looksSpanish(text)) return { query: text.trim(), how: "texto original" };
  if (client.hasAI()) {
    try {
      const r = await client.chat({ system: P.TRANSLATE_QUERY, user: text, maxTokens: 500 });
      const q = r.content.trim().split("\n").filter(Boolean).pop().replace(/^["'`]+|["'`]+$/g, "");
      if (q && q.length < 300) return { query: q, how: "traducida con IA" };
    } catch { /* se usa el diccionario */ }
  }
  const t = translateQuery(text);
  return { query: t.query, how: "traducida con diccionario", unknown: t.unknown };
}

function articleHTML(a) {
  const badge = `<span class="badge ${a.level}">${esc(a.levelLabel)}</span>`;
  const flags = a.flags.map(f => `<span class="badge ${/N3/.test(f) ? "n3" : "flag"}">${esc(f)}</span>`).join("");
  const doi = a.doi ? ` · <a href="https://doi.org/${esc(a.doi)}" target="_blank" rel="noopener">DOI</a>` : "";
  return `<div class="art">
    <div>${badge}${flags}</div>
    <div class="t"><a href="${a.url}" target="_blank" rel="noopener">${esc(a.title)}</a></div>
    <div class="m">${esc(a.authors)} · ${esc(a.journal)} · ${esc(a.year)} · PMID ${a.pmid}${doi} · Nivel inicial: ${esc(a.grade)}</div>
    <div class="s">${esc(a.snippet)}</div>
    <details><summary>Ver resumen completo</summary><pre>${esc(a.abstract || "Sin resumen")}</pre></details>
  </div>`;
}

function trialHTML(t) {
  return `<div class="art"><div><span class="badge">${esc(t.status)}</span>${t.local ? '<span class="badge guia">Sede en ' + esc(settings.COUNTRY) + "</span>" : ""}<span class="badge n3">N2 · investigación</span></div>
    <div class="t"><a href="${t.url}" target="_blank" rel="noopener">${esc(t.title)}</a></div>
    <div class="m">${t.nct} · ${esc(t.phase || "fase N/D")} · ${esc(t.countries.slice(0, 8).join(", ") || "sin países listados")}</div></div>`;
}

function evidenceListHTML(articles, retracted, title = "Artículos recuperados") {
  if (!articles.length) return `<div class="notice warn">No se encontraron artículos con esa búsqueda. Pruebe términos más generales o amplíe los años.</div>`;
  const groups = {};
  for (const a of articles) (groups[a.levelLabel] ||= []).push(a);
  let h = `<h3 class="group-title">${esc(title)} (${articles.length})</h3>`;
  for (const [g, list] of Object.entries(groups)) h += `<h4>${esc(g)} (${list.length})</h4>` + list.map(articleHTML).join("");
  if (retracted?.length) h += `<div class="notice warn">Se excluyeron ${retracted.length} artículo(s) retractado(s): ${retracted.map(r => "PMID " + r.pmid).join(", ")}.</div>`;
  h += `<p class="log">"Nivel inicial" es el punto de partida de GRADE según el diseño del estudio; no incluye la evaluación de sesgos, inconsistencia o imprecisión.</p>`;
  return h;
}

function logHTML(log, how) {
  return `<details class="log"><summary>Registro de búsqueda (para reproducirla)</summary><ul>${log.map(l =>
    `<li>${esc(l.label)}: ${l.error ? "error — " + esc(l.error) : `${l.found} encontrados, ${l.used} usados`}<br><code>${esc(l.term)}</code></li>`).join("")}</ul>
    <p>Consulta ${esc(how || "")} · PubMed · ${today()}</p></details>`;
}

// Renderiza la respuesta de la IA pasando por el filtro de citas.
function aiResultHTML(content, articles, trials, meta) {
  const gate = citationGate(content, new Set(articles.map(a => a.pmid)), new Set((trials || []).map(t => t.nct)));
  let h = `<div class="draft-banner">BORRADOR — apoyo a la decisión para revisión del médico tratante · ${today()}</div>`;
  h += renderMarkdown(gate.md);
  if (gate.removed.length) h += `<div class="notice warn">La IA mencionó ${gate.removed.length} referencia(s) que no estaban en la búsqueda (${esc(gate.removed.join(", "))}); se eliminaron porque no se pudieron verificar.</div>`;
  if (meta.truncated) h += `<div class="notice warn">La respuesta de la IA quedó incompleta (límite del plan gratuito). Puede volver a intentarlo en un minuto.</div>`;
  h += `<p class="meta">Generado con ${esc(meta.provider)} · ${esc(meta.model)} · ${gate.used.length} cita(s) verificadas contra PubMed.</p>`;
  return { html: h, gate };
}

function actionsHTML(id) {
  return `<div class="actions"><button class="small" data-print>🖨️ Imprimir</button><button class="small" data-copy="${id}">📋 Copiar texto</button></div>`;
}
document.addEventListener("click", async e => {
  if (e.target.matches("[data-print]")) window.print();
  if (e.target.matches("[data-copy]")) {
    const el = $(e.target.dataset.copy);
    try { await navigator.clipboard.writeText(el.innerText); e.target.textContent = "✔ Copiado"; }
    catch { e.target.textContent = "No se pudo copiar"; }
  }
});

// ---------------- Pestañas ----------------
document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll(".tabs button").forEach(x => x.setAttribute("aria-selected", x === b));
  document.querySelectorAll(".panel").forEach(p => p.hidden = p.id !== "tab-" + b.dataset.tab);
}));

// ---------------- Estado de conexión ----------------
async function refreshStatus() {
  const st = $("status");
  if (!settings.WORKER_URL) { st.textContent = "IA no configurada (búsquedas y calculadoras sí funcionan)"; st.className = "status bad"; return; }
  const h = await client.health();
  if (h.ok) { st.textContent = "IA conectada · " + (h.providers?.[0] || ""); st.className = "status ok"; }
  else { st.textContent = h.reason === "codigo" ? "Código de acceso incorrecto (Ajustes)" : "IA sin conexión"; st.className = "status bad"; }
  return h;
}

// =====================================================================
// ANALIZAR CASO (modo M1 del skill, condensado en 2 llamadas a la IA)
// =====================================================================
let lastCase = null;

const EJEMPLO = `Mujer de 63 años, internada por descontrol glucémico. DM2 de 15 años de evolución, HTA, dislipidemia.
Motivo: poliuria, polidipsia y pérdida de 7 kg en 3 meses (peso actual 64 kg, IMC 26.2; hace 1 año IMC 29). Refiere dolor epigástrico vago y heces claras ocasionales.
Laboratorios: glucosa 342 mg/dL, HbA1c 11.8% (hace 8 meses 7.4%), Cr 0.9 mg/dL, TG 280, HDL 38, ALT 52, AST 41, FA 310, GGT 280, bilirrubina total 1.9. Sin cetonuria. Lipasa normal.
Medicamentos: metformina 850 mg c/12 h, glimepirida 4 mg/día, losartán 50 mg/día, atorvastatina 20 mg/día, omeprazol.
En otra unidad le dijeron que "solo es mal apego a la dieta". Niega alcohol. Exfumadora (30 paquetes-año).`;

$("caso-ejemplo").onclick = () => { $("caso-texto").value = EJEMPLO; updateCounter(); };
const updateCounter = () => { const n = $("caso-texto").value.length; $("caso-contador").textContent = n ? `${n} caracteres${n > 4000 ? " — es largo: se recortará a 4,000" : ""}` : ""; };
$("caso-texto").addEventListener("input", updateCounter);

$("caso-btn").onclick = async () => {
  const raw = $("caso-texto").value.trim();
  const out = $("caso-resultado");
  if (raw.length < 40) { show(out, `<div class="notice warn">Describa el caso con más detalle (edad, motivo, evolución, laboratorios, medicamentos).</div>`); return; }
  if (!$("caso-privacidad").checked) { show(out, `<div class="notice warn">Marque la casilla de privacidad para continuar.</div>`); return; }
  if (!client.hasAI()) { show(out, `<div class="notice warn">El análisis de casos necesita la IA. Configure la dirección del Worker y el código en <strong>Ajustes</strong>. Mientras tanto puede usar "Buscar evidencia" y "Calculadoras".</div>`); return; }

  const btn = $("caso-btn"); busy(btn, true, "Analizando… (1–2 minutos)");
  out.hidden = true; $("caso-seguimiento").hidden = true;
  const s = stepper($("caso-pasos"), ["Protegiendo privacidad", "Estructurando el caso (IA)", "Buscando evidencia en PubMed", "Buscando ensayos clínicos", "Junta clínica y plan (IA)", "Verificando citas"]);
  const wait = i => secs => s.note(i, secs ? `límite gratuito: esperando ${secs} s` : "reintentando");

  try {
    // 1. Privacidad
    s.start(0);
    const di = deidentify(raw.slice(0, 4000));
    s.done(0, di.removed.length ? "se quitaron: " + di.removed.join(", ") : "sin identificadores detectados");

    // 2. Estructura (JSON)
    const calcs = calcsBlock(di.text);
    s.start(1);
    const r1 = await client.chat({ system: P.CORE + "\n\n" + P.CASE_STRUCTURE, user: "CASO:\n" + di.text + (calcs ? "\n\n" + calcs : ""), json: true, maxTokens: 1600 }, wait(1));
    let st;
    try { st = parseJSONLoose(r1.content); }
    catch { st = { resumen: di.text.slice(0, 1200), diferencial: [], bisagras: [], residuo: [], busquedas: [], preguntas: [] }; }
    s.done(1, `${(st.diferencial || []).length} hipótesis · ${(st.bisagras || []).filter(b => /PEND/i.test(b.estado)).length} datos pendientes`);

    if (st.urgencia) {
      show(out, `<div class="urgent">⚠️ POSIBLE URGENCIA: ${esc(st.mensaje_urgencia || "El cuadro descrito puede requerir atención inmediata.")}</div>
        <p>Por seguridad, el análisis se detuvo aquí. Si el paciente ya está siendo atendido, puede continuar.</p>
        <button class="primary" id="caso-continuar">El paciente ya está atendido: continuar el análisis</button>`);
      await new Promise(res => { $("caso-continuar").onclick = res; });
    }

    // 3. Evidencia
    s.start(2);
    let searches = (st.busquedas || []).filter(b => b && b.consulta).slice(0, 4);
    if (!searches.length) searches = [{ proposito: "guia", consulta: translateQuery(di.text.slice(0, 200)).query }];
    const focusMap = { guia: "guia", tratamiento: "caso_tx", diagnostico: "caso_dx" };
    const queries = searches.flatMap(b => buildQueries(b.consulta, { years: settings.YEARS_EVIDENCE, focus: focusMap[b.proposito] || "guia", retmax: 3 })
      .map(q => ({ ...q, label: `${q.label} · ${b.consulta}` })));
    const ev = await sources.searchPubmed(queries, msg => s.note(2, msg));
    s.done(2, `${ev.articles.length} artículos${ev.retracted.length ? `, ${ev.retracted.length} retractados excluidos` : ""}`);

    // 4. Ensayos
    s.start(3);
    let trials = [];
    try { trials = await sources.searchTrials(st.ensayos, { countryFirst: settings.COUNTRY, max: 6 }); s.done(3, `${trials.length} reclutando`); }
    catch (e) { s.fail(3, "no disponible (" + e.message + ")"); }

    // 5. Junta + plan
    s.start(4);
    const forAI = ev.articles.slice(0, Math.min(8, settings.MAX_EVIDENCE_FOR_AI));
    const structured = [
      "CASO ESTRUCTURADO:", st.resumen || "",
      st.marco_previo ? "Marco con el que llega: " + st.marco_previo : "",
      "Diferencial preliminar: " + (st.diferencial || []).map(d => `${d.entidad} (prueba: ${d.prueba || "?"})`).join("; "),
      "Residuo (no explicado): " + (st.residuo || []).join("; "),
      "Bisagras: " + (st.bisagras || []).map(b => `${b.dato} [${b.estado}] — ${b.por_que}`).join("; "),
      "", "TEXTO ORIGINAL (des-identificado, recortado):", di.text.slice(0, 1500),
      calcs,
    ].filter(x => x !== null).join("\n");
    const r2 = await client.complete({
      system: P.CORE + "\n\n" + P.CASE_BOARD,
      user: structured + "\n\n" + P.evidenceBlock(forAI) + "\n\n" + P.trialsBlock(trials.slice(0, 5)),
      maxTokens: 2600,
    }, "## 9", wait(4), n => s.note(4, `la respuesta se cortó, completando (${n})`));
    s.done(4, `${r2.provider}`);

    // 6. Citas + presentación
    s.start(5);
    const res = aiResultHTML(r2.content, forAI, trials, r2);
    s.done(5, `${res.gate.used.length} verificadas${res.gate.removed.length ? `, ${res.gate.removed.length} eliminadas` : ""}`);

    lastCase = { structured, analysis: r2.content, forAI, trials };
    const preguntas = (st.preguntas || []).length ? `<h3>Preguntas sugeridas para completar el caso</h3><ul>${st.preguntas.map(q => `<li>${esc(q)}</li>`).join("")}</ul>` : "";
    const calcHTML = calcs ? `<h3>Cálculos hechos por la página (no por la IA)</h3><ul>${calcs.split("\n- ").slice(1).map(c => `<li>${esc(c)}</li>`).join("")}</ul>` : "";
    show(out, `<div id="caso-imprimible">${res.html}${calcHTML}${preguntas}
      <details><summary><strong>Evidencia consultada y ensayos (${ev.articles.length} artículos, ${trials.length} ensayos)</strong></summary>
      ${evidenceListHTML(ev.articles, ev.retracted, "Artículos")}${trials.length ? '<h3 class="group-title">Ensayos clínicos reclutando</h3>' + trials.map(trialHTML).join("") : ""}
      ${logHTML(ev.log, "generada por IA a partir del caso")}</details></div>${actionsHTML("caso-imprimible")}`);
    $("caso-seguimiento").hidden = false; $("seg-resultado").hidden = true; $("seg-texto").value = "";
  } catch (e) {
    show(out, `<div class="notice alert">No se pudo completar el análisis: ${esc(e.message)}</div>`);
  } finally { busy(btn, false); }
};

// Seguimiento (modo M11 del skill: dato nuevo → qué cambia)
$("seg-btn").onclick = async () => {
  const txt = $("seg-texto").value.trim(); const out = $("seg-resultado");
  if (!txt || !lastCase) return;
  const btn = $("seg-btn"); busy(btn, true, "Actualizando…");
  try {
    const di = deidentify(txt.slice(0, 2000));
    const r = await client.complete({
      system: P.CORE + "\n\n" + P.CASE_UPDATE,
      user: lastCase.structured.slice(0, 2500) + "\n\nANÁLISIS PREVIO (resumen):\n" + lastCase.analysis.slice(0, 4500) +
        "\n\n" + P.evidenceBlock(lastCase.forAI) + "\n\nDATO NUEVO O PREGUNTA:\n" + di.text,
      maxTokens: 1800,
    }, "## Confianza", secs => { btn.textContent = secs ? `Límite gratuito: esperando ${secs} s` : "Reintentando…"; });
    const res = aiResultHTML(r.content, lastCase.forAI, lastCase.trials, r);
    show(out, `<div id="seg-imprimible">${res.html}</div>${actionsHTML("seg-imprimible")}`);
    lastCase.analysis += "\n\nACTUALIZACIÓN:\n" + r.content;
  } catch (e) { show(out, `<div class="notice alert">${esc(e.message)}</div>`); }
  finally { busy(btn, false); }
};

// =====================================================================
// BUSCAR EVIDENCIA (modos M2/M3) — funciona sin IA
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
    if (q.unknown?.length) show(st, `Revise la búsqueda: no se tradujeron estas palabras: <strong>${esc(q.unknown.join(", "))}</strong>. Puede corregirlas arriba y buscar de nuevo.`, "warn");
    else st.hidden = true;
    const focus = $("ev-enfoque").value, years = +$("ev-anios").value;
    const ev = await sources.searchPubmed(buildQueries(q.query, { years, focus }), msg => { btn.textContent = msg; });
    lastEvidence = { question: text || q.query, articles: ev.articles };
    $("ev-resultados").innerHTML = evidenceListHTML(ev.articles, ev.retracted) + logHTML(ev.log, q.how);
    if (ev.articles.length && client.hasAI()) $("ev-ia-zona").hidden = false;
  } catch (e) { show(st, esc(e.message), "alert"); }
  finally { busy(btn, false); }
}
$("ev-btn").onclick = () => runEvidence();
$("ev-texto").addEventListener("keydown", e => { if (e.key === "Enter") runEvidence(); });
$("ev-rebuscar").onclick = () => runEvidence($("ev-query-input").value.trim());

$("ev-ia-btn").onclick = async () => {
  if (!lastEvidence) return;
  const btn = $("ev-ia-btn"), out = $("ev-ia-resultado"); busy(btn, true, "Leyendo los estudios…");
  try {
    const items = lastEvidence.articles.slice(0, settings.MAX_EVIDENCE_FOR_AI);
    const r = await client.complete({ system: P.CORE + "\n\n" + P.EVIDENCE_SYNTHESIS, user: "PREGUNTA: " + deidentify(lastEvidence.question).text + "\n\n" + P.evidenceBlock(items), maxTokens: 2000 },
      "## Confianza", secs => { btn.textContent = secs ? `Límite gratuito: esperando ${secs} s` : "Reintentando…"; });
    const res = aiResultHTML(r.content, items, [], r);
    show(out, `<div id="ev-imprimible">${res.html}</div>${actionsHTML("ev-imprimible")}`);
  } catch (e) { show(out, `<div class="notice alert">${esc(e.message)}</div>`); }
  finally { busy(btn, false); }
};

// =====================================================================
// NOVEDADES (modo M4 / Track C)
// =====================================================================
let lastFrontier = null;
$("nov-btn").onclick = async () => {
  const text = $("nov-texto").value.trim(); if (!text) return;
  const btn = $("nov-btn"); busy(btn, true, "Buscando…");
  const st = $("nov-estado"); $("nov-resultados").innerHTML = ""; $("nov-ia-zona").hidden = true; $("nov-ia-resultado").hidden = true; st.hidden = true;
  try {
    const q = await toPubmedQuery(text);
    show($("nov-query"), `Búsqueda usada (${esc(q.how)}): <code>${esc(q.query)}</code>`, ""); $("nov-query").className = "query-box";
    const years = settings.YEARS_FRONTIER;
    const [ev, trials, pre] = await Promise.all([
      sources.searchPubmed(buildQueries(q.query, { years, focus: "general", retmax: 5 }).filter(x => x.key !== "otros")),
      sources.searchTrials(q.query.replace(/["()]/g, "").replace(/\bAND\b|\bOR\b/g, " ").trim(), { countryFirst: settings.COUNTRY }).catch(() => []),
      sources.searchPreprints(q.query, { years }).catch(() => []),
    ]);
    lastFrontier = { topic: text, articles: ev.articles, trials };
    let h = `<p class="hint">Ventana: publicaciones de ${new Date().getFullYear() - years} a la fecha (${today()}).</p>`;
    h += evidenceListHTML(ev.articles, ev.retracted, "Publicaciones recientes");
    h += `<h3 class="group-title">Ensayos clínicos reclutando (${trials.length})</h3>` + (trials.length ? trials.map(trialHTML).join("") : "<p>Ninguno encontrado.</p>");
    h += `<h3 class="group-title">Preprints — sin revisión por pares (${pre.length})</h3>` +
      (pre.length ? pre.map(p => `<div class="art"><span class="badge n3">N3 · preprint</span><div class="t"><a href="${p.url}" target="_blank" rel="noopener">${esc(p.title)}</a></div><div class="m">${esc(p.date)}${p.doi ? " · DOI " + esc(p.doi) : ""}</div></div>`).join("") : "<p>Ninguno encontrado.</p>");
    h += logHTML(ev.log, q.how);
    $("nov-resultados").innerHTML = h;
    if ((ev.articles.length || trials.length) && client.hasAI()) $("nov-ia-zona").hidden = false;
  } catch (e) { show(st, esc(e.message), "alert"); }
  finally { busy(btn, false); }
};
$("nov-ia-btn").onclick = async () => {
  if (!lastFrontier) return;
  const btn = $("nov-ia-btn"), out = $("nov-ia-resultado"); busy(btn, true, "Resumiendo…");
  try {
    const items = lastFrontier.articles.slice(0, settings.MAX_EVIDENCE_FOR_AI);
    const r = await client.complete({ system: P.CORE + "\n\n" + P.FRONTIER,
      user: `TEMA: ${lastFrontier.topic}\nFECHA: ${today()}\n\n` + P.evidenceBlock(items) + "\n\n" + P.trialsBlock(lastFrontier.trials.slice(0, 8)), maxTokens: 1800 },
      "Ventana", secs => { btn.textContent = secs ? `Límite gratuito: esperando ${secs} s` : "Reintentando…"; });
    const res = aiResultHTML(r.content, items, lastFrontier.trials, r);
    show(out, `<div id="nov-imprimible">${res.html}</div>${actionsHTML("nov-imprimible")}`);
  } catch (e) { show(out, `<div class="notice alert">${esc(e.message)}</div>`); }
  finally { busy(btn, false); }
};

// =====================================================================
// CALCULADORAS
// =====================================================================
function renderCalculators() {
  const box = $("calc-lista"); let group = ""; let h = "";
  for (const c of CALCULATORS) {
    if (c.group !== group) { group = c.group; h += `<h3 class="calc-group">${esc(group)}</h3>`; }
    const fields = c.fields.map(f => {
      const id = `c-${c.id}-${f.id}`;
      if (f.type === "check") return `<label class="check"><input type="checkbox" id="${id}" data-f="${f.id}"> ${esc(f.label)}${f.pts && f.pts !== 1 ? ` <span class="unit">(${f.pts > 0 ? "+" : ""}${f.pts})</span>` : ""}</label>`;
      if (f.type === "select") return `<label>${esc(f.label)}<select id="${id}" data-f="${f.id}">${f.options.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("")}</select></label>`;
      return `<label>${esc(f.label)} ${f.unit ? `<span class="unit">(${esc(f.unit)})</span>` : ""}<input type="number" step="any" inputmode="decimal" id="${id}" data-f="${f.id}"></label>`;
    }).join("");
    h += `<details class="calc" data-calc="${c.id}"><summary>${esc(c.name)}</summary><div class="calc-body">
      <div class="calc-fields">${fields}</div><div class="calc-out err" id="out-${c.id}">Escriba los datos.</div>
      <div class="calc-ref">Fuente: ${esc(c.ref)}</div></div></details>`;
  }
  box.innerHTML = h;
  box.addEventListener("input", e => {
    const d = e.target.closest("details.calc"); if (!d) return;
    const c = CALCULATORS.find(x => x.id === d.dataset.calc); const vals = {};
    d.querySelectorAll("[data-f]").forEach(el => { vals[el.dataset.f] = el.type === "checkbox" ? el.checked : el.value; });
    const r = c.compute(vals); const o = $("out-" + c.id);
    if (r.error) { o.className = "calc-out err"; o.textContent = r.error; return; }
    o.className = "calc-out " + (r.level || "");
    o.innerHTML = esc(r.result) + (r.detail?.length ? `<ul>${r.detail.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
  });
}
renderCalculators();

// =====================================================================
// AJUSTES
// =====================================================================
function fillSettings() {
  $("aj-worker").value = settings.WORKER_URL || ""; $("aj-codigo").value = settings.ACCESS_CODE || ""; $("aj-pais").value = settings.COUNTRY || "Mexico";
}
$("aj-guardar").onclick = async () => {
  settings = { ...settings, WORKER_URL: $("aj-worker").value.trim().replace(/\/+$/, ""), ACCESS_CODE: $("aj-codigo").value.trim(), COUNTRY: $("aj-pais").value.trim() || "Mexico" };
  const ok = saveSettings({ WORKER_URL: settings.WORKER_URL, ACCESS_CODE: settings.ACCESS_CODE, COUNTRY: settings.COUNTRY });
  show($("aj-estado"), ok ? "Guardado." : "Guardado solo para esta sesión (el navegador no permite almacenamiento).", ok ? "ok" : "warn");
  refreshStatus();
};
$("aj-probar").onclick = async () => {
  const h = await refreshStatus();
  if (!settings.WORKER_URL) return show($("aj-estado"), "Primero escriba la dirección del Worker y guarde.", "warn");
  show($("aj-estado"), h?.ok ? `Conexión correcta. Proveedores: ${esc((h.providers || []).join(", ") || "ninguno")}. Clave de NCBI: ${h.ncbi_key ? "sí" : "no (opcional)"}.`
    : h?.reason === "codigo" ? "El Worker respondió, pero el código de acceso no coincide." : "No se pudo conectar con el Worker. Revise la dirección.", h?.ok ? "ok" : "alert");
};

fillSettings();
refreshStatus();
