import { loadSettings, saveSettings } from "./config.js?v=3.21";
import { createClient, parseJSONLoose } from "./ai.js?v=3.21";
import { createSources, buildQueries, labelInteractions, instrumentFor } from "./sources.js?v=3.21";
import * as P from "./prompts.js?v=3.21";
import { deidentify } from "./deid.js?v=3.21";
import { NOT_EXPERIMENTAL, PROBLEM, patternSearches, patternKeyTest } from "./patterns.js?v=3.21";
import { ROLE_IDS, TASKS, catOf, getAssign, setAssign, resetAssign, repGet, repUpdate, repScore, repReset, repSeedFromExam, examGet, examSet, examReset, bestAssignment } from "./roles.js?v=3.21";
import { EXAM_CASES, scoreExam } from "./exam.js?v=3.21";
import { createVademecum, createMexico, classOf, EMBARAZO, sanitizeFicha, findDrugNames, SECTIONS, COFEPRIS_VISOR } from "./vademecum.js?v=3.21";
import { fetchCitations, impactText, keyFindings, pubmedSearchURL, toBibTeX, toRIS, vancouver, sameFigures, sortArticles } from "./scholar.js?v=3.21";
import { safetyFixes } from "./safety.js?v=3.21";
import { drugsFromText, translateQuery, looksSpanish, DRUG_NAMES, drugNamesEN } from "./dict.js?v=3.21";
import { citationGate, renderMarkdown } from "./markdown.js?v=3.21";
import { CALCULATORS, runCalculator } from "./calculators.js?v=3.21";
import { calcsBlock, bayes, criticalMissing, gradeAssess, GRADE_SYM } from "./labs.js?v=3.21";
import { calibrationCheck, doseLock, refutedCiteClaim, removesClinicalContent, isPatientClaim, codeChecks, applyFixes, findLoose, quoteGate, statGate } from "./verify.js?v=3.21";
import { shrinkImage } from "./images.js?v=3.21";
export const APP_VERSION = "3.21";

// ---------------- Estado y utilidades ----------------
let settings = loadSettings();
const client = createClient(() => settings);
const sources = createSources({ getText: client.getText, parseXML: t => new DOMParser().parseFromString(t, "text/xml") });
const $ = id => document.getElementById(id);
const metaLine = (...parts) => parts.map(x => String(x ?? "").trim().replace(/\.+$/, "")).filter(Boolean).join(". ");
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
const waitText = secs => secs ? `Límite gratuito: esperando ${secs} s` : "Esperando respuesta de los modelos…";

function stepper(ol, labels) {
  ol.hidden = false; ol.innerHTML = labels.map(l => `<li><span class="st-name">${esc(l)}</span></li>`).join("");
  const items = [...ol.children];
  // Nombre del paso y, debajo, su resultado; los ": " quedan en el texto para lectores de pantalla y para copiar.
  const set = (i, cls, extra) => { items[i].className = cls;
    items[i].innerHTML = `<span class="st-name">${esc(labels[i])}</span>${extra ? `<span class="st-sep">: </span><span class="st-note">${esc(extra)}</span>` : ""}`; };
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
  if (h.ok) { st.textContent = "IA lista"; st.className = "status ok"; band.hidden = true; if (h.tasks) setCouncil(h.tasks); if (Array.isArray(h.compact_tasks)) COMPACT = new Set(h.compact_tasks); }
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
  try { btn.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch { /* */ } // en el celular, la pestaña activa siempre visible
}
document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => selectTab(b.dataset.tab)));
window.addEventListener("hashchange", () => {
  if (readMagicLink()) { fillSettings(); refreshStatus(); }
  selectTab(location.hash.slice(1), false);
});

// ---------------- Presentación de evidencia ----------------
async function toPubmedQuery(text) {
  // Se deja tal cual solo si ya es inglés (palabras en inglés o sintaxis de PubMed); una palabra sola en español
  // como «dislipidemia» no lleva acentos y antes se buscaba sin traducir.
  const english = /\[[a-z]+\]|\b(and|or|not|of|the|with|for|in|treatment|therapy|patients|disease)\b/i.test(text) || translateQuery(text).query.trim().toLowerCase() === text.trim().toLowerCase() && /(tion|ism|emia|itis|osis|ology|ics|ers?)\b/i.test(text) && !/(ción|cion|ía|ia|ismo|ica|ico|osa|oso)\b/i.test(text);
  if (!looksSpanish(text) && english) return { query: text.trim(), how: "texto original" };
  if (client.hasAI() && settings.ACCESS_CODE) {
    try {
      const r = await client.chat({ system: P.TRANSLATE_QUERY, user: text, maxTokens: 500 });
      const q = r.content.trim().split("\n").filter(Boolean).pop().replace(/^["'`]+|["'`]+$/g, "");
      if (q && q.length < 300 && !/[«»:]|^#/.test(q) && /[a-z]{3}/i.test(q)) return { query: q, how: "traducida con IA" };
    } catch (e) { onAuthError(e); }
  }
  const t = translateQuery(text);
  return { query: t.query, how: "traducida con diccionario", unknown: t.unknown };
}

const fmtDate = iso => { const [y, m, d] = String(iso).split("-"); return d ? `${+d}/${+m}/${y}` : iso; };
const daysAgo = iso => Math.max(0, Math.round((Date.now() - new Date(iso + "T12:00:00").getTime()) / 864e5));
// Artículos vistos en esta sesión (para copiar la cita o agregarlos a la selección sin volver a buscarlos).
const ARTS = new Map();
const TIER = { 2: "Revista de primer nivel", 1: "Revista mexicana indexada" };
function articleHTML(a, { tools = true } = {}) {
  if (a.pmid) ARTS.set(String(a.pmid), a);
  const doi = a.doi ? `, <a href="https://doi.org/${esc(a.doi)}" target="_blank" rel="noopener">DOI</a>` : "";
  const kf = keyFindings(a.abstract);
  const picked = a.pmid && selLoad().some(x => x.pmid === a.pmid);
  return `<div class="art" data-pmid="${esc(a.pmid || "")}">
    <div class="art-side"><span class="lvl">${esc(a.levelLabel)}</span>${esc(a.year)}<br>${esc(a.grade)}<br>Nivel máximo ${esc(a.ntier)}${a.entrez ? `<br>En PubMed desde ${esc(fmtDate(a.entrez))}` : ""}${a.tier ? `<span class="tier tier-${a.tier}">${TIER[a.tier]}</span>` : ""}${a.flags.map(f => `<span class="flag">${esc(f)}</span>`).join("")}</div>
    <div>
      <div class="t"><a href="${a.url}" target="_blank" rel="noopener">${esc(a.title)}</a></div>
      <p class="m">${esc(metaLine(a.authors, a.journal + (a.year ? ", " + a.year : ""), "PMID " + a.pmid))}${doi}${a.pmcUrl ? `, <a href="${a.pmcUrl}" target="_blank" rel="noopener">texto completo gratuito (PMC)</a>` : ""}</p>
      ${a.society ? `<p class="m">Autor institucional: ${esc(a.society)}</p>` : ""}
      <p class="m impact" id="imp-${esc(a.pmid || "")}"></p>
      <p class="s">${esc(a.snippet)}</p>
      ${kf.length ? `<details><summary>Cifras textuales del resumen, para diapositivas</summary><ul class="kf">${kf.map(x => kfItem(x)).join("")}</ul><p class="hint">${kf.some(x => KF_ES.get(x)) ? "Traducción automática con las cifras comprobadas una por una contra el original (debajo, en inglés). Cite el artículo al usarlas." : "Copiadas tal cual del resumen en PubMed; cite el artículo al usarlas."}</p></details>` : ""}
      <details><summary>Ver resumen completo</summary><pre>${esc(a.abstract || "Sin resumen")}</pre></details>
      ${tools && a.pmid ? `<div class="art-tools"><button type="button" class="btn btn-small" data-cite="${esc(a.pmid)}">Copiar cita (Vancouver)</button><button type="button" class="btn btn-small" data-pick="${esc(a.pmid)}" aria-pressed="${picked}">${picked ? "En mi selección" : "Agregar a mi selección"}</button></div>` : ""}
    </div></div>`;
}
// Cifras para diapositivas en español: una sola consulta por búsqueda; cada traducción se acepta solo si conserva
// exactamente las mismas cifras que el original (si no, se muestra el original en inglés). Se guardan en este navegador.
const KF_KEY = "ac-cifras-es";
const KF_ES = new Map((() => { try { return JSON.parse(localStorage.getItem(KF_KEY) || "[]"); } catch { return []; } })());
const kfId = x => { let h = 0; for (const c of x) h = (h * 31 + c.charCodeAt(0)) | 0; return "kf" + (h >>> 0).toString(36); };
const kfItem = x => { const es = KF_ES.get(x);
  return es ? `<li data-kf="${kfId(x)}">${esc(es)}<span class="kf-orig" lang="en">${esc(x)}</span></li>` : `<li lang="en" data-kf="${kfId(x)}">${esc(x)}</li>`; };
async function translateFigures(articles, note) {
  const todo = [...new Set(articles.flatMap(a => keyFindings(a.abstract)))].filter(x => !KF_ES.has(x)).slice(0, 30);
  if (!todo.length || !client.hasAI() || !settings.ACCESS_CODE) return;
  if (note) note.textContent = "Traduciendo las cifras para diapositivas al español…";
  try {
    const r = await client.chat({ system: P.TRANSLATE_FIGURES, json: true, maxTokens: 2500, user: JSON.stringify({ frases: todo }), deadline: Date.now() + 90000 });
    const t = parseJSONLoose(r.content).t || []; let ok = 0, bad = 0;
    todo.forEach((x, i) => { const es = String(t[i] || "").trim(); if (es && sameFigures(x, es)) { KF_ES.set(x, es); ok++; } else bad++; });
    try { localStorage.setItem(KF_KEY, JSON.stringify([...KF_ES].slice(-600))); } catch { /* almacenamiento lleno */ }
    for (const li of document.querySelectorAll("li[data-kf]")) { const x = li.querySelector(".kf-orig")?.textContent ?? li.textContent; if (KF_ES.has(x) && !li.querySelector(".kf-orig")) li.outerHTML = kfItem(x); }
    if (note) note.textContent = bad ? `${plural(ok, "cifra traducida", "cifras traducidas")}; ${plural(bad, "quedó", "quedaron")} en inglés porque la traducción cambiaba algún número.` : "";
  } catch (e) { onAuthError(e); if (note) note.textContent = "No se pudieron traducir las cifras ahora; se muestran en inglés."; }
}
// Impacto de los artículos mostrados (NIH iCite; respaldo Europe PMC). Llega después; no retrasa los resultados.
async function fillImpact(articles) {
  try {
    const m = await fetchCitations(articles.map(a => a.pmid), (u, k) => client.getText(u, k));
    for (const a of articles) { const c = m.get(String(a.pmid)); a.impact = c || null; for (const el of document.querySelectorAll(`[id="imp-${a.pmid}"]`)) if (c) el.textContent = impactText(c); }
  } catch { /* sin datos de impacto: no es indispensable */ }
  IMPACT_READY = true;
}
let IMPACT_READY = false;
// Selección para presentaciones (se guarda en este navegador).
const SEL_KEY = "ac-seleccion";
function selLoad() { try { return JSON.parse(localStorage.getItem(SEL_KEY) || "[]"); } catch { return []; } }
function selSave(v) { try { localStorage.setItem(SEL_KEY, JSON.stringify(v)); return true; } catch { return false; } }
function selRender() {
  const L = selLoad();
  document.querySelectorAll(".sel-zona").forEach(box => { box.hidden = false; box.innerHTML = `<details class="fold"${L.length ? "" : ""}><summary>Mi selección para presentaciones: ${plural(L.length, "artículo", "artículos")}</summary>
    ${L.length ? `<ol class="sel-list">${L.map(a => `<li>${esc(vancouver(a))} <button type="button" class="btn btn-small btn-quiet" data-unpick="${esc(a.pmid)}">Quitar</button></li>`).join("")}</ol>
    <div class="actions-row"><button type="button" class="btn btn-small" data-sel="copy">Copiar lista (Vancouver)</button><button type="button" class="btn btn-small" data-sel="ris">Descargar para Zotero o EndNote (.ris)</button><button type="button" class="btn btn-small" data-sel="bib">Descargar BibTeX (.bib)</button><button type="button" class="btn btn-small btn-quiet" data-sel="clear">Vaciar selección</button></div>
    <p class="hint">Las citas se arman con los datos de PubMed (autores, revista, año, volumen, páginas, DOI y PMID). Verifique el formato que pida cada congreso.</p>`
    : `<p class="hint">Use «Agregar a mi selección» en cualquier artículo de la Biblioteca, de Novedades o de un análisis de caso. Aquí podrá copiar la lista con citas en formato Vancouver o descargarla para Zotero, EndNote o Mendeley.</p>`}</details>`; });
}
function download(name, text, type) { const b = new Blob([text], { type }); const u = URL.createObjectURL(b); const a = document.createElement("a"); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 2000); }
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-cite],[data-pick],[data-unpick],[data-sel]"); if (!b) return;
  if (b.dataset.cite) { const a = ARTS.get(b.dataset.cite); if (!a) return; try { await navigator.clipboard.writeText(vancouver(a)); b.textContent = "Cita copiada"; } catch { b.textContent = "No se pudo copiar"; } return; }
  if (b.dataset.pick) {
    const a = ARTS.get(b.dataset.pick); if (!a) return; let L = selLoad();
    const keep = ({ pmid, title, journal, year, month, volume, issue, pages, doi, authors, authorList, url, abstract }) => ({ pmid, title, journal, year, month, volume, issue, pages, doi, authors, authorList, url, abstract });
    if (L.some(x => x.pmid === a.pmid)) { L = L.filter(x => x.pmid !== a.pmid); b.textContent = "Agregar a mi selección"; b.setAttribute("aria-pressed", "false"); }
    else { L.push(keep(a)); b.textContent = "En mi selección"; b.setAttribute("aria-pressed", "true"); }
    selSave(L); selRender(); return;
  }
  if (b.dataset.unpick) { selSave(selLoad().filter(x => x.pmid !== b.dataset.unpick)); selRender(); document.querySelectorAll(`[data-pick="${b.dataset.unpick}"]`).forEach(x => { x.textContent = "Agregar a mi selección"; x.setAttribute("aria-pressed", "false"); }); return; }
  const L = selLoad(); const stamp = new Date().toISOString().slice(0, 10);
  if (b.dataset.sel === "copy") { try { await navigator.clipboard.writeText(L.map((a, i) => `${i + 1}. ${vancouver(a)}`).join("\n")); b.textContent = "Lista copiada"; } catch { b.textContent = "No se pudo copiar"; } }
  if (b.dataset.sel === "ris") download(`seleccion-${stamp}.ris`, toRIS(L), "application/x-research-info-systems");
  if (b.dataset.sel === "bib") download(`seleccion-${stamp}.bib`, toBibTeX(L), "application/x-bibtex");
  if (b.dataset.sel === "clear") { selSave([]); selRender(); document.querySelectorAll("[data-pick]").forEach(x => { x.textContent = "Agregar a mi selección"; x.setAttribute("aria-pressed", "false"); }); }
});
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
// Enlaces para abrir cada búsqueda exacta en PubMed: verificar, ampliar o ver todos los resultados.
function verifyLinksHTML(log) {
  const ok = (log || []).filter(l => !l.error && l.term);
  return ok.length ? `<p class="verify-links"><strong>Verificar en PubMed:</strong> ${ok.map(l => `<a href="${pubmedSearchURL(l.term)}" target="_blank" rel="noopener">${esc(l.label)} (${l.found})</a>`).join(" ")}</p>` : "";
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
  dosis_sin_verificar: "Dosis o umbral sin verificar", omision_peligrosa: "Omisión peligrosa", contraindicacion: "Contraindicación o riesgo para el paciente", cita_desviada: "La cita no dice eso", frase_no_textual: "Frase que no está en el resumen",
  calibracion: "Confianza mal calibrada" };

// Consejo de revisores (fase P7 del skill, ampliada): tres modelos de familias distintas al redactor
// revisan por separado con la misma lista, sin verse entre sí. La página agrupa lo que señalan:
//  - 2 o más revisores coinciden → se corrige automáticamente;
//  - lo que detectó el código de la página → se corrige si algún revisor propone el arreglo;
//  - una sola voz → no se toca: se muestra para que el médico decida.
// El consejo se arma con las tareas que ofrece el Worker (verify y council_*): agregar un revisor más
// es solo agregar "council_e" en la variable PROVIDERS de Cloudflare.
// Consejo: cada función (rol) la cumple el modelo que le asignó el examen de revisores (o la suposición inicial).
const STORE = (() => { try { return globalThis.localStorage || null; } catch { return null; } })() || { getItem: () => null, setItem() {}, removeItem() {} };
let AVAILABLE = null; // tareas del consejo que el Worker ofrece (null = todavía no se consultó)
function buildCouncil() {
  const map = getAssign(STORE).map;
  return ROLE_IDS.map(role => [map[role], role]).filter(([task]) => !AVAILABLE || AVAILABLE.includes(task))
    .map(([task, role], i) => [task, `Revisor ${i + 1} (${P.ROLES[role][0]})`, role]);
}
let COUNCIL = buildCouncil();
let COMPACT = new Set(["council_c", "council_e", "council_f"]); // revisores de GitHub Models: consulta corta
function setCouncil(tasks) {
  const t = Object.keys(tasks || {}).filter(k => (k === "verify" || /^council_/.test(k)) && (tasks[k] || []).length);
  if (t.length) { AVAILABLE = t; COUNCIL = buildCouncil(); }
}
// Cada frase con PMID se compara con el artículo citado; las citas que no sustentan lo dicho se retiran ANTES del consejo.
async function citeCheck(content, articles, onWait, deadline = 0) {
  const byId = new Map((articles || []).map(a => [String(a.pmid), a]));
  const pairs = [];
  for (const line of content.split("\n")) {
    if (!/PMID/i.test(line)) continue;
    const ids = [...line.matchAll(/PMID\s*:?\s*([\d,\s]+)/gi)].flatMap(m => m[1].split(/[,\s]+/)).filter(id => byId.has(id));
    for (const id of new Set(ids)) if (pairs.length < 14) pairs.push({ line, id });
  }
  if (!pairs.length) return { text: content, removed: [] };
  let res = [];
  try {
    const list = pairs.map((p, i) => { const a = byId.get(p.id); return `${i + 1}. FRASE: «${p.line.replace(/\s+/g, " ").trim().slice(0, 400)}»\n   ARTÍCULO PMID ${p.id}: ${a.title}. ${String(a.abstract || a.snippet || "").slice(0, 500)}`; }).join("\n");
    const r = await client.chat({ task: "verify", system: P.CITE_CHECK, json: true, maxTokens: 1500, user: list, deadline }, onWait);
    res = parseJSONLoose(r.content).resultados || [];
  } catch { return { text: content, removed: [] }; }
  let text = content; const removed = [];
  for (const x of res) {
    const p = pairs[(+x.n || 0) - 1]; if (!p || x.sustenta !== false) continue;
    const lines = text.split("\n"); const k = lines.findIndex(l => l === p.line || (l.includes(p.id) && findLoose(l, p.line.slice(0, 60)) !== -1));
    if (k === -1) continue;
    let l = lines[k];
    l = l.replace(new RegExp(`(PMID\\s*:?\\s*)?${p.id}\\b\\s*,?\\s*`, "g"), (m, pre) => pre && /PMID/i.test(pre) ? "PMID " : "")
      .replace(/PMID\s*:?\s*(?=[)\]]|,|;|$)/gi, "").replace(/\(\s*[,;]?\s*\)|\[\s*[,;]?\s*\]/g, "").replace(/,\s*([)\]])/g, "$1").replace(/\s{2,}/g, " ");
    lines[k] = l; text = lines.join("\n");
    p.line = l; pairs.forEach(q => { if (q !== p && q.line === lines[k]) q.line = l; });
    removed.push({ id: p.id, title: byId.get(p.id).title, motivo: x.motivo || "" });
  }
  return { text, removed };
}

// Topes de tiempo del consejo: la revisión nunca puede dejar al médico sin resultado.
const REVIEW_BUDGET = { cites: 120000, council: 420000, replica: 150000 };

// Veto clínico: un error grave señalado por una sola voz se corrige sin esperar votos si la página puede verificarlo:
// la corrección solo agrega (no quita contenido clínico), o borra un "dato" del paciente que de verdad no está en el caso.
const CRITICAL = /dato_inventado|contradice_calculo|contradice_contexto|contraindicacion|omision_peligrosa|dosis_sin_verificar|descartado_sin_dato/;
function clinicalVeto(c, fix, ctx) {
  if (!CRITICAL.test(c.tipo || "") || !fix) return false;
  const repu = repScore(STORE, fix.by, catOf(c.tipo)); if (repu !== null && repu < 0.6) return false; // veta solo quien acierta mucho más de lo que objeta en falso en ese tema
  const rep = (fix.reemplazo || "").trim();
  if (rep && !removesClinicalContent(fix.cita, rep).length) return true; // aditiva o solo matiza
  if (c.tipo === "dato_inventado") {
    const caseF = String(ctx.caseText + " " + (ctx.calcs || "")).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const words = fix.cita.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9.]+/).filter(w => w.length >= 4);
    return words.length > 0 && words.filter(w => caseF.includes(w)).length / words.length < 0.5; // casi nada de la frase está en el caso
  }
  return false;
}

async function reviewAnalysis(content, ctx, onWait) {
  const t0 = Date.now();
  const cc = await citeCheck(content, ctx.articles, onWait, t0 + REVIEW_BUDGET.cites).catch(() => ({ text: content, removed: [] }));
  content = cc.text;
  const issues = codeChecks(content, { ...ctx, caseText: [ctx.caseText, ctx.calcs, ctx.memoText].filter(Boolean).join("\n") });
  const user = `CASO ORIGINAL:\n${ctx.caseText}\n\n${ctx.calcs || "CÁLCULOS VERIFICADOS: ninguno"}\n\n${ctx.memoText || "MEMO DE IMAGEN: no hay"}\n\n${P.evidenceBlock(ctx.articles || [])}\n\nPROBLEMAS DETECTADOS POR LA PÁGINA:\n${
    issues.length ? issues.map(i => `- ${i.tipo}: «${i.cita}» (${i.explicacion})`).join("\n") : "ninguno"}\n\nANÁLISIS:\n${content.slice(0, 8000)}`;
  // Versión corta para revisores con tope de tamaño (GPT de GitHub Models): resúmenes recortados y caso recortado.
  const short = `CASO ORIGINAL (recortado):\n${ctx.caseText.slice(0, 2500)}\n\n${(ctx.calcs || "").slice(0, 1500)}\n\n${P.evidenceBlock((ctx.articles || []).map(a => ({ ...a, abstract: a.snippet || String(a.abstract || "").slice(0, 400) })))}\n\nPROBLEMAS DETECTADOS POR LA PÁGINA:\n${
    issues.length ? issues.map(i => `- ${i.tipo}: «${i.cita}»`).join("\n") : "ninguno"}\n\nANÁLISIS:\n${content.slice(0, 8000)}`;
  const councilEnd = Date.now() + REVIEW_BUDGET.council;
  const ask = (task, role) => client.chat({ task, system: P.VERIFY + (P.ROLES[role] ? "\n" + P.ROLES[role][1] : ""), json: true, maxTokens: 1500, user: COMPACT.has(task) ? short : user, avoid: ctx.writer || "", deadline: councilEnd }, onWait);
  // Los revisores arrancan escalonados (no todos en el mismo segundo) para no chocar con los límites por minuto.
  const runs = await Promise.allSettled(COUNCIL.map(([task, , role], i) => new Promise(res => setTimeout(res, i * 2500)).then(() => ask(task, role))));
  // Paciencia: hasta dos rondas más para los que fallaron (30 s y 60 s), uno por uno. Vale más un consejo completo que uno rápido.
  // Los reintentos van en paralelo y solo mientras quede tiempo del tope del consejo.
  for (const secs of [30, 60]) {
    const failed = runs.map((r, i) => r.status === "rejected" && r.reason?.code !== 401 ? i : -1).filter(i => i >= 0);
    if (!failed.length || councilEnd - Date.now() < (secs + 60) * 1000) break;
    for (let w = secs; w > 0; w--) { onWait(w); await new Promise(res => setTimeout(res, 1000)); }
    onWait(0);
    const again = await Promise.allSettled(failed.map((i, k) => new Promise(res => setTimeout(res, k * 2500)).then(() => ask(COUNCIL[i][0], COUNCIL[i][2]))));
    failed.forEach((i, k) => { runs[i] = again[k]; });
  }
  const panel = []; const seenModels = new Set(); const refuted = [];
  runs.forEach((r, i) => {
    if (r.status !== "fulfilled") { onAuthError(r.reason); panel.push({ label: COUNCIL[i][1], task: COUNCIL[i][0], ok: false, error: r.reason?.message || "sin respuesta" }); return; }
    let probs = [];
    try { probs = (parseJSONLoose(r.value.content).problemas || []).filter(p => p && p.cita && findLoose(content, p.cita) !== -1)
      .filter(p => !(ctx.protect || []).some(x => findLoose(x, p.cita) !== -1)).filter(p => isPatientClaim(p, content)).slice(0, 10); } catch { /* respuesta no válida */ }
    // Objeciones de cita comprobadas por código: si el resumen sí lo dice (o es un dato del caso), se descartan.
    probs = probs.filter(p => { const why = refutedCiteClaim(p, content, ctx.articles || [], [ctx.caseText, ctx.calcs].join("\n")); if (why) { refuted.push({ ...p, by: r.value.model, why }); repUpdate(STORE, r.value.model, catOf(p.tipo), false, 1); } return !why; });
    // El mismo modelo con otro proveedor sigue siendo el mismo modelo (GPT-OSS en Groq o en Cloudflare).
    const base = m => String(m || "").toLowerCase().replace(/^@cf\//, "").split("/").pop().replace(/:free$/, "");
    const self = ctx.writer && base(r.value.model) === base(ctx.writer); // un modelo no revisa su propio texto
    // Un modelo puede cubrir dos funciones (dos enfoques), pero en el consenso vota una sola vez.
    const dup = !self && seenModels.has(base(r.value.model)); seenModels.add(base(r.value.model));
    panel.push({ label: COUNCIL[i][1], task: COUNCIL[i][0], ok: !self, dup, self, voter: base(r.value.model), model: r.value.model, probs: self ? [] : probs, before: (r.value.fallbacks || []).map(f => String(f).replace(/^(\S+)\s+(\S+):\s*(\d{3})?.*$/, (m, prov, mod, code) => `${mod.split("/").pop()}${code ? " " + code : ""}`)).slice(0, 4) });
  });
  const voters = panel.filter(x => x.ok && !x.dup); // modelos distintos que revisaron
  // Agrupar por frase señalada
  const clusters = [];
  const same = (a, b) => findLoose(a, b) !== -1 || findLoose(b, a) !== -1;
  for (const i of issues) clusters.push({ cita: i.cita, tipo: i.tipo, explicacion: i.explicacion, code: true, votes: new Set(), fixes: [] });
  for (const v of panel.filter(x => x.ok)) for (const p of v.probs) { // todas las funciones aportan observaciones
    let c = clusters.find(x => same(x.cita, p.cita));
    if (!c) { c = { cita: p.cita, tipo: p.tipo, explicacion: p.explicacion, code: false, votes: new Set(), fixes: [] }; clusters.push(c); }
    c.votes.add(v.voter || v.label); // votos por modelo distinto, no por función c.fixes.push({ cita: p.cita, reemplazo: p.reemplazo || "", explicacion: p.explicacion, by: v.model });
    if (!c.explicacion) c.explicacion = p.explicacion;
  }
  // Reputación: objeción que coincide con otro revisor o con lo que detectó el código = acierto de ese modelo en ese tema.
  for (const c of clusters) if (c.votes.size >= 2 || (c.code && c.fixes.length)) for (const f of c.fixes) repUpdate(STORE, f.by, catOf(c.tipo), true, 1);
  const solo = voters.length <= 1;
  const toApply = [], single = [], pending = [];
  for (const c of clusters) {
    const fix = c.fixes.find(f => f.reemplazo) || c.fixes[0];
    if (fix && (c.votes.size >= 2 || c.code || solo)) toApply.push({ ...fix, tipo: c.tipo, explicacion: c.explicacion, votos: c.votes.size, code: c.code });
    else if (fix && clinicalVeto(c, fix, ctx)) toApply.push({ ...fix, tipo: c.tipo, explicacion: c.explicacion, votos: 1, veto: true });
    else if (c.code) pending.push({ cita: c.cita, tipo: c.tipo, explicacion: c.explicacion, votos: 0, code: true });
    else single.push({ cita: c.cita, tipo: c.tipo, explicacion: c.explicacion, votos: 1, by: c.fixes[0]?.by, reemplazo: c.fixes[0]?.reemplazo });
  }
  // Réplica de la junta (P7): responde cada observación de una sola voz o pendiente; lo que acepta se corrige.
  const replica = [];
  const open = [...single, ...pending].slice(0, 16);
  if (open.length && voters.length) {
    try {
      const list = open.map((o, i) => `${i + 1}. [${TIPOS[o.tipo] || o.tipo}] «${o.cita}» — ${o.explicacion || ""}${o.reemplazo ? ` (propuesta: «${o.reemplazo}»)` : ""}`).join("\n");
      const rr = await client.chat({ task: "main", system: P.REPLICA, json: true, maxTokens: 2000, deadline: Date.now() + REVIEW_BUDGET.replica,
        user: `CASO:\n${ctx.caseText.slice(0, 3000)}\n\n${(ctx.calcs || "").slice(0, 2000)}\n\n${P.evidenceBlock((ctx.articles || []).map(a => ({ ...a, abstract: a.snippet || String(a.abstract || "").slice(0, 500) })))}\n\nANÁLISIS:\n${content.slice(0, 9000)}\n\nOBSERVACIONES:\n${list}` }, onWait);
      for (const r of (parseJSONLoose(rr.content).respuestas || [])) {
        const o = open[(+r.id || 0) - 1]; if (!o || !/acepto|rechazo/.test(r.decision || "")) continue;
        replica.push({ ...o, decision: /acepto/.test(r.decision) ? "acepto" : "rechazo", motivo: r.motivo || "", reemplazo: /acepto/.test(r.decision) ? (r.reemplazo ?? o.reemplazo ?? "") : o.reemplazo, model: rr.model });
        if (o.by) repUpdate(STORE, o.by, catOf(o.tipo), /acepto/.test(r.decision), /acepto/.test(r.decision) ? 1 : 0.5); // la junta aceptó o rechazó su objeción
      }
    } catch { /* sin réplica: las observaciones quedan para el médico */ }
  }
  const accepted = replica.filter(r => r.decision === "acepto");
  // Borrar solo se permite para datos inventados o contradicciones con un cálculo. Una recomendación débil, una dosis
  // o una cita dudosa sin texto nuevo no se borra: se marca para verificar (o se deja si ya está marcada).
  const MAY_DELETE = /dato_inventado|contradice_calculo|descartado_sin_dato/;
  const kept = []; // correcciones rechazadas porque habrían quitado contenido clínico
  const safe = f => {
    if (/cita_desviada|frase_no_textual/.test(f.tipo || "")) {
      const lost = removesClinicalContent(f.cita, f.reemplazo || "");
      if (lost.length) { kept.push({ ...f, lost }); return null; }
    }
    if ((f.reemplazo || "").trim() || MAY_DELETE.test(f.tipo || "")) return f;
    if (/verificar en gu[ií]a/i.test(f.cita)) return null;
    return { ...f, reemplazo: f.cita.trim().replace(/[.;,]$/, "") + " (verificar en guía/IPP)" };
  };
  for (const r of accepted) { const n = kept.length; const f = safe(r); if (!f) r.decision = kept.length > n ? "acepto_bloqueado" : "acepto_sin_cambio"; else r.reemplazo = f.reemplazo; }
  const fx = applyFixes(content, [...toApply.map(safe).filter(Boolean), ...accepted.filter(r => r.decision === "acepto").map(r => ({ ...r, porReplica: true }))]);
  const answered = new Set(replica.map(r => r.cita));
  const finalText = fx.text, calib = null; // la calibración la impone la página (safety.js), sin llamada extra
  const keptPending = kept.filter(k => !k.porReplica && !replica.some(r => r.cita === k.cita)).map(k => ({ cita: k.cita, tipo: k.tipo, explicacion: `${k.explicacion || ""} La corrección propuesta habría quitado contenido clínico (${k.lost.join(", ")}); se dejó el texto: verifique la cita.`.trim() }));
  if (calib) for (const arr of [pending, single]) for (let i = arr.length - 1; i >= 0; i--) if (arr[i].tipo === "calibracion") arr.splice(i, 1);
  return { text: finalText, calib, citesRemoved: cc.removed, refuted, applied: fx.applied.filter(a => !a.porReplica), replica, pending: [...pending.filter(p => !answered.has(p.cita)), ...fx.notFound, ...keptPending],
    single: single.filter(x => !answered.has(x.cita)), panel, verifier: voters[0] || null,
    verifierError: voters.length ? "" : (panel[0]?.error || "sin respuesta") };
}

const councilLine = rv => { const v = (rv.panel || []).filter(x => x.ok).length;
  return v ? `${plural(v, "revisor", "revisores")} de otras familias; ${plural(rv.applied.length, "corrección por consenso", "correcciones por consenso")}, ${(rv.citesRemoved || []).length ? plural(rv.citesRemoved.length, "cita retirada", "citas retiradas") + ", " : ""}${(rv.replica || []).length ? plural(rv.replica.filter(r => r.decision === "acepto").length, "aceptada en réplica", "aceptadas en réplica") + ", " : ""}${plural((rv.single || []).length, "observación de una sola voz", "observaciones de una sola voz")}, ${plural(rv.pending.length, "punto por verificar", "puntos por verificar")}` : "solo comprobaciones de la página"; };
function reviewHTML(rv) {
  const voters = (rv.panel || []).filter(x => x.ok);
  let h = `<section class="review" aria-labelledby="rev-h"><h2 id="rev-h">Acta del consejo de revisión</h2>`;
  h += `<ul class="panel-list">${(rv.panel || []).map(p => `<li>${esc(p.label)}: ${p.ok ? esc(p.model) + `, ${plural(p.probs.length, "observación", "observaciones")}` + (p.dup ? " (mismo modelo que otro revisor, con otra función: en el consenso vota una vez)" : "") + ((p.before || []).length ? ` (antes no respondieron: ${esc(p.before.join(", "))})` : "") : p.self ? `es el mismo modelo que redactó (${esc(p.model)}); no revisa su propio texto` : p.dup ? `mismo modelo que otro revisor (${esc(p.model)}); no vota dos veces${(p.before || []).length ? `. Antes no respondieron: ${esc(p.before.join(", "))}` : ""}` : "no disponible (" + esc(p.error) + ")"}</li>`).join("")}<li>Página: citas, cifras, cálculos, niveles y frases comprobados por código</li></ul>`;
  if (voters.length <= 1) h += `<p class="hint">Solo ${voters.length ? "un revisor respondió" : "la página revisó"}; sin consejo completo, las correcciones no tienen confirmación cruzada.</p>`;
  if (!rv.applied.length && !rv.pending.length && !(rv.single || []).length && !(rv.replica || []).length && !(rv.citesRemoved || []).length && !(rv.refuted || []).length && !rv.calib && !(rv.safety || []).length) return h + `<p class="ok-line">Ningún revisor encontró datos inventados, términos mal usados, cifras sin respaldo ni contradicciones.</p></section>`;
  const why = a => a.veto ? "error grave señalado por un revisor y verificado por la página (veto clínico)" : a.code ? "detectado por la página" + (a.votos ? ` y ${plural(a.votos, "revisor", "revisores")}` : "") : `${a.votos} de ${voters.length} revisores coinciden`;
  const SAFE = { desconocido_no_ausente: "Dato no reportado tratado como desconocido", descarte_sin_dato: "Descarte sin los datos necesarios", oncologia_prematura: "Tratamiento oncológico antes de confirmar",
    persistencia: "Ruta si persiste la sospecha tras una prueba negativa", sin_porcentaje: "Porcentaje sin método validado retirado", tres_ejes: "Confianza separada en tres ejes" };
  if ((rv.safety || []).length) h += `<h3>Correcciones de seguridad hechas por la página</h3><p class="hint">Reglas fijas que se aplican siempre, sin depender de votos.</p><ul>${rv.safety.map(x => `<li>${esc(SAFE[x.tipo] || x.tipo)}: «${esc(x.antes)}» → «${esc(x.despues)}»</li>`).join("")}</ul>`;
  if (rv.calib) h += `<h3>Calibración corregida</h3><p class="hint">El diferencial sumaba más de 100 % o ponía «Alta» sin prueba confirmatoria. ${esc(rv.calib.model)} dio la probabilidad de cada entidad; la página comprobó que las que compiten no pasen de 100 % ni de 84 % mientras la prueba esté pendiente, y reescribió solo la confianza.</p><ul>${rv.calib.probs.filter(p => p && p.entidad).map(p => `<li>${esc(p.entidad)}: ~${esc(String(p.pct))} %${p.coexiste ? " (puede coexistir)" : ""}${p.razon ? ". " + esc(p.razon) : ""}</li>`).join("")}</ul>`;
  if ((rv.refuted || []).length) h += `<h3>Objeciones descartadas por la página</h3><p class="hint">Un revisor dijo que el artículo no sustentaba algo; la página comprobó el resumen y el caso, y la objeción era falsa.</p><ul>${rv.refuted.map(r => `<li>«${esc(String(r.cita).slice(0, 120))}», señalado por ${esc(r.by)}: ${esc(r.why)}</li>`).join("")}</ul>`;
  if ((rv.citesRemoved || []).length) h += `<h3>Citas retiradas</h3><p class="hint">Se comparó cada frase con el artículo que cita; estos artículos no sustentaban lo que se les atribuía y se quitaron del texto.</p><ul>${rv.citesRemoved.map(c => `<li>PMID ${esc(c.id)}, «${esc(c.title)}»: ${esc(c.motivo)}</li>`).join("")}</ul>`;
  if ((rv.replica || []).length) h += `<h3>Réplica de la junta</h3><p class="hint">Observaciones de una sola voz que la junta (${esc(rv.replica[0].model)}) respondió. Lo aceptado ya está corregido en el análisis; lo rechazado queda con ambos argumentos para que usted decida.</p>` + rv.replica.map(r => `<div class="item"><p class="tipo">${esc(TIPOS[r.tipo] || r.tipo)}, señalado por ${esc(r.by || "la página")}: ${r.decision === "acepto" ? "<strong>aceptado</strong>" : r.decision === "acepto_sin_cambio" ? "<strong>aceptado; ya estaba marcado para verificar</strong>" : r.decision === "acepto_bloqueado" ? "<strong>no aplicado: habría borrado contenido clínico; queda para que usted verifique la cita</strong>" : "<strong>rechazado</strong>"}</p><p>«${esc(r.cita)}»</p><p class="hint">Revisor: ${esc(r.explicacion || "")}</p><p class="hint">Junta: ${esc(r.motivo)}</p>${r.decision === "acepto" ? `<p>${r.reemplazo ? "Ahora dice: «" + esc(r.reemplazo) + "»" : "Se eliminó."}</p>` : ""}</div>`).join("");
  if (rv.applied.length) h += `<h3>Corregido por consenso</h3>` + rv.applied.map(a => `<div class="item"><p class="tipo">${esc(TIPOS[a.tipo] || a.tipo)}, ${why(a)}</p><p>Decía: «${esc(a.cita)}»</p><p>${a.reemplazo ? "Ahora dice: «" + esc(a.reemplazo) + "»" : "Se eliminó."}</p>${a.explicacion ? `<p class="hint">${esc(a.explicacion)}</p>` : ""}</div>`).join("");
  if ((rv.single || []).length) h += `<h3>Una sola voz: decida usted</h3><p class="hint">Solo un revisor lo señaló; no se cambió el texto.</p>` + rv.single.map(p => `<div class="item"><p class="tipo">${esc(TIPOS[p.tipo] || p.tipo)}, señalado por ${esc(p.by || "un revisor")}</p><p>«${esc(p.cita)}»</p>${p.explicacion ? `<p class="hint">${esc(p.explicacion)}</p>` : ""}${p.reemplazo ? `<p class="hint">Propuesta: «${esc(p.reemplazo)}»</p>` : ""}</div>`).join("");
  if (rv.pending.length) h += `<h3>Sin corregir: verifíquelo</h3>` + rv.pending.map(p => `<div class="item"><p class="tipo">${esc(TIPOS[p.tipo] || p.tipo)}</p><p>«${esc(p.cita)}»</p>${p.explicacion ? `<p class="hint">${esc(p.explicacion)}</p>` : ""}</div>`).join("");
  return h + `<p class="hint">Las frases corregidas aparecen resaltadas en el análisis.</p></section>`;
}

function analysisHTML(content, articles, trials) {
  const gate = citationGate(content, new Set(articles.map(a => a.pmid)), new Set((trials || []).map(t => t.nct)));
  let h = renderMarkdown(gate.md);
  if (gate.removed.length) h += `<div class="notice warn">La IA mencionó ${gate.removed.length === 1 ? "una referencia que no estaba" : gate.removed.length + " referencias que no estaban"} en la búsqueda (${esc(gate.removed.join(", "))}); se ${gate.removed.length === 1 ? "eliminó porque no se pudo" : "eliminaron porque no se pudieron"} verificar.</div>`;
  return { html: h, gate };
}
// Aviso de capacidad: dice en números reales si este análisis se hizo con menos modelos de lo previsto
// (límites gratuitos agotados, saturación), porque eso reduce su confiabilidad.
const WEAK_WRITER = /@cf\/meta\/llama-3|openrouter\/free|lite|gpt-oss-20b|-mini|:free$/i;
function capacity({ writer, fallbacks = [], rv = null, iv = null, extra = [] }) {
  const facts = []; let score = 0;
  // Un redactor fuerte de respaldo (GPT-OSS 120B en otro proveedor, Gemini Flash) no reduce la capacidad; uno débil sí.
  const STRONG_WRITER = /gpt-oss-120b|gemini-[\w.]*flash(?!-lite)|gemini-[\d.]+-pro/i;
  if (writer && fallbacks.length && !STRONG_WRITER.test(writer)) { facts.push(`El análisis lo redactó un modelo de respaldo (${writer}) porque no respondieron ${plural(fallbacks.length, "modelo previo", "modelos previos")}.`); score += WEAK_WRITER.test(writer) ? 2 : 1; }
  if (rv) {
    const total = (rv.panel || []).length, ok = (rv.panel || []).filter(x => x.ok).length;
    if (total && ok < total) { facts.push(`Respondieron ${ok} de ${total} revisores del consejo.`); score += ok <= 2 ? 2 : 1; }
  }
  if (rv) { // una función cubierta por un modelo distinto del que se midió en el examen pierde la garantía del examen
    const ex = examGet(STORE).results || {}; const sub = [];
    for (const x of rv.panel || []) { const want = ex[x.task]?.model; if (x.ok && want && baseOf(want) !== baseOf(x.model)) sub.push(`${x.label}: ${shortModel(x.model)} en lugar de ${shortModel(want)}`); }
    if (sub.length) { facts.push(`${plural(sub.length, "función del consejo la cubrió", "funciones del consejo las cubrieron")} un modelo de respaldo que no pasó por el examen (${sub.join("; ")}). Sus objeciones valen menos: repita el análisis cuando se renueven las cuotas si el caso es delicado.`); score += sub.length >= 3 ? 2 : 1; }
  }
  if (iv && !iv.ok) { facts.push("No se obtuvieron las voces independientes de la junta."); score += 1; }
  for (const e of extra) { facts.push(e); score += 1; }
  return { level: score === 0 ? "full" : score >= 3 ? "low" : "reduced", facts };
}
function capacityHTML(cap) {
  if (cap.level === "full") return `<p class="capacity full">Capacidad completa: todos los modelos previstos respondieron.</p>`;
  const title = cap.level === "low" ? "Análisis con capacidad baja" : "Análisis con capacidad reducida";
  return `<section class="capacity ${cap.level}" role="note" aria-labelledby="cap-h"><h2 id="cap-h">${title}</h2><ul>${cap.facts.map(f => `<li>${esc(f)}</li>`).join("")}</ul>
    <p>Tome este análisis con más cautela: lo revisaron menos modelos de lo previsto, así que es más probable que se haya pasado un error. Si puede esperar, repítalo más tarde: la página reutiliza lo que salió bien y solo vuelve a pedir lo que falló.</p></section>`;
}
// Resumen para decidir: una pantalla con lo que el médico necesita primero. Lo arma la página con datos ya verificados.
function summaryHTML({ text, calcs, crit, pat, st, cap, rv }) {
  const sec = n => (text.match(new RegExp(`^#{1,3}\\s*${n}\\b[^\\n]*\\n([\\s\\S]*?)(?=^#{1,3}\\s*\\d|$(?![\\s\\S]))`, "m")) || [, ""])[1].replace(/⟦\/?FIX⟧|⟦DEL⟧/g, "");
  const clean = t => String(t).replace(/\*\*/g, "").replace(/\[PMID:\s*\d+\]|PMID\s*\d+/g, "").replace(/\s{2,}/g, " ").trim();
  const alerts = [
    ...(st.urgencia && st.mensaje_urgencia ? [st.mensaje_urgencia] : []),
    ...String(calcs || "").split("\n").filter(l => /ALERTA de patrón/.test(l)).map(l => l.replace(/^-\s*/, "").replace(/^ALERTA de patrón:\s*/, "")),
    ...crit.filter(c => c.clave === "cad").map(() => "Cetoacidosis no descartada: faltan pH, bicarbonato y cetonas en sangre."),
  ];
  const decisionTree = clean((text.match(/DECISI[ÓO]N:\s*([^\n]+)/i) || [, ""])[1]).replace(/\s*→\s*$/, "");
  const ddx = sec(3).split("\n").filter(l => (l.match(/\|/g) || []).length >= 3 && !/^\s*\|?\s*:?-{2,}/.test(l) && !/^\s*\|?\s*entidad\b/i.test(l))
    .map(l => { const c = l.split("|").map(x => clean(x)).filter(Boolean); const p = c.slice(1).reverse().find(x => /^(m[aá]s probable|posible|menos probable|igual de probable)/i.test(x)) || ""; return { ent: c[0], p, test: c[3] || "" }; })
    .filter(x => x.ent).slice(0, 5);
  const axes = clean((sec(9).split("\n").find(l => /Necesidad de investigar|Confianza/i.test(l)) || ""));
  const voters = (rv.panel || []).filter(x => x.ok).length, total = (rv.panel || []).length;
  const li = a => a.map(x => `<li>${esc(x)}</li>`).join("");
  return `<section class="resumen" aria-labelledby="res-h"><h2 id="res-h">Resumen para decidir</h2>
    ${alerts.length ? `<div class="res-alert" role="note"><h3>Alertas</h3><ul>${li(alerts)}</ul></div>` : ""}
    ${pat.length ? `<div class="res-block"><h3>Problemas activos que detectó la página</h3><ul>${li([...new Set(pat.map(p => PROBLEM[p.id] ?? p.motivo).filter(Boolean))])}</ul></div>` : ""}
    ${(() => { // La decisión diagnóstica es la prueba de la hipótesis prioritaria; los datos críticos se piden ya, en paralelo.
      const top = ddx.find(d => /descartar primero/i.test(d.p)) || ddx.find(d => /m[aá]s probable/i.test(d.p)) || ddx[0];
      const lc = t => /^[A-ZÁÉÍÓÚ][a-záéíóúñ]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t; // "Adenocarcinoma" → "adenocarcinoma"; siglas intactas
      const main = top && top.test ? `${top.test} (para ${lc(top.ent)})` : decisionTree;
      const now = crit.map(c => c.dato.split(/[(,]/)[0].trim());
      return main || now.length ? `<div class="res-block res-next"><h3>Próxima decisión</h3>${main ? `<p>${esc(main)}</p>` : ""}${now.length ? `<p class="res-now">Pedir ya, en paralelo: ${esc(now.join("; "))}.</p>` : ""}</div>` : "";
    })()}
    ${ddx.length ? `<div class="res-block"><h3>Diagnóstico diferencial</h3><ol class="res-ddx">${ddx.map(d => `<li><strong>${esc(d.ent)}</strong>${d.p ? `: ${esc(d.p)}` : ""}${d.test ? `<span class="res-test">Prueba que lo separa: ${esc(d.test)}</span>` : ""}</li>`).join("")}</ol></div>` : ""}
    ${crit.length ? `<div class="res-block res-crit"><h3>Datos críticos que faltan</h3><ul>${crit.map(c => `<li><strong>${esc(c.dato)}</strong>. ${esc(c.por_que)}</li>`).join("")}</ul></div>` : ""}
    ${axes ? `<div class="res-block"><h3>Confianza del análisis</h3><ul class="res-axes">${axes.split("|").map(x => x.trim()).filter(x => /:/.test(x) && !/^Base/i.test(x)).map(x => { const [k, ...v] = x.split(":"); return `<li><span>${esc(k.trim())}</span><strong>${esc(v.join(":").trim())}</strong></li>`; }).join("")}</ul></div>` : ""}
    <p class="res-quality">Revisión: ${total ? `${voters} de ${total} revisores` : "sin consejo"}${rv.pending.length ? `; ${plural(rv.pending.length, "punto", "puntos")} por verificar en la auditoría` : ""}${cap.level !== "full" ? "; capacidad reducida, ver aviso" : ""}.</p>
  </section>`;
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

// ---------- Piezas del flujo del caso ----------
const focusMap = { guia: "guia", tratamiento: "caso_tx", diagnostico: "caso_dx" };
// Pertinencia: si la búsqueda no trae términos, el artículo debe mencionar al menos 2 de sus palabras clave
// (evita que "diabetes" sola traiga reflujo, diabetes tipo 1 o glucagón).
const QSTOP = new Set("management treatment therapy evaluation diagnosis approach guideline guidelines patients patient clinical adults older review study studies outcomes outcome versus with without associated".split(" "));
const keyTerms = q => { const w = [...new Set(String(q).toLowerCase().replace(/\[[a-z]+\]|\b(and|or|not)\b|["()*]/g, " ").split(/[^a-z0-9-]+/).filter(x => x.length >= 4 && !QSTOP.has(x)))].slice(0, 5);
  if (w.length < 2) return w; const pairs = []; for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) pairs.push(w[i] + " " + w[j]); return pairs; };
const toQueries = searches => searches.flatMap(b => buildQueries(/artificial intelligence/.test(b.consulta) ? b.consulta : `(${b.consulta})${NOT_EXPERIMENTAL}`, { years: settings.YEARS_EVIDENCE, guideYears: 8, focus: focusMap[b.proposito] || "guia", retmax: 3,
  terms: Array.isArray(b.terminos) && b.terminos.length ? b.terminos.slice(0, 5) : keyTerms(b.consulta) }).map(q => ({ ...q, label: `${q.label}: ${b.motivo || b.consulta}` })));
// Artículos para la IA: por turnos entre búsquedas (en su orden de prioridad), lo mejor de cada una primero.
function pickForAI(articles, n) {
  const groups = new Map(); for (const a of articles) { const k = (a.found || "").replace(/^[^:]*:\s*/, ""); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(a); }
  // Orden de los grupos: el de la búsqueda más prioritaria primero (los patrones clínicos van antes que las búsquedas de la IA).
  const lists = [...groups.values()].map(g => g.sort((x, y) => x.rank - y.rank || (y.tier || 0) - (x.tier || 0) || (+y.year || 0) - (+x.year || 0))) // a igual diseño, revista de primer nivel primero
    .sort((a, b) => Math.min(...a.map(x => x.qi ?? 99)) - Math.min(...b.map(x => x.qi ?? 99)));
  const out = []; for (let i = 0; out.length < n && lists.some(l => l.length > i); i++) for (const l of lists) { if (l[i] && out.length < n && !out.includes(l[i])) out.push(l[i]); }
  return out;
}
const mergeEvidence = (a, b) => {
  const seen = new Set(a.articles.map(x => x.pmid));
  const add = b.articles.filter(x => !seen.has(x.pmid)).map(x => ({ ...x, qi: (x.qi ?? 0) + 50 })); // búsquedas posteriores van después de las primeras
  return { articles: [...a.articles, ...add].sort((x, y) => x.rank - y.rank || (+y.year || 0) - (+x.year || 0)),
    retracted: [...a.retracted, ...b.retracted], offTopic: [...a.offTopic, ...b.offTopic], log: [...a.log, ...b.log], added: add.length };
};

// Segunda ronda: otro modelo revisa qué preguntas decisivas quedaron sin evidencia
async function secondRound(structured, ev, onWait) {
  try {
    const r = await client.chat({ task: "verify", system: P.GAP_SEARCH, json: true, maxTokens: 700,
      user: structured.slice(0, 2500) + "\n\nTÍTULOS RECUPERADOS:\n" + ev.articles.slice(0, 15).map(a => `- ${a.title} (${a.levelLabel}, ${a.year})`).join("\n") }, onWait);
    const b = (parseJSONLoose(r.content).busquedas || []).filter(x => x && x.consulta).slice(0, 2);
    if (!b.length) return { ev, preguntas: [] };
    const ev2 = await sources.searchPubmed(toQueries(b));
    return { ev: mergeEvidence(ev, ev2), preguntas: b.map(x => x.pregunta).filter(Boolean) };
  } catch (e) { onAuthError(e); return { ev, preguntas: [], error: e.message }; }
}

// Fichas oficiales de la FDA para cada fármaco del caso (★★★)
async function officialLabels(farmacos) {
  const list = (farmacos || []).filter(f => f && f.generico_en).slice(0, 8);
  const labels = new Map();
  await Promise.all(list.map(async f => { const L = await sources.fetchLabel(f.generico_en); if (L) labels.set(f.generico_en, L); }));
  const inter = list.length >= 2 ? labelInteractions(list, labels) : [];
  const dosing = list.map(f => { const L = labels.get(f.generico_en); return L ? `${f.nombre || f.generico_en} (${f.dosis || "dosis no indicada"}): ficha FDA — ${L.dosage.slice(0, 450)}${L.boxed ? " | RECUADRO DE ADVERTENCIA: " + L.boxed.slice(0, 250) : ""}` : ""; }).filter(Boolean);
  const text = [inter.length ? "INTERACCIONES DE FICHA (FDA, ★★★):\n" + inter.map(x => `- ${x.de} + ${x.con}: «${x.texto.slice(0, 260)}»`).join("\n") : "",
    dosing.length ? "DOSIS SEGÚN FICHA (FDA, EE. UU.):\n- " + dosing.join("\n- ") : ""].filter(Boolean).join("\n\n");
  return { list, labels, inter, text, missing: list.filter(f => !labels.has(f.generico_en)).map(f => f.nombre || f.generico_en) };
}

// Voces independientes de la junta, escritas por otro modelo sin ver el análisis principal
async function independentVoices(structured, articles, onWait) {
  try {
    const r = await client.chat({ task: "verify", system: P.VOICES, json: true, maxTokens: 900,
      user: structured.slice(0, 3000) + "\n\n" + P.evidenceBlock(articles) }, onWait);
    const j = parseJSONLoose(r.content);
    return { ok: true, model: r.model, voices: [["Contrario", j.contrario], ["Outsider", j.outsider], ["Genetista", j.genetista]].filter(v => v[1] && v[1].posicion) };
  } catch (e) { onAuthError(e); return { ok: false, voices: [] }; }
}
const voicesText = iv => iv.ok && iv.voices.length ? "VOCES INDEPENDIENTES (otro modelo):\n" + iv.voices.map(([n, v]) => `- ${n}: ${v.posicion} Riesgo: ${v.riesgo || "—"}`).join("\n") : "";
function voicesHTML(iv, articles) {
  if (!iv.ok || !iv.voices.length) return "";
  const pm = new Set(articles.map(a => a.pmid));
  const row = ([n, v]) => { const g = citationGate(`${v.posicion} ${v.riesgo ? "Riesgo: " + v.riesgo : ""}`, pm); return `<div class="item"><p class="tipo">${esc(n)}</p>${renderMarkdown(g.md)}</div>`; };
  return `<section class="memo voices"><h2>Voces independientes de la junta</h2><p class="meta">Escritas por ${esc(iv.model)} sin ver el análisis principal; el análisis responde a cada una.</p>${iv.voices.map(row).join("")}</section>`;
}

function gradeHTML(articles) {
  const rows = articles.map(a => ({ a, g: gradeAssess(a) })).filter(x => x.g.start);
  if (!rows.length) return "";
  return `<h2>GRADE preliminar de la evidencia usada</h2><div class="table-wrap"><table><thead><tr><th>Artículo</th><th>Diseño</th><th>Punto de partida</th><th>Señales para bajar</th><th>Certeza sugerida</th></tr></thead><tbody>${
    rows.map(({ a, g }) => `<tr><td><a class="cite" href="${a.url}" target="_blank" rel="noopener">PMID ${a.pmid}</a></td><td>${esc(a.levelLabel)}</td><td>${GRADE_SYM[g.start]}</td><td>${esc(g.flags.join("; ") || "ninguna detectada")}</td><td>${GRADE_SYM[g.final]}</td></tr>`).join("")}</tbody></table></div>
    <p class="hint">Calculado por la página a partir del diseño y de señales en el resumen (tamaño de muestra, seguimiento, cegamiento, heterogeneidad). Es una ayuda para la revisión, no un veredicto: el riesgo de sesgo real requiere leer el artículo.</p>`;
}

function labelsHTML(lab) {
  if (!lab.list.length) return "";
  let h = `<h2>Fichas técnicas oficiales (FDA)</h2>`;
  if (lab.inter.length) h += `<div class="table-wrap"><table><thead><tr><th>Ficha de</th><th>Menciona a</th><th>Lo que dice la ficha</th></tr></thead><tbody>${
    lab.inter.map(x => `<tr><td>${esc(x.de)}</td><td>${esc(x.con)}</td><td>«${esc(x.texto)}» <a href="${x.url}" target="_blank" rel="noopener">DailyMed</a></td></tr>`).join("")}</tbody></table></div>`;
  else h += `<p>Las fichas consultadas no mencionan interacciones entre los fármacos del caso.</p>`;
  h += `<p class="hint">Fichas consultadas: ${esc([...lab.labels.keys()].join(", ") || "ninguna")}${lab.missing.length ? `. Sin ficha encontrada: ${esc(lab.missing.join(", "))}` : ""}. Son etiquetas de EE. UU. (evidencia ★★★); la IPP de COFEPRIS puede diferir.</p>`;
  return h;
}

// Retroalimentación (mejora continua): se guarda solo en este navegador y se exporta desde Ajustes
const FB_KEY = "asistente-clinico-retro";
const fbLoad = () => { try { return JSON.parse(localStorage.getItem(FB_KEY) || "[]"); } catch { return []; } };
function feedbackHTML(id) {
  return `<section class="feedback" data-fb="${id}"><h2>¿Le sirvió este análisis?</h2>
    <div class="actions-row"><button type="button" class="btn btn-small" data-fb-v="util">Útil</button><button type="button" class="btn btn-small" data-fb-v="error">Tenía un error</button></div>
    <label for="fb-${id}">Qué estuvo mal o qué faltó (opcional)</label><textarea id="fb-${id}" rows="3"></textarea>
    <p class="hint fb-msg" aria-live="polite"></p></section>`;
}
const fbContext = {};
document.addEventListener("click", e => {
  const b = e.target.closest("[data-fb-v]"); if (!b) return;
  const box = b.closest("[data-fb]"); const id = box.dataset.fb; const ctx = fbContext[id] || {};
  const entry = { fecha: new Date().toISOString(), version: APP_VERSION, veredicto: b.dataset.fbV, nota: box.querySelector("textarea").value.trim(), ...ctx };
  try { const all = fbLoad(); all.push(entry); localStorage.setItem(FB_KEY, JSON.stringify(all.slice(-300))); box.querySelector(".fb-msg").textContent = "Gracias, quedó guardado. Se exporta desde Ajustes."; }
  catch { box.querySelector(".fb-msg").textContent = "Este navegador no permite guardarlo."; }
  updateFbCount();
});
function updateFbCount() { const n = fbLoad().length; const el = $("fb-count"); if (el) el.textContent = n ? `${n} registros guardados en este navegador.` : "Aún no hay registros."; }

// Llevar a Claude: arma el material reunido para pegarlo en Claude (skill clinical-assistant)
function claudePrompt(c) {
  return [`/clinical-assistant analiza este caso con el flujo completo. Ya reuní material con una herramienta gratuita: úsalo como punto de partida, verifícalo y amplía la búsqueda donde falte. No confíes en el borrador sin revisarlo.`,
    `## Caso (des-identificado)\n${c.caseText}`, c.calcs ? `## Cálculos verificados\n${c.calcs}` : "", c.memoText ? `## Memo de imagen\n${c.memoText}` : "",
    c.labelsText ? `## Fichas técnicas\n${c.labelsText}` : "",
    `## Evidencia recuperada\n${c.articles.map(a => `- PMID ${a.pmid} (${a.year}, ${a.levelLabel}): ${a.title}`).join("\n")}`,
    `## Borrador de la herramienta gratuita (puede contener errores)\n${c.analysis.slice(0, 6000)}`,
    c.pending?.length ? `## Puntos que la revisión automática no pudo corregir\n${c.pending.map(p => `- ${p.tipo}: ${p.cita}`).join("\n")}` : ""].filter(Boolean).join("\n\n");
}
// Para ChatGPT: rol de revisor independiente con la misma lista que el consejo.
function gptPrompt(c) {
  return [`Actúa como revisor clínico independiente de medicina interna. Abajo hay un caso des-identificado, la evidencia recuperada de PubMed y un borrador de análisis hecho por otra herramienta. Revisa el borrador y responde en español con: 1) datos que no están en el caso, 2) términos médicos mal usados, 3) cifras o afirmaciones atribuidas a un PMID que el artículo no respalda, 4) recomendaciones que podrían perjudicar a este paciente, 5) diagnósticos importantes que faltan en el diferencial, 6) tu nivel de confianza en el plan con lo que lo cambiaría. Si no puedes verificar algo, dilo. No inventes referencias.`,
    `## Caso\n${c.caseText}`, c.calcs ? `## Cálculos verificados\n${c.calcs}` : "", c.memoText ? `## Memo de imagen\n${c.memoText}` : "",
    `## Evidencia recuperada\n${c.articles.map(a => `- PMID ${a.pmid} (${a.year}, ${a.levelLabel}): ${a.title}`).join("\n")}`,
    `## Borrador a revisar\n${c.analysis.slice(0, 6000)}`].filter(Boolean).join("\n\n");
}
function claudeHTML(id) {
  return `<div class="actions"><span class="hint">Segunda opinión con su cuenta gratuita:</span><button type="button" class="btn btn-small" data-claude="${id}" data-dest="claude">Claude</button><button type="button" class="btn btn-small" data-claude="${id}" data-dest="chatgpt">ChatGPT</button></div><p class="hint" id="claude-msg-${id}" aria-live="polite"></p>`;
}
const claudeCtx = {};
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-claude]"); if (!b) return;
  const id = b.dataset.claude; const gpt = b.dataset.dest === "chatgpt";
  const text = gpt ? gptPrompt(claudeCtx[id]) : claudePrompt(claudeCtx[id]);
  try { await navigator.clipboard.writeText(text); $("claude-msg-" + id).textContent = `Copiado. Se abrirá ${gpt ? "ChatGPT" : "Claude"} en otra pestaña: pegue con Ctrl+V y envíe.`; window.open(gpt ? "https://chatgpt.com/" : "https://claude.ai/new", "_blank", "noopener"); }
  catch { $("claude-msg-" + id).textContent = "No se pudo copiar automáticamente."; }
});

$("caso-btn").onclick = async () => {
  const raw = $("caso-texto").value.trim(); const out = $("caso-resultado");
  const say = (html, cls = "warn") => { out.hidden = false; out.innerHTML = `<div class="notice ${cls}">${html}</div>`; };
  if (raw.length < 40) return say("Describa el caso con más detalle: edad, motivo, evolución, laboratorios y medicamentos.");
  if (!$("caso-privacidad").checked) return say("Marque la casilla de privacidad para continuar.");
  if (!settings.ACCESS_CODE) { $("activar").hidden = false; $("activar-codigo").focus(); return say("Primero active la inteligencia artificial en el recuadro de arriba. Mientras tanto puede usar Buscar evidencia y Calculadoras."); }

  const btn = $("caso-btn"); busy(btn, true, "Analizando…"); client.stats.calls = 0; client.stats.cached = 0;
  out.hidden = true; $("caso-seguimiento").hidden = true;
  const s = stepper($("caso-pasos"), ["Protegiendo la privacidad", "Leyendo las imágenes con dos modelos", "Estructurando el caso", "Buscando evidencia en PubMed",
    "Segunda ronda de búsqueda", "Investigación profunda, solo si el caso lo requiere", "Buscando ensayos clínicos", "Consultando fichas técnicas oficiales", "Calculando la prueba clave", "Voces independientes de la junta",
    "Junta clínica y plan", "Consejo de revisión", "Verificando citas y cifras"]);
  const wait = i => secs => s.note(i, waitText(secs));

  try {
    s.start(0);
    const di = deidentify(raw.slice(0, 4000));
    const calcs = calcsBlock(di.text);
    s.done(0, di.removed.length ? "se quitaron " + di.removed.join(", ") : "sin identificadores detectados");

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

    s.start(2);
    const mentionsDrugs = /\b\d+\s*mg\b|metformina|insulina|estatina|omeprazol|losart|enalapril|glimepirida|aspirina/i.test(di.text);
    const structOk = c => { try { const j = parseJSONLoose(c); return (j.diferencial || []).length > 0 && (!mentionsDrugs || (j.farmacos || []).length > 0); } catch { return false; } };
    const r1 = await client.chat({ accept: structOk, system: P.CORE + "\n\n" + P.CASE_STRUCTURE, json: true, maxTokens: 3600,
      user: "CASO:\n" + di.text + (calcs ? "\n\n" + calcs : "") + (memo ? "\n\n" + memo : "") }, wait(2));
    let st = null;
    try { st = parseJSONLoose(r1.content); } catch { /* se reintenta abajo */ }
    // Si la estructura llegó cortada o vacía (sin diferencial o sin fármacos cuando el caso los menciona), se pide otra vez
    // a otro modelo y con más espacio: sin esta fase se pierden fármacos, interacciones, prueba clave y datos pendientes.
    if (!st || !(st.diferencial || []).length || (mentionsDrugs && !(st.farmacos || []).length)) {
      s.note(2, "la estructura llegó incompleta, se pide de nuevo");
      try {
        const r1b = await client.chat({ accept: structOk, system: P.CORE + "\n\n" + P.CASE_STRUCTURE, json: true, maxTokens: 4000, avoid: r1.model,
          user: "CASO:\n" + di.text + (calcs ? "\n\n" + calcs : "") + (memo ? "\n\n" + memo : "") }, wait(2));
        const st2 = parseJSONLoose(r1b.content);
        if ((st2.diferencial || []).length >= (st?.diferencial || []).length) st = st2;
      } catch { /* se queda con lo que haya */ }
    }
    st = st || { resumen: di.text.slice(0, 1200), diferencial: [], bisagras: [], residuo: [], busquedas: [], preguntas: [] };
    // Una estructura reparada puede traer elementos vacíos al final: se quitan.
    st.diferencial = (st.diferencial || []).filter(d => d && d.entidad); st.bisagras = (st.bisagras || []).filter(b => b && b.dato);
    st.busquedas = (st.busquedas || []).filter(b => b && b.consulta); st.farmacos = (st.farmacos || []).filter(f => f && (f.generico_en || f.nombre));
    st.residuo = (st.residuo || []).filter(x => typeof x === "string" && x.trim());
    // Respaldo por código: si la IA no listó los fármacos, se extraen del texto para no perder fichas e interacciones.
    if (!(st.farmacos || []).length) { const df = drugsFromText(di.text); if (df.length) { st.farmacos = df; s.note(2, `${plural(df.length, "fármaco", "fármacos")} tomados del texto por la página`); } }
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

    const structured0 = [
      "CASO ESTRUCTURADO:", st.resumen || "", st.marco_previo ? "Marco con el que llega: " + st.marco_previo : "",
      "Diferencial preliminar: " + (st.diferencial || []).map(d => `${d.entidad} (prueba: ${d.prueba || "?"})`).join("; "),
      "Residuo (no explicado): " + (st.residuo || []).join("; "),
      "Bisagras: " + (st.bisagras || []).map(b => `${b.dato} [${b.estado}]: ${b.por_que}`).join("; "),
    ].filter(Boolean).join("\n");

    s.start(3);
    // Búsquedas: primero las de los patrones que la página detecta por código (no dependen de la IA), luego las de la IA.
    const pat = patternSearches(raw);
    const aiSearches = (st.busquedas || []).filter(b => b && b.consulta).slice(0, 4);
    let searches = [...pat.slice(0, 4), ...aiSearches].slice(0, 7);
    if (!searches.length) {
      const dx = (st.diferencial || []).map(d => d.entidad_en || d.entidad).filter(Boolean)[0];
      searches = [{ proposito: "guia", consulta: dx ? translateQuery(dx).query : translateQuery(di.text.split(/[.\n]/).find(x => /dolor|perdida|pérdida|fiebre|disnea|ictericia|sangrado|debilidad/i.test(x)) || di.text.slice(0, 120)).query }];
    }
    if (!searches.some(b => b.proposito === "guia")) searches[0] = { ...searches[0], proposito: "guia" };
    if (pat.length) s.note(3, `patrones detectados por la página: ${pat.map(p => p.motivo).join("; ")}`);
    let ev = await sources.searchPubmed(toQueries(searches), msg => s.note(3, msg));
    s.done(3, `${pat.length ? `${plural(pat.length, "patrón clínico detectado", "patrones clínicos detectados")} por la página; ` : ""}${plural(ev.articles.length, "artículo pertinente", "artículos pertinentes")}${ev.offTopic.length ? `, ${ev.offTopic.length} fuera de tema descartados` : ""}${ev.retracted.length ? `, ${ev.retracted.length} retractados excluidos` : ""}`);

    s.start(4);
    const sr = await secondRound(structured0, ev, wait(4));
    ev = sr.ev;
    if (sr.preguntas.length) s.done(4, `${sr.preguntas.join("; ")}: ${plural(ev.added || 0, "artículo nuevo", "artículos nuevos")}`);
    else s.skip(4, sr.error ? "no disponible" : "la primera ronda cubrió lo decisivo");

    // Investigación profunda (P2c): solo si se cumple algún criterio de disparo
    const triggers = p2cTriggers(st, raw, ev);
    let dr = null;
    if (triggers.length) {
      s.start(5, "activada por " + triggers.join(", "));
      try { dr = await deepResearch(di, calcs, msg => s.note(5, msg), wait(5)); }
      catch (e) { onAuthError(e); dr = { ok: false, why: "no se pudo completar (" + e.message + ")" }; }
      if (dr.ok) { ev = mergeEvidence(ev, dr.ev); s.done(5, `${plural(dr.table.length, "candidato", "candidatos")}, ${dr.cycles} ${dr.cycles === 1 ? "ciclo" : "ciclos"}`); }
      else s.fail(5, dr.why);
    } else s.skip(5, "no hizo falta: ningún criterio de disparo");
    const deepText = dr && dr.ok ? `CANDIDATOS DE INVESTIGACIÓN PROFUNDA (P2c, generados sin etiquetas previas; responde a cada uno: aceptar, rechazar o reordenar con razón):\n${dr.tableText}\nDos patologías: ${dr.dual || "no evaluado"}. Residuo: ${dr.residuo.join("; ") || "ninguno"}` : "";

    s.start(6);
    let trials = [];
    try { trials = await sources.searchTrials(st.ensayos, { countryFirst: settings.COUNTRY, max: 6 }); s.done(6, `${trials.length} reclutando`); }
    catch { s.fail(6, "no disponible"); }

    s.start(7);
    const lab = await officialLabels(st.farmacos);
    if (lab.list.length) s.done(7, `${lab.labels.size} de ${lab.list.length} fichas, ${plural(lab.inter.length, "interacción documentada", "interacciones documentadas")}`);
    else s.skip(7, "sin fármacos en el caso");

    s.start(8);
    ev = populationFilter(ev, raw);
    const deepArts = dr && dr.ok ? dr.table.flatMap(k => k.evidencia).filter((x, i, arr) => arr.findIndex(y => y.pmid === x.pmid) === i).sort((x, y) => x.rank - y.rank).slice(0, 2) : [];
    const forAI = [...pickForAI(ev.articles.filter(x => !deepArts.some(d => d.pmid === x.pmid)), Math.min(10, Math.max(8, settings.MAX_EVIDENCE_FOR_AI)) - deepArts.length), ...deepArts];
    // Prueba clave: la de la IA; si no la definió, la del patrón detectado por la página.
    if (!st.prueba_clave?.prueba) { const pk = patternKeyTest(raw); if (pk) st.prueba_clave = { ...pk, pretest_pct: 0, base_pretest: "", fromPattern: true }; }
    const kt = await keyTest(st.prueba_clave, ev.articles, wait(8));
    if (kt.ok) { s.done(8, `${kt.prueba}: si positiva ${kt.res.postPos}%, si negativa ${kt.res.postNeg}%`); if (!forAI.includes(kt.article)) forAI.push(kt.article); }
    else s.skip(8, kt.why);
    const calcsAll = [calcs, kt.ok ? kt.text : ""].filter(Boolean).join("\n");
    const structured = [structured0, "", "TEXTO ORIGINAL (des-identificado, recortado):", di.text.slice(0, 1500), calcsAll, memo, deepText].filter(Boolean).join("\n");

    s.start(9);
    const iv = await independentVoices(structured, forAI, wait(9));
    if (iv.ok) s.done(9, iv.model); else s.skip(9, "no disponible");

    s.start(10);
    const labShort = lab.inter.length ? "INTERACCIONES DE FICHA (FDA):\n" + lab.inter.map(x => `- ${x.de} + ${x.con}: «${x.texto.slice(0, 160)}»`).join("\n") : "";
    const r2 = await client.complete({ system: P.CORE + "\n\n" + P.CASE_BOARD, maxTokens: 2600,
      user: [structured, voicesText(iv), labShort, P.evidenceBlock(forAI), P.trialsBlock(trials.slice(0, 5))].filter(Boolean).join("\n\n") },
      "## 9", wait(10), n => s.note(10, `la respuesta se cortó, completando (${n})`));
    s.done(10, r2.model);

    s.start(11);
    const ctx = { caseText: di.text, calcs: [calcsAll, lab.text].filter(Boolean).join("\n\n"), memoText: memo, articles: forAI, writer: r2.model };
    const rv = await reviewAnalysis(r2.content, ctx, wait(11));
    const dl = doseLock(rv.text, di.text); rv.text = dl.text; rv.locked = dl.locked;
    // Correcciones de seguridad por código (no dependen de votos): desconocido ≠ ausente, cetoacidosis sin datos,
    // oncología prematura, persistencia tras prueba negativa, diferencial sin porcentajes, confianza en tres ejes.
    const crit = criticalMissing(di.text);
    const alertOn = /ALERTA de patrón/.test(calcs || "") || patternSearches(raw).some(p => p.prioridad === 1) || !!st.urgencia;
    const sf = safetyFixes(rv.text, { caseText: di.text, alert: alertOn, missing: crit.length }); rv.text = sf.text; rv.safety = sf.log;
    for (const k of ["pending", "single"]) rv[k] = (rv[k] || []).filter(x => x.tipo !== "calibracion"); // los porcentajes ya no existen
    s.done(11, councilLine(rv));

    s.start(12);
    const an = analysisHTML(rv.text, forAI, trials);
    s.done(12, `${an.gate.used.length} citas verificadas${an.gate.removed.length ? `, ${an.gate.removed.length} eliminadas` : ""}`);

    const count = k => forAI.filter(a => a.level === k).length;
    const capExtra = [];
    if (dr && !dr.ok) capExtra.push("La investigación profunda se activó pero no se completó.");
    const cap = capacity({ writer: r2.model, fallbacks: r2.fallbacks || [], rv, iv, extra: capExtra });
    // Ficha completa aunque la estructura haya fallado: lo que falte se toma del análisis ya revisado.
    const secText = n => (rv.text.match(new RegExp(`^#{1,3}\\s*${n}\\b[^\\n]*\\n([\\s\\S]*?)(?=^#{1,3}\\s*\\d|$(?![\\s\\S]))`, "m")) || [, ""])[1];
    // Viñetas o filas de tabla (primera celda), sin encabezados ni separadores.
    const bullets = t => t.split("\n").map(l => {
      const b = l.match(/^\s*[-*•]\s+(?:\*\*)?([^:*\n]{4,120})/); if (b) return b[1].trim();
      if (/^\s*\|?\s*:?-{2,}/.test(l)) return "";
      const cells = l.split(/\t|\|/).map(c => c.replace(/\*\*/g, "").trim()).filter(Boolean);
      return cells.length >= 2 && !/^(dato|datos?|qué falta|elemento)$/i.test(cells[0]) ? cells[0].slice(0, 120) : "";
    }).filter(Boolean);
    const pendShow = pendientes.length ? pendientes.map(b => b.dato) : bullets(secText(8)).slice(0, 5);
    const residuoShow = (st.residuo || []).length ? st.residuo : (dr && dr.ok && dr.residuo?.length ? dr.residuo
      : (() => { const l = secText(2).split("\n").find(x => /residuo|marcadores muy alterados|no explicad|sin explicar/i.test(x));
          return l ? [l.replace(/\*\*/g, "").replace(/^\s*[-*•]\s*/, "").replace(/^(?:Residuo|Hallazgos? sin explicar)[^:]*:\s*/i, "").slice(0, 220)] : []; })());
    const decision = (rv.text.match(/DECISI[ÓO]N:\s*([^\n]+)/i) || [, ""])[1].replace(/\*\*/g, "").trim();
    const ktShow = kt.ok ? `${esc(kt.prueba)} para ${esc(kt.entidad)}: de ${kt.pre}% a ${kt.res.postPos}% si positiva y ${kt.res.postNeg}% si negativa`
      : st.prueba_clave?.prueba ? `${esc(st.prueba_clave.prueba)}${st.prueba_clave.entidad ? " para " + esc(st.prueba_clave.entidad) : ""}; no se calculó el cambio de probabilidad (${esc(kt.why)})`
      : decision ? `${esc(decision)}; no se calculó el cambio de probabilidad (${esc(kt.why)})` : esc(kt.why);
    const ficha = `<dl class="ficha">
      <dt>Evidencia usada</dt><dd>${plural(forAI.length, "artículo", "artículos")}: ${plural(count("guia"), "guía", "guías")}, ${plural(count("ma"), "metaanálisis o revisión sistemática", "metaanálisis o revisiones sistemáticas")}, ${plural(count("eca"), "ensayo aleatorizado", "ensayos aleatorizados")}${sr.preguntas.length ? "; incluye segunda ronda" : ""}</dd>
      <dt>Ensayos reclutando</dt><dd>${trials.length}${trials.some(t => t.local) ? `, ${trials.filter(t => t.local).length} con sede en ${esc(countryName())}` : ""}</dd>
      <dt>Imágenes</dt><dd>${memos.length ? memos.map(m => (m.both ? "doble lectura" : "una lectura") + " de " + esc(m.modalidad || m.name)).join("; ") : "ninguna"}</dd>
      <dt>Datos críticos que faltan</dt><dd>${crit.length ? crit.map(x => esc(x.dato)).join("; ") : "ninguno detectado por la página"}</dd>
      <dt>Datos pendientes que cambian la conducta</dt><dd>${pendShow.length ? pendShow.map(esc).join("; ") : "ninguno"}</dd>
      <dt>Hallazgos sin explicar</dt><dd>${residuoShow.length ? residuoShow.map(esc).join("; ") : "ninguno"}</dd>
      <dt>Investigación profunda</dt><dd>${dr ? (dr.ok ? `activada (${esc(triggers.join(", "))}): ${plural(dr.table.length, "candidato", "candidatos")}, abajo` : "activada, sin completar: " + esc(dr.why)) : "no hizo falta: ningún criterio de disparo"}</dd>
      <dt>Prueba clave</dt><dd>${ktShow}</dd>
      <dt>Fármacos e interacciones</dt><dd>${lab.list.length ? `${lab.labels.size} fichas oficiales consultadas, ${plural(lab.inter.length, "interacción documentada", "interacciones documentadas")}${(st.polifarmacia || []).length ? `; ${st.polifarmacia.length} más sugeridas por el modelo` : ""}` : "sin fármacos"}</dd>
      <dt>Exposiciones</dt><dd>${esc(st.exposiciones || "no reportado")}</dd>
      <dt>Estado funcional</dt><dd>${esc(st.funcional || "no reportado")}</dd>
      <dt>Metas de atención</dt><dd>${esc(st.metas_atencion || "no reportado")}</dd>
      <dt>Criterio paliativo</dt><dd>${st.paliativo?.activado ? "activado: " + esc(st.paliativo.motivo || "") + ". Conviene plantear en paralelo el plan de confort." : "no activado" + (st.paliativo?.motivo ? ": " + esc(st.paliativo.motivo) : "")}</dd>
      <dt>Consejo de revisión</dt><dd>${councilLine(rv)}</dd>
      <dt>Dosis y metas</dt><dd>${rv.locked.length ? `${plural(rv.locked.length, "dosis o meta sin cita marcada", "dosis o metas sin cita marcadas")} «verificar en guía/IPP» por la página` : "todas citadas o ya marcadas para verificar"}</dd>
      <dt>Citas</dt><dd>${an.gate.used.length} verificadas contra PubMed${an.gate.removed.length ? `, ${an.gate.removed.length} eliminadas` : ""}</dd>
      <dt>Capacidad</dt><dd>${cap.level === "full" ? "completa" : (cap.level === "low" ? "baja: " : "reducida: ") + esc(cap.facts.join(" "))}</dd>
      <dt>Consultas a la IA</dt><dd>${plural(client.stats.calls, "nueva", "nuevas")}${client.stats.cached ? `, ${plural(client.stats.cached, "reutilizada", "reutilizadas")} de un análisis idéntico de las últimas 24 h` : ""}</dd>
      <dt>Modelos</dt><dd>${esc(r2.model)} redactó${(r2.fallbacks || []).length ? ` (antes no respondieron: ${esc(r2.fallbacks.map(f => f.split(":")[0] + " " + (f.match(/: (\d{3})/) || [])[1]).join("; "))})` : ""}${iv.ok ? "; " + esc(iv.model) + " dio las voces independientes" : ""}${(rv.panel || []).filter(x => x.ok).length ? "; revisaron " + esc(rv.panel.filter(x => x.ok).map(x => x.model).join(", ")) : ""}</dd></dl>`;
    const ktHTML = kt.ok ? `<h2>Prueba clave, calculada por la página</h2>
      <p>${esc(kt.prueba)} para ${esc(kt.entidad)}. Probabilidad pre-prueba ${kt.pre}% (${esc(kt.base || "estimación del caso")}). Sensibilidad ${kt.sens}% y especificidad ${kt.esp}% según PMID <a class="cite" href="https://pubmed.ncbi.nlm.nih.gov/${kt.article.pmid}/" target="_blank" rel="noopener">${kt.article.pmid}</a>${kt.poblacion ? ", medidas en " + esc(kt.poblacion) : ""}.</p>
      <p>Si sale positiva: <strong>${kt.res.postPos}%</strong>. Si sale negativa: <strong>${kt.res.postNeg}%</strong>. Razones de verosimilitud: LR+ ${kt.res.lrPos === Infinity ? "∞" : kt.res.lrPos}, LR− ${kt.res.lrNeg}.</p>
      <p class="hint">La probabilidad pre-prueba es una estimación de la IA; cámbiela en Calculadoras, Bayes, si su juicio clínico es otro. Si ningún resultado cruza su umbral para actuar, la prueba no cambia la conducta.</p>` : "";
    const ixModel = (st.polifarmacia || []).length ? `<h3>Otras interacciones sugeridas por el modelo (verificar)</h3><div class="table-wrap"><table><thead><tr><th>Par</th><th>Dirección</th><th>Efecto</th><th>Gravedad</th><th>Manejo</th></tr></thead><tbody>${
      st.polifarmacia.map(x => `<tr><td>${esc(x.par)}</td><td>${esc(x.direccion)}</td><td>${esc(x.efecto)}</td><td>${esc(x.gravedad)}</td><td>${esc(x.manejo)}</td></tr>`).join("")}</tbody></table></div>
      <p class="hint">Conocimiento del modelo (★☆☆), no de la ficha: confírmelo antes de actuar.</p>` : "";
    const calcHTML = calcs ? `<h2>Cálculos hechos por la página, no por la IA</h2><ul>${calcs.split("\n- ").slice(1).map(c => `<li>${esc(c)}</li>`).join("")}</ul>` : "";
    st.preguntas = st.preguntas || [];
    const ask = (field, q) => { if (/no reportad/i.test(st[field] || "no reportado") && !st.preguntas.some(x => new RegExp(q.split(" ")[1], "i").test(x))) st.preguntas.push(q); };
    ask("exposiciones", "¿Qué trabajos ha tenido, incluidos los de hace décadas, y a qué estuvo expuesto (solventes, polvos, metales, pesticidas)?");
    ask("funcional", "¿Cómo es su estado funcional hoy y cómo era hace 3 y 6 meses?");
    ask("metas_atencion", "¿Qué metas de atención se han conversado con el paciente o la familia, y quién decide si él no puede?");
    const preguntas = st.preguntas.length ? `<h2>Preguntas para completar el caso</h2><ul>${st.preguntas.map(q => `<li>${esc(q)}</li>`).join("")}</ul>` : "";

    const cleanAnalysis = rv.text.replace(/⟦\/?FIX⟧|⟦DEL⟧/g, "");
    lastCase = { structured, kt, analysis: cleanAnalysis, forAI, trials, ctx };
    fbContext.caso = { modo: "caso", modelos: [r2.model, iv.model, ...(rv.panel || []).filter(x => x.ok).map(x => x.model)].filter(Boolean), caso: di.text.slice(0, 300), correcciones: rv.applied.length, pendientes: rv.pending.length };
    claudeCtx.caso = { caseText: di.text, calcs: calcsAll, memoText: memo, labelsText: lab.text, articles: forAI, analysis: cleanAnalysis, pending: rv.pending };
    out.hidden = false;
    const resumen = summaryHTML({ text: rv.text, calcs, crit, pat, st, cap, rv });
    setTimeout(() => fillImpact(ev.articles), 0); // impacto de la evidencia consultada (NIH iCite)
    // Orden: primero lo que decide (resumen, análisis, cálculos), luego el razonamiento y las fuentes, al final la auditoría.
    out.innerHTML = `<div id="caso-imprimible">${draftBanner()}${resumen}${capacityHTML(cap)}${memoHTML(memos)}<h2 class="res-section">Análisis completo</h2>${an.html}${ktHTML}${calcHTML}${preguntas}
      <details class="fold"><summary>Razonamiento de la junta, fármacos y calidad de la evidencia</summary>${deepHTML(dr, triggers)}${voicesHTML(iv, forAI)}${labelsHTML(lab)}${ixModel}${gradeHTML(forAI)}</details>
      <details class="fold"><summary>Evidencia consultada: ${plural(ev.articles.length, "artículo", "artículos")} y ${plural(trials.length, "ensayo", "ensayos")}</summary>
      ${evidenceListHTML(ev.articles, ev.retracted, "Artículos")}${ev.offTopic.length ? `<p class="log">Apartados por no mencionar los términos clave o por ser de otra población (embarazo, pediatría, animales): ${ev.offTopic.map(a => "PMID " + a.pmid).join(", ")}.</p>` : ""}${trials.length ? '<h2 class="group-title">Ensayos clínicos reclutando</h2>' + trials.map(trialHTML).join("") : ""}
      ${logHTML(ev.log, "generada por IA a partir del caso")}</details>
      <details class="fold"><summary>Auditoría: cómo se generó y se verificó${rv.pending.length ? ` (${plural(rv.pending.length, "punto", "puntos")} por verificar)` : ""}</summary>${ficha}${reviewHTML(rv)}</details></div>${actionsHTML("caso-imprimible")}${claudeHTML("caso")}${feedbackHTML("caso")}`;
    vadLinks($("caso-imprimible"), (st.farmacos || []).map(f => f.nombre));
    $("caso-seguimiento").hidden = false; $("seg-resultado").hidden = true; $("seg-texto").value = "";
    out.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    onAuthError(e);
    out.hidden = false; out.innerHTML = `<div class="notice alert">No se pudo completar el análisis: ${esc(e.message)}</div>`;
  } finally { busy(btn, false); }
};

// =====================================================================
// INVESTIGACIÓN PROFUNDA (P2c del skill): se activa SOLA dentro del análisis cuando se cumple
// algún criterio de disparo. Fenotipo primero, sin etiquetas previas, ciclos acotados.
// =====================================================================
const HUM = 'NOT (animals[mh] NOT humans[mh]) NOT "retracted publication"[pt]';
const tq = s => String(s || "").replace(/["()[\]]/g, " ").replace(/\s+/g, " ").trim();
// Combinaciones de hallazgos SIN comillas (PubMed mapea términos) y de menos a más estrictas.
function comboQueries(findings) {
  const f = findings.filter(x => x && x.en).map(x => tq(x.en)).slice(0, 5);
  const out = [];
  const pair = (a, b) => ({ label: `Combinación: ${a} + ${b}`, term: `(${a}) AND (${b}) ${HUM}`, retmax: 4, terms: [] });
  if (f.length >= 3) out.push({ label: `Combinación: ${f[0]} + ${f[1]} + ${f[2]}`, term: `(${f[0]}) AND (${f[1]}) AND (${f[2]}) ${HUM}`, retmax: 5, terms: [] });
  if (f.length >= 2) out.push(pair(f[0], f[1]));
  if (f.length >= 3) out.push(pair(f[0], f[2]), pair(f[1], f[2]));
  if (f[0]) out.push({ label: `Diagnóstico diferencial: ${f[0]}`, term: `(${f[0]}) AND (differential diagnosis OR etiology) ${HUM}`, retmax: 4, terms: [] });
  return out;
}
const normName = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const TRIGGERS = { T1: "ninguna hipótesis explica la mayoría de los hallazgos", T2: "3 o más hipótesis sin prueba que las separe", T3: "odisea diagnóstica",
  T4: "afecta varios sistemas", T5: "poca evidencia para la hipótesis principal", T6: "falla de 2 o más tratamientos", T7: "sospecha de enfermedad rara", T8: "lo pidió el médico" };

// Criterios de disparo: los que indica el modelo y los que comprueba la página.
// Población equivocada: embarazo o pediatría cuando el caso no lo es. Se apartan, no se borran.
function populationFilter(ev, text) {
  const pregnant = /embaraz|gestaci|gestante|puerper|pregnan/i.test(text);
  const age = +((text.match(/(\d{1,3})\s*años/i) || [])[1] || NaN);
  const adult = !(age < 18) && !/\b(niñ[oa]|lactante|neonat|pedi[aá]tric|adolescente)/i.test(text);
  const bad = a => { const t = (a.title || "").toLowerCase();
    return (!pregnant && /gestational|pregnan|pregnancy|obstetric|preeclampsia|postpartum/.test(t)) || (adult && /\b(children|child|pediatric|paediatric|infant|neonat|adolescent)/.test(t))
      || /\b(mice|mouse|murine|rats?|rodent|in vitro|zebrafish|porcine|canine|dogs?|cats?|feline|equine|horses?|bovine|cattle|sheep|pigs?|veterinar\w*)\b/.test(t); }; // estudios en animales o in vitro
  const out = ev.articles.filter(bad);
  if (!out.length) return ev;
  return { ...ev, articles: ev.articles.filter(a => !bad(a)), offTopic: [...(ev.offTopic || []), ...out] };
}

function p2cTriggers(st, text, ev) {
  const fired = new Set((st.p2c || []).map(x => String(x).toUpperCase().match(/T\d/)?.[0]).filter(Boolean));
  if (/nadie sabe|sin diagn[oó]stico|no (?:le )?encuentran|investigaci[oó]n profunda|caso raro|enfermedad rara|odisea/i.test(text)) fired.add("T8");
  if (ev.articles.length < 3) fired.add("T5");
  if ((st.residuo || []).filter(Boolean).length >= 2) fired.add("T1"); // 2 o más hallazgos que ninguna hipótesis explica
  return [...fired].filter(t => TRIGGERS[t]);
}

async function deepResearch(di, calcs, note, onWait) {
  note("vector de fenotipo sin etiquetas previas");
  const rp = await client.chat({ system: P.CORE + "\n\n" + P.DEEP_PHENOTYPE, json: true, maxTokens: 1800, user: "CASO:\n" + di.text + (calcs ? "\n\n" + calcs : "") }, onWait);
  const ph = parseJSONLoose(rp.content);
  const core = (ph.core || []).filter(x => x && x.es).slice(0, 8);
  if (core.length < 2) return { ok: false, why: "no hubo suficientes hallazgos objetivos" };
  const labels = ph.etiquetas_previas || [];

  note("traduciendo hallazgos a HPO y buscando fenotipos parecidos");
  const hpo = (await Promise.all(core.map(c => c.en ? sources.toHPO(c.en) : null))).filter(Boolean).filter((h, i, arr) => arr.findIndex(x => x.id === h.id) === i);
  const mon = await sources.monarchCandidates(hpo.map(h => h.id), 10);

  const phenoText = ["FENOTIPO (sin diagnósticos previos):",
    "Core: " + core.map(c => c.es + (c.raro ? " [específico]" : "")).join("; "),
    "Soft: " + (ph.soft || []).map(c => c.es).join("; "),
    "Negativos (buscados y ausentes): " + (ph.negativos || []).map(c => c.es).join("; "),
    "Secuencia temporal: " + (ph.temporal || "no indicada"), "Episódico: " + (ph.episodico ? "sí" : "no"),
    "Exposiciones: " + (ph.exposiciones || "no reportado"), calcs].filter(Boolean).join("\n");
  const monText = mon.ok ? "CANDIDATOS DE MONARCH (coincidencia de fenotipos):\n" + mon.items.map(m => `- ${m.name} (${m.id}, similitud ${m.score})`).join("\n") : "CANDIDATOS DE MONARCH: no disponible";

  const rarest = [...core.filter(c => c.raro), ...core.filter(c => !c.raro)];
  let ev = { articles: [], retracted: [], offTopic: [], log: [] };
  const cands = new Map(); let residuo = []; let dual = ""; let cycles = 0; let stop = "presupuesto: 3 ciclos";
  let nextQueries = comboQueries(rarest);
  if (mon.ok) nextQueries.push(...mon.items.slice(0, 2).map(m => ({ label: `Candidato Monarch: ${m.name}`, term: `(${tq(m.name)}) ${HUM}`, retmax: 3, terms: [] })));
  const byCand = new Map(); // evidencia encontrada para cada candidato (asignada por código)
  for (let c = 0; c < 3; c++) {
    cycles = c + 1; note(`ciclo ${cycles} de 3: buscando por combinaciones de hallazgos`);
    if (nextQueries.length) ev = mergeEvidence(ev, await sources.searchPubmed(nextQueries));
    const prev = cands.size ? "CICLOS PREVIOS: candidatos " + [...cands.values()].map(x => x.entidad).join("; ") + ". Residuo: " + residuo.join("; ") : "CICLOS PREVIOS: ninguno";
    note(`ciclo ${cycles} de 3: generando candidatos`);
    const rc = await client.chat({ system: P.CORE + "\n\n" + P.DEEP_CYCLE, json: true, maxTokens: 2200,
      user: [phenoText, monText, prev, P.evidenceBlock(ev.articles.slice(0, 10))].join("\n\n") }, onWait);
    const j = parseJSONLoose(rc.content);
    let nuevos = 0; const fresh = [];
    for (const k of (j.candidatos || [])) {
      if (!k || !k.entidad || !k.prueba) continue;
      const explica = (k.explica || []).filter(e => core.some(c2 => findLoose(c2.es, e) !== -1 || findLoose(e, c2.es) !== -1));
      const key = normName(k.entidad);
      if (!cands.has(key)) { nuevos++; fresh.push(k); }
      cands.set(key, { ...k, explica, overlap: Math.round(100 * explica.length / core.length) });
    }
    // Evidencia propia de cada candidato nuevo: búsqueda por su nombre en inglés + el hallazgo más específico
    const cq = fresh.filter(k => k.entidad_en).slice(0, 3).map(k => ({ key: normName(k.entidad), q: { label: `Candidato: ${k.entidad_en}`, term: `(${tq(k.entidad_en)}) AND (${tq(rarest[0].en || "")}) ${HUM}`, retmax: 3, terms: [] } }));
    for (const { key, q } of cq) {
      const r = await sources.searchPubmed([q]);
      byCand.set(key, r.articles.slice(0, 3)); ev = mergeEvidence(ev, r);
    }
    residuo = (j.residuo || []).filter(Boolean); dual = j.dos_patologias || dual;
    const all = [...cands.values()];
    if (c > 0 && nuevos === 0) { stop = "saturación: un ciclo sin candidatos nuevos"; break; }
    if (all.length && all.length <= 3 && !residuo.length) { stop = "resolución: 3 o menos candidatos, cada uno con su prueba"; break; }
    if (all.some(x => x.tiempo_sensible && x.tratable && x.overlap >= 60)) { stop = "escalamiento: candidato tratable y urgente"; break; }
    nextQueries = (j.nuevas_busquedas || []).slice(0, 2).map(b => ({ label: `Residuo: ${b.consulta}`, term: `(${tq(b.consulta)}) ${HUM}`, retmax: 5, terms: [] }));
  }
  for (const [key, k] of cands) if (k.overlap < 25 && !(k.tratable && k.tiempo_sensible)) cands.delete(key); // explica casi nada: ruido de la búsqueda por fenotipos
  const table = [...cands.entries()].map(([key, k]) => ({ ...k, evidencia: [...(byCand.get(key) || []), ...ev.articles.filter(a => (k.pmids || []).map(String).includes(a.pmid))].filter((a, i, arr) => arr.findIndex(b => b.pmid === a.pmid) === i).slice(0, 3) }))
    .sort((a, b) => ((a.tratable && a.tiempo_sensible) ? 0 : a.tratable ? 1 : 2) - ((b.tratable && b.tiempo_sensible) ? 0 : b.tratable ? 1 : 2) || b.overlap - a.overlap).slice(0, 8);
  const tableText = table.map((k, i) => `${i + 1}. ${k.entidad} (${k.nivel || "?"}): explica ${k.overlap}% de los hallazgos; no explica: ${(k.no_explica || []).join(", ") || "—"}; prueba: ${k.prueba}; ${k.tratable ? "tratable" : "no tratable"}${k.tiempo_sensible ? ", urgente" : ""}${k.evidencia.length ? "; " + k.evidencia.map(a => `[PMID:${a.pmid}]`).join(" ") : ""}`).join("\n");
  return { ok: true, core, ph, labels, hpo, mon, cycles, stop, table, tableText, residuo, dual, ev };
}

function deepHTML(dr, triggers) {
  if (!dr) return "";
  if (!dr.ok) return `<section class="memo"><h2>Investigación profunda</h2><p>Se activó (${esc(triggers.join(", "))}) pero ${esc(dr.why)}.</p></section>`;
  const row = (k, i) => `<tr><td>${i + 1}</td><td>${esc(k.entidad)}</td><td>${esc(k.nivel || "?")}</td><td class="num">${k.overlap}% (${k.explica.length} de ${dr.core.length})</td><td>${esc((k.no_explica || []).join("; ") || "—")}</td><td>${esc(k.prueba)}</td><td>${k.tratable ? (k.tiempo_sensible ? "sí, prioritario" : "sí") : "no"}</td><td>${k.evidencia.length ? k.evidencia.map(a => `<a class="cite" href="${a.url}" target="_blank" rel="noopener">PMID ${a.pmid}</a>`).join(" ") : "sin artículo"}</td></tr>`;
  return `<section class="memo deep"><h2>Investigación profunda (se activó sola)</h2>
    <p class="meta">Motivo: ${esc(triggers.map(t => `${t}, ${TRIGGERS[t]}`).join("; "))}. ${dr.cycles} de 3 ciclos; se detuvo por ${esc(dr.stop)}. Los diagnósticos previos (${esc(dr.labels.join("; ") || "ninguno")}) no se usaron para buscar.</p>
    <p class="notice warn">Son hipótesis para probar, no hallazgos: para eso está la prueba discriminante de cada una. La columna "Explica" la calcula la página contando los hallazgos centrales que cada candidato cubre.</p>
    <dl class="ficha"><dt>Hallazgos centrales</dt><dd>${dr.core.map(c => esc(c.es) + (c.raro ? " (específico)" : "")).join("; ")}</dd>
      <dt>Negativos</dt><dd>${(dr.ph.negativos || []).map(c => esc(c.es)).join("; ") || "no reportados"}</dd>
      <dt>Términos HPO</dt><dd>${dr.hpo.length ? dr.hpo.map(h => `${esc(h.name)} (${esc(h.id)})`).join("; ") : "no disponible"}</dd>
      <dt>Monarch</dt><dd>${dr.mon.ok ? dr.mon.items.slice(0, 5).map(m => esc(m.name)).join("; ") : "no respondió; se siguió sin él"}</dd>
      <dt>Dos patologías</dt><dd>${esc(dr.dual || "no evaluado")}</dd>
      <dt>Residuo</dt><dd>${dr.residuo.map(esc).join("; ") || "ninguno"}</dd></dl>
    <div class="table-wrap"><table><thead><tr><th>Orden</th><th>Candidato</th><th>Nivel</th><th>Explica</th><th>No explica</th><th>Prueba discriminante</th><th>Tratable</th><th>Evidencia</th></tr></thead><tbody>${dr.table.map(row).join("")}</tbody></table></div>
    <p class="hint">Orden: primero lo tratable y prioritario aunque sea menos probable, después lo que más explica.</p></section>`;
}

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
    { const dl = doseLock(rv.text, ctx.caseText); rv.text = dl.text; rv.locked = dl.locked;
      const sf = safetyFixes(rv.text, { caseText: ctx.caseText, alert: false, missing: criticalMissing(ctx.caseText).length }); rv.text = sf.text; rv.safety = sf.log.filter(x => x.tipo !== "tres_ejes"); }
    const an = analysisHTML(rv.text, lastCase.forAI, lastCase.trials);
    out.hidden = false;
    out.innerHTML = `<div id="seg-imprimible">${draftBanner()}${capacityHTML(capacity({ writer: r.model, fallbacks: r.fallbacks || [], rv }))}${an.html}${reviewHTML(rv)}<p class="meta">Generado con ${esc(r.model)}.</p></div>${actionsHTML("seg-imprimible")}`;
    vadLinks($("seg-imprimible"));
    lastCase.analysis += "\n\nACTUALIZACIÓN:\n" + rv.text.replace(/⟦\/?FIX⟧|⟦DEL⟧/g, "");
    lastCase.ctx = ctx;
  } catch (e) { onAuthError(e); out.hidden = false; out.innerHTML = `<div class="notice alert">${esc(e.message)}</div>`; }
  finally { busy(btn, false); }
};

// =====================================================================
// BIBLIOTECA POR TEMA (modos M2/M3/M4 del skill): varias fuentes oficiales, funciona sin IA
// =====================================================================
const TOPICS_KEY = "asistente-clinico-temas";
const topicsLoad = () => { try { return JSON.parse(localStorage.getItem(TOPICS_KEY) || "[]"); } catch { return []; } };
const topicsSave = t => { try { localStorage.setItem(TOPICS_KEY, JSON.stringify(t.slice(0, 30))); return true; } catch { return false; } };
function renderTopics() {
  const t = topicsLoad(); const box = $("mis-temas");
  box.hidden = !t.length;
  box.innerHTML = t.length ? `<span class="hint">Mis temas:</span>` + t.map((x, i) => `<button type="button" class="chip saved" data-mi="${i}">${esc(x.tema)}<span class="x" data-borrar="${i}" aria-label="Quitar ${esc(x.tema)}">×</span></button>`).join("") : "";
}
const epmcHTML = (x, label, isNew) => `<div class="art"><div class="art-side"><span class="lvl">${esc(label)}</span>${esc(x.year)}${x.oa ? "<br>Texto completo gratuito" : ""}${isNew ? '<span class="new-badge">Nuevo</span>' : ""}</div>
  <div><div class="t"><a href="${x.url}" target="_blank" rel="noopener">${esc(x.title)}</a></div><p class="m">${esc(x.authors)}${x.journal ? ". " + esc(x.journal) : ""}${x.year ? ", " + esc(x.year) : ""}${x.pmid ? ". PMID " + x.pmid : ""}</p></div></div>`;

// ---------- Un artículo concreto (modo M9 del skill): ficha + evaluación crítica ----------
const looksLikeArticle = t => /pubmed\.ncbi\.nlm\.nih\.gov\/\d+|^\s*(?:pmid\s*:?\s*)?\d{6,9}\s*$|\b10\.\d{4,9}\/\S+/i.test(t);
let lastArticle = null;
async function runArticle(input) {
  const btn = $("ev-btn"); busy(btn, true, "Buscando el artículo…");
  const st = $("ev-estado"); st.hidden = true;
  $("ev-resultados").innerHTML = ""; $("art-relacionados").innerHTML = ""; $("ev-indice").hidden = true; $("ev-query").hidden = true; $("ev-ia-zona").hidden = true; $("art-zona").hidden = true; $("art-resultado").hidden = true;
  try {
    const f = await sources.findArticle(input);
    if (!f.pmids.length) { show(st, "No se encontró ese artículo en PubMed. Revise el PMID o el DOI, o pegue el título exacto (normalmente en inglés).", "warn"); return; }
    if (f.pmids.length > 1) {
      const list = await sources.fetchArticles(f.pmids);
      $("ev-resultados").innerHTML = `<h2 class="group-title">¿Cuál de estos es?</h2>` + list.map(a => `<div class="art"><div class="art-side"><span class="lvl">${esc(a.levelLabel)}</span>${esc(a.year)}</div><div><div class="t">${esc(a.title)}</div><p class="m">${esc(a.authors)}. ${esc(a.journal)}. PMID ${a.pmid}</p><button type="button" class="btn btn-small" data-elegir="${a.pmid}">Evaluar este</button></div></div>`).join("");
      return;
    }
    const pmid = f.pmids[0];
    const [arts, sim, ft] = await Promise.all([sources.fetchArticles([pmid]), sources.similar(pmid), sources.fullText(pmid)]);
    const a = arts[0]; if (!a) throw new Error("PubMed no devolvió el registro.");
    const g = gradeAssess(a); const inst = instrumentFor(a);
    lastArticle = { a, inst, ft };
    const warn = a.retracted ? `<div class="urgent">Artículo RETRACTADO. No debe usarse como evidencia.</div>` : "";
    const flags = a.flags.filter(x => !/español/.test(x)).map(x => `<p class="notice warn">${esc(x)}: revise si la corrección o la nota afecta el resultado principal.</p>`).join("");
    const links = [`<a href="${a.url}" target="_blank" rel="noopener">PubMed</a>`, a.doi ? `<a href="https://doi.org/${esc(a.doi)}" target="_blank" rel="noopener">Revista (DOI)</a>` : "",
      ft ? `<a href="${ft.url}" target="_blank" rel="noopener">${ft.oa ? "Texto completo gratuito" : "Europe PMC"}</a>` : ""].filter(Boolean).join(", ");
    $("ev-resultados").innerHTML = `<section class="result art-card">${warn}${flags}
      <h2>${esc(a.title)}</h2>
      <p class="meta">${esc(metaLine(a.authors, a.journal + ", " + a.year, "PMID " + a.pmid, "Encontrado por " + f.how))}.</p>
      <dl class="ficha">
        <dt>Diseño</dt><dd>${esc(a.levelLabel)} (${esc(a.pubTypes.join(", "))})</dd>
        <dt>Nivel máximo</dt><dd>${esc(a.ntier)}</dd>
        <dt>GRADE preliminar</dt><dd>${g.start ? `${GRADE_SYM[g.start]} de partida → ${GRADE_SYM[g.final]}${g.flags.length ? "; " + esc(g.flags.join("; ")) : ""}` : "no aplica a guías: se evalúa con AGREE II"}</dd>
        <dt>Instrumento que corresponde</dt><dd>${esc(inst.name)}</dd>
        <dt>Enlaces</dt><dd>${links}</dd></dl>
      <h3>Resumen</h3><pre>${esc(a.abstract || "PubMed no tiene resumen de este artículo; la evaluación no es posible sin el texto.")}</pre></section>`;
    $("art-relacionados").innerHTML = sim.length ? `<h2 class="group-title">Artículos relacionados, ${sim.length}</h2>` + sim.map(articleHTML).join("") : "";
    if (a.abstract && settings.ACCESS_CODE) $("art-zona").hidden = false;
    if (!settings.ACCESS_CODE) show(st, "Para la evaluación con IA, active la inteligencia artificial.", "warn");
  } catch (e) { show(st, esc(e.message), "alert"); }
  finally { busy(btn, false); }
}
$("ev-resultados").addEventListener("click", e => { const b = e.target.closest("[data-elegir]"); if (b) runArticle(b.dataset.elegir); });

$("art-btn").onclick = async () => {
  if (!lastArticle) return;
  const { a, inst, ft } = lastArticle; const btn = $("art-btn"), out = $("art-resultado");
  busy(btn, true, "Evaluando…");
  try {
    const src = `${a.title}\n${a.abstract}`;
    const r = await client.complete({ system: P.CORE + "\n\n" + P.APPRAISE, maxTokens: 2200,
      user: `ARTÍCULO: [PMID:${a.pmid}] ${a.title}\n${a.journal}, ${a.year}\nDiseño según PubMed: ${a.levelLabel} (${a.pubTypes.join(", ")}); nivel máximo ${a.ntier}\nINSTRUMENTO: ${inst.name}\nDOMINIOS: ${inst.domains.join("; ")}\n\nRESUMEN:\n${a.abstract}` },
      "Confianza", secs => { btn.textContent = waitText(secs); });
    btn.textContent = "Revisando…";
    const pageIssues = [...quoteGate(r.content, src), ...statGate(r.content, src)];
    const rv = await reviewAnalysis(r.content, { caseText: "ARTÍCULO EVALUADO (título y resumen):\n" + src, calcs: "", memoText: "", articles: [a] }, secs => { btn.textContent = waitText(secs); });
    const pend = [...rv.pending, ...pageIssues.filter(i => findLoose(rv.text, i.cita) !== -1 && !rv.pending.some(p => p.cita === i.cita))];
    const an = analysisHTML(rv.text, [a], []);
    const clean = rv.text.replace(/⟦\/?FIX⟧|⟦DEL⟧/g, "");
    fbContext.art = { modo: "articulo", pmid: a.pmid, modelos: [r.model, rv.verifier?.model].filter(Boolean), correcciones: rv.applied.length, pendientes: pend.length };
    claudeCtx.art = { caseText: `Evalúa críticamente este artículo (modo M9): PMID ${a.pmid}, ${a.title}`, calcs: "", memoText: "", labelsText: "", articles: [a], analysis: clean, pending: pend };
    out.hidden = false;
    out.innerHTML = `<div id="art-imprimible">${draftBanner()}<p class="notice">Evaluación basada solo en el título y el resumen${ft?.oa ? "; el texto completo gratuito está enlazado arriba y permite un juicio más firme" : ""}. Instrumento: ${esc(inst.name)}.</p>
      ${an.html}${reviewHTML({ ...rv, pending: pend })}<p class="meta">Generado con ${esc(r.model)}. Cada frase entre «» se comprobó contra el resumen.</p></div>
      ${actionsHTML("art-imprimible")}${claudeHTML("art")}${feedbackHTML("art")}`;
  } catch (e) { onAuthError(e); out.hidden = false; out.innerHTML = `<div class="notice alert">${esc(e.message)}</div>`; }
  finally { busy(btn, false); }
};

let lastEvidence = null;
async function runLibrary(queryOverride, saved) {
  const text = $("ev-texto").value.trim(); if (!text && !queryOverride) return;
  if (!queryOverride && ($("ev-enfoque").value === "articulo" || looksLikeArticle(text))) return runArticle(text);
  $("art-zona").hidden = true; $("art-relacionados").innerHTML = "";
  const btn = $("ev-btn"); busy(btn, true, "Buscando…");
  const st = $("ev-estado"); $("ev-resultados").innerHTML = ""; $("ev-indice").hidden = true; $("ev-ia-zona").hidden = true; $("ev-ia-resultado").hidden = true; $("ev-guardado").textContent = "";
  try {
    let q = { query: queryOverride, how: "editada por usted" };
    if (!queryOverride) { show(st, "Preparando la búsqueda en inglés…", ""); q = await toPubmedQuery(text); }
    $("ev-query").hidden = false; $("ev-query-input").value = q.query;
    if (q.unknown?.length) show(st, `Revise la búsqueda: no se tradujeron estas palabras: <strong>${esc(q.unknown.join(", "))}</strong>. Puede corregirlas y buscar de nuevo.`, "warn");
    else st.hidden = true;
    const years = +$("ev-anios").value, focus = $("ev-enfoque").value, y0 = new Date().getFullYear() - years;
    const plain = q.query.replace(/\[[a-z]+\]/gi, "").replace(/["()]/g, "").replace(/\b(AND|OR|NOT)\b/g, " ").replace(/\s+/g, " ").trim();
    btn.textContent = "Consultando 6 fuentes…";
    const [pub, books, spa, oa, trials, pac, label] = await Promise.allSettled([
      sources.searchPubmed(buildQueries(q.query, { years, guideYears: 8, focus, retmax: 5 })),
      sources.searchEPMC(`(${q.query}) AND SRC:NBK`, 5),
      sources.searchEPMC(`(${q.query}) AND LANG:spa AND PUB_YEAR:[${y0} TO 3000]`, 6),
      sources.searchEPMC(`(${q.query}) AND OPEN_ACCESS:y AND PUB_YEAR:[${y0} TO 3000]`, 6),
      sources.searchTrials(q.query.replace(/\[[^\]]*\]/g, "").replace(/["()]/g, "").replace(/\b(AND|NOT)\b/g, " ").replace(/\s+/g, " ").trim(), { countryFirst: settings.COUNTRY, max: 6 }), // con OR: sinónimos
      sources.medlinePlus(text || plain, 5),
      focus === "bib_farmacos" ? sources.fetchLabel(plain.split(" ")[0]) : Promise.resolve(null),
    ]);
    const val = r => r.status === "fulfilled" ? r.value : null;
    const ev = val(pub) || { articles: [], retracted: [], log: [] };
    const seen = new Set(saved?.seen || []);
    const isNew = id => saved && saved.seen && !seen.has(id);
    const A = ev.articles;
    const groups = [
      ["guias", "Guías y consensos", A.filter(a => a.level === "guia")],
      ["cochrane", "Revisiones Cochrane", A.filter(a => /cochrane/i.test(a.journal))],
      ["ma", "Metaanálisis y revisiones sistemáticas", A.filter(a => a.level === "ma" && !/cochrane/i.test(a.journal))],
      ["eca", "Ensayos aleatorizados", A.filter(a => a.level === "eca")],
      ["otros", "Otros estudios y revisiones", A.filter(a => !["guia", "ma", "eca"].includes(a.level) && !/cochrane/i.test(a.journal))],
    ];
    const sec = (id, title, body, note = "") => `<section id="bib-${id}" class="bib-sec"><h2 class="group-title">${esc(title)}</h2>${note ? `<p class="src-note">${note}</p>` : ""}${body}</section>`;
    const none = r => r && r.status === "rejected" ? `<p class="src-note">Fuente no disponible en este momento.</p>` : `<p class="src-note">Sin resultados para esta búsqueda.</p>`;
    let html = verifyLinksHTML(ev.log); const toc = [];
    LIB = { A, groups, isNew };
    const pm = pubmedHTML($("ev-orden").value);
    toc.push(...pm.toc); html += `<div id="bib-pubmed-zona">${pm.html}</div>`;
    if (!A.length) html += sec("pubmed", "PubMed", none(pub));
    const add = (id, title, r, mapFn, note) => { const v = val(r); const n = Array.isArray(v) ? v.length : 0; toc.push([id, `${title}, ${n}`]); html += sec(id, `${title}, ${n}`, n ? v.map(mapFn).join("") : none(r), note); };
    add("libros", "Textos de referencia", books, x => epmcHTML(x, "NCBI Bookshelf", isNew(x.id)), "Capítulos de libros abiertos de la NLM, como StatPearls y GeneReviews: útiles para repasar un tema completo.");
    add("espanol", "Artículos en español", spa, x => epmcHTML(x, "En español", isNew(x.id)), "Desde Europe PMC; incluye revistas latinoamericanas indexadas.");
    add("abierto", "Texto completo gratuito", oa, x => epmcHTML(x, x.source === "PPR" ? "Preprint, N3" : "Acceso abierto", isNew(x.id)));
    const tr = val(trials) || [];
    toc.push(["ensayos", `Ensayos en curso, ${tr.length}`]);
    html += sec("ensayos", `Ensayos en curso, ${tr.length}`, tr.length ? tr.map(trialHTML).join("") : none(trials));
    if (focus === "bib_farmacos") {
      const L = val(label);
      toc.push(["ficha", "Ficha técnica"]);
      html += sec("ficha", "Ficha técnica oficial (FDA)", L ? `<div class="art"><div class="art-side"><span class="lvl">Etiqueta FDA</span>${esc(L.effective.slice(0, 4))}</div><div>
        <div class="t"><a href="${L.url}" target="_blank" rel="noopener">${esc(L.generic)}</a></div>
        ${L.boxed ? `<p class="s"><strong>Recuadro de advertencia:</strong> ${esc(L.boxed.slice(0, 500))}</p>` : ""}
        <p class="s"><strong>Dosis:</strong> ${esc(L.dosage.slice(0, 600))}…</p><p class="s"><strong>Contraindicaciones:</strong> ${esc(L.contraindications.slice(0, 400))}…</p>
        <details><summary>Ver interacciones de la ficha</summary><pre>${esc(L.interactions.slice(0, 4000))}</pre></details></div></div>` : `<p class="src-note">No se encontró ficha para "${esc(plain.split(" ")[0])}". Escriba el nombre genérico del fármaco.</p>`,
        `Etiqueta oficial de EE. UU.; la IPP de COFEPRIS puede diferir. <a href="#vademecum" data-vad="${esc((text || plain).split(/\s+/)[0])}">Ver la ficha técnica en español en el Vademécum</a>.`);
    }
    const pv = val(pac) || [];
    toc.push(["pacientes", `Para pacientes, ${pv.length}`]);
    html += sec("pacientes", `Para pacientes, ${pv.length}`, pv.length ? pv.map(x => `<div class="art"><div class="art-side"><span class="lvl">MedlinePlus</span>en español</div><div><div class="t"><a href="${x.url}" target="_blank" rel="noopener">${esc(x.title)}</a></div><p class="s">${esc(x.summary)}…</p></div></div>`).join("") : none(pac),
      "Información de MedlinePlus.gov (Biblioteca Nacional de Medicina de EE. UU.) para entregar o recomendar a pacientes.");
    if (ev.retracted?.length) html += `<div class="notice warn">Se excluyeron ${plural(ev.retracted.length, "artículo retractado", "artículos retractados")}.</div>`;
    html += `<p class="log">El "nivel inicial" es el punto de partida de GRADE según el diseño. El nivel máximo N lo fija la página.</p>` + logHTML(ev.log, q.how);

    $("ev-indice").hidden = false;
    $("ev-indice").innerHTML = `<span class="hint">Ir a:</span> ` + toc.map(([id, t]) => `<a href="#bib-${id}" data-bib="${id}">${esc(t)}</a>`).join("");
    $("ev-resultados").innerHTML = html; IMPACT_READY = false; $("ev-orden-zona").hidden = !A.length; ordenNota();
    fillImpact(A).then(() => { if (/citados|influencia/.test($("ev-orden").value)) reorderLibrary(); else ordenNota(); });
    translateFigures(A, $("ev-kf-nota")); selRender();
    const newCount = saved?.seen ? A.filter(a => !seen.has(a.pmid)).length : 0;
    if (saved) {
      const all = topicsLoad(); const i = all.findIndex(x => x.query === saved.query);
      if (i >= 0) { all[i].seen = A.map(a => a.pmid); all[i].last = new Date().toISOString(); topicsSave(all); }
      show(st, saved.seen ? (newCount ? `${plural(newCount, "artículo nuevo", "artículos nuevos")} desde su última consulta de este tema, marcados como Nuevo.` : "Nada nuevo en PubMed desde su última consulta de este tema.") : "Tema guardado.", newCount ? "ok" : "");
    }
    lastEvidence = { question: text || q.query, query: q.query, focus, articles: A };
    if (A.length && settings.ACCESS_CODE) $("ev-ia-zona").hidden = false;
  } catch (e) { show(st, esc(e.message), "alert"); }
  finally { busy(btn, false); }
}
// Artículos de PubMed de la última búsqueda: por tipo de estudio (secciones) o en una sola lista ordenada.
let LIB = null;
const ORDEN_TXT = { recientes: "Más recientes primero (fecha de entrada en PubMed)", citados: "Más citados primero", influencia: "Más influyentes para su edad" };
function pubmedHTML(how) {
  const art = a => articleHTML(a).replace('<div class="art-side">', `<div class="art-side">${LIB.isNew(a.pmid) ? '<span class="new-badge">Nuevo</span>' : ""}`);
  const sec = (id, title, body) => `<section id="bib-${id}" class="bib-sec"><h2 class="group-title">${esc(title)}</h2>${body}</section>`;
  if (how === "tipo" || !ORDEN_TXT[how]) {
    const toc = [], parts = [];
    for (const [id, title, list] of LIB.groups) { if (!list.length) continue; toc.push([id, `${title}, ${list.length}`]); parts.push(sec(id, `${title}, ${list.length}`, list.map(art).join(""))); }
    return { toc, html: parts.join("") };
  }
  const list = sortArticles(LIB.A, how);
  return { toc: [["pubmed", `PubMed, ${list.length}`]], html: sec("pubmed", `${ORDEN_TXT[how]}, ${list.length}`, list.map(art).join("")) };
}
function ordenNota() {
  const how = $("ev-orden").value, n = $("ev-orden-nota"); if (!n || /Traduciendo|traducida|inglés/.test(n.textContent)) return;
  n.textContent = how === "citados" ? (IMPACT_READY ? "Citas según NIH iCite (respaldo: Europe PMC). Los artículos recientes aún tienen pocas citas: para ellos sirve más «más influyentes»." : "Consultando las citas…")
    : how === "influencia" ? "RCR de NIH iCite: compara las citas de cada artículo con las de su campo y su edad (1.0 = promedio de los artículos financiados por los NIH). Permite ver artículos recientes que ya destacan."
    : how === "recientes" ? "Por fecha en que el artículo entró a PubMed." : "";
}
function reorderLibrary() {
  if (!LIB) return; const z = $("bib-pubmed-zona"); if (!z) return;
  const pm = pubmedHTML($("ev-orden").value); z.innerHTML = pm.html;
  if (IMPACT_READY) for (const a of LIB.A) if (a.impact) for (const el of document.querySelectorAll(`[id="imp-${a.pmid}"]`)) el.textContent = impactText(a.impact);
  const idx = $("ev-indice"); idx.querySelectorAll("a[data-bib]").forEach(a => { if (["guias", "cochrane", "ma", "eca", "otros", "pubmed"].includes(a.dataset.bib)) a.remove(); });
  idx.querySelector(".hint")?.insertAdjacentHTML("afterend", pm.toc.map(([id, t]) => ` <a href="#bib-${id}" data-bib="${id}">${esc(t)}</a>`).join(""));
  ordenNota(); selRender();
}
$("ev-orden").onchange = reorderLibrary;
$("ev-form").addEventListener("submit", e => { e.preventDefault(); runLibrary(); });
$("ev-rebuscar").onclick = () => runLibrary($("ev-query-input").value.trim());
document.querySelector("#tab-evidencia").addEventListener("click", e => {
  const chip = e.target.closest("[data-tema]");
  if (chip) { $("ev-texto").value = chip.dataset.tema; runLibrary(); return; }
  const del = e.target.closest("[data-borrar]");
  if (del) { e.stopPropagation(); const t = topicsLoad(); t.splice(+del.dataset.borrar, 1); topicsSave(t); renderTopics(); return; }
  const mine = e.target.closest("[data-mi]");
  if (mine) { const t = topicsLoad()[+mine.dataset.mi]; $("ev-texto").value = t.tema; $("ev-enfoque").value = t.focus || "bib_tx"; runLibrary(t.query, t); return; }
  const a = e.target.closest("[data-bib]");
  if (a) { e.preventDefault(); document.getElementById("bib-" + a.dataset.bib)?.scrollIntoView({ behavior: "smooth", block: "start" }); }
});
$("ev-guardar").onclick = () => {
  if (!lastEvidence) return;
  const t = topicsLoad().filter(x => x.query !== lastEvidence.query);
  t.unshift({ tema: $("ev-texto").value.trim() || lastEvidence.query, query: lastEvidence.query, focus: lastEvidence.focus, seen: lastEvidence.articles.map(a => a.pmid), last: new Date().toISOString() });
  $("ev-guardado").textContent = topicsSave(t) ? "Guardado. La próxima vez se marcará lo nuevo." : "Este navegador no permite guardar.";
  renderTopics(); selRender();
};
renderTopics();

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
  const A = lastEvidence.articles;
  const items = [...A.filter(a => a.level === "guia").slice(0, 4), ...A.filter(a => a.level !== "guia")].slice(0, settings.MAX_EVIDENCE_FOR_AI);
  aiSummary({ btn: $("ev-ia-btn"), out: $("ev-ia-resultado"), outId: "ev-imprimible", articles: items, trials: [], endMarker: "## Confianza",
    system: P.CORE + "\n\n" + P.TOPIC_OVERVIEW, user: "TEMA: " + deidentify(lastEvidence.question).text + "\n\n" + P.evidenceBlock(items) });
};

// =====================================================================
// NOVEDADES (modo M4 / Track C)
// =====================================================================
let lastFrontier = null;
// Agrupa lo reciente: guías primero, luego revistas de primer nivel, luego el resto; dentro, lo más nuevo arriba.
function newsHTML(articles) {
  const byDate = (a, b) => String(b.entrez || b.year).localeCompare(String(a.entrez || a.year));
  const G = [["Guías y consensos", articles.filter(a => a.level === "guia")],
    ["En revistas de primer nivel", articles.filter(a => a.level !== "guia" && a.tier === 2)],
    ["Metaanálisis, ensayos y otros estudios", articles.filter(a => a.level !== "guia" && a.tier !== 2)]];
  return G.filter(([, l]) => l.length).map(([t, l]) => `<h2 class="group-title">${esc(t)}, ${l.length}</h2>` + l.sort(byDate).map(a => articleHTML(a).replace('<div class="t">', `<p class="when">${a.entrez ? `Ingresó a PubMed hace ${plural(daysAgo(a.entrez), "día", "días")}` : esc(a.year)}</p><div class="t">`)).join("")).join("");
}
$("nov-form").addEventListener("submit", async e => {
  e.preventDefault();
  const text = $("nov-texto").value.trim(); if (!text) return;
  const btn = $("nov-btn"); busy(btn, true, "Buscando…");
  const st = $("nov-estado"); $("nov-resultados").innerHTML = ""; $("nov-ia-zona").hidden = true; $("nov-ia-resultado").hidden = true; st.hidden = true;
  try {
    const q = await toPubmedQuery(text);
    const qb = $("nov-query"); qb.hidden = false; qb.className = "query-box"; qb.innerHTML = `<p>Búsqueda usada, ${esc(q.how)}: <code>${esc(q.query)}</code></p>`;
    const months = +$("nov-meses").value || 12; const since = new Date(); since.setMonth(since.getMonth() - months);
    const [ev, trials, pre] = await Promise.all([
      sources.searchPubmed(buildQueries(q.query, { focus: "novedades", since, retmax: 8 })),
      // ClinicalTrials.gov no entiende las etiquetas de PubMed ([MeSH], [tiab]): se quitan y se conserva el OR.
      sources.searchTrials(q.query.replace(/\[[^\]]*\]/g, "").replace(/["()]/g, "").replace(/\bAND\b/g, " ").replace(/\s+/g, " ").trim(), { countryFirst: settings.COUNTRY }).catch(() => []),
      sources.searchPreprints(q.query, { years: Math.max(1, Math.ceil(months / 12)) }).catch(() => []),
    ]);
    lastFrontier = { topic: text, articles: ev.articles, trials };
    let h = `<p class="hint">Ventana: ingresados a PubMed desde el ${since.getDate()}/${since.getMonth() + 1}/${since.getFullYear()} hasta hoy, ${today()}.</p>${verifyLinksHTML(ev.log)}`;
    h += ev.articles.length ? newsHTML(ev.articles) : `<div class="notice warn">Nada nuevo en PubMed en ese periodo con esta búsqueda. Pruebe una ventana más amplia o términos más generales.</div>`;
    if (ev.retracted?.length) h += `<div class="notice warn">Se excluyeron ${plural(ev.retracted.length, "artículo retractado", "artículos retractados")}.</div>`;
    h += `<h2 class="group-title">Ensayos clínicos reclutando, ${trials.length}</h2>` + (trials.length ? trials.map(trialHTML).join("") : "<p>Ninguno encontrado.</p>");
    h += `<h2 class="group-title">Preprints sin revisión por pares, ${pre.length}</h2>` + (pre.length ? pre.map(p =>
      `<div class="art"><div class="art-side"><span class="lvl">Preprint</span>N3, solo hipótesis</div><div><div class="t"><a href="${p.url}" target="_blank" rel="noopener">${esc(p.title)}</a></div><p class="m">${esc(p.date)}${p.doi ? ", DOI " + esc(p.doi) : ""}</p></div></div>`).join("") : "<p>Ninguno encontrado.</p>");
    h += logHTML(ev.log, q.how);
    $("nov-resultados").innerHTML = h; fillImpact(ev.articles); translateFigures(ev.articles); selRender();
    if ((ev.articles.length || trials.length) && settings.ACCESS_CODE) { $("nov-ia-zona").hidden = false; $("nov-ia-btn").click(); $("nov-ia-btn").textContent = "Volver a generar el resumen"; } // el resumen se arma solo
  } catch (e) { show(st, esc(e.message), "alert"); }
  finally { busy(btn, false); }
});
// Revisa todos los temas guardados de una vez: solo lo que ingresó a PubMed desde la última consulta de cada tema.
$("nov-mis").onclick = async () => {
  const btn = $("nov-mis"); const st = $("nov-estado"); const topics = topicsLoad();
  if (!topics.length) { show(st, "Todavía no tiene temas guardados. En la Biblioteca, busque un tema y pulse «Guardar este tema».", "warn"); return; }
  busy(btn, true, "Revisando…"); $("nov-resultados").innerHTML = ""; st.hidden = true; $("nov-ia-zona").hidden = true;
  let h = "", total = 0; const all = [];
  try {
    for (const [i, t] of topics.entries()) {
      btn.textContent = `Revisando ${i + 1} de ${topics.length}…`;
      const since = t.last ? new Date(t.last) : new Date(Date.now() - 90 * 864e5); since.setDate(since.getDate() - 1);
      try {
        const ev = await sources.searchPubmed(buildQueries(t.query, { focus: "novedades", since, retmax: 6 }));
        const seen = new Set(t.seen || []); const fresh = ev.articles.filter(a => !seen.has(a.pmid));
        total += fresh.length; all.push(...fresh);
        h += `<section class="bib-sec"><h2 class="group-title">${esc(t.tema)}: ${fresh.length ? plural(fresh.length, "novedad", "novedades") : "nada nuevo"}</h2><p class="hint">Desde el ${since.getDate()}/${since.getMonth() + 1}/${since.getFullYear()}.</p>${verifyLinksHTML(ev.log)}${fresh.length ? newsHTML(fresh) : ""}</section>`;
        t.seen = [...new Set([...(t.seen || []), ...ev.articles.map(a => a.pmid)])].slice(-500); t.last = new Date().toISOString();
      } catch (e) { h += `<section class="bib-sec"><h2 class="group-title">${esc(t.tema)}</h2><p class="src-note">No se pudo consultar ahora (${esc(e.message)}).</p></section>`; }
    }
    topicsSave(topics);
    show(st, total ? `${plural(total, "artículo nuevo", "artículos nuevos")} en ${plural(topics.length, "tema guardado", "temas guardados")}.` : "Nada nuevo en sus temas guardados desde la última revisión.", total ? "ok" : "");
    $("nov-resultados").innerHTML = h; fillImpact(all); translateFigures(all); selRender();
  } finally { busy(btn, false); }
};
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
    const r = runCalculator(c, vals); const o = $("out-" + c.id);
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
  const SRC = { groq: "Groq", gemini: "Gemini (Google)", nvidia: "NVIDIA", mistral: "Mistral", openrouter: "OpenRouter", github: "GPT de GitHub Models", cloudflare: "IA de Cloudflare" };
  const have = new Set(Object.values(t).flat().map(x => String(x).split(" ")[0]));
  const conn = Object.keys(SRC).filter(k => have.has(k)).map(k => SRC[k]), miss = Object.keys(SRC).filter(k => !have.has(k)).map(k => SRC[k]);
  show($("aj-estado"), h.ok
    ? `Conexión correcta. Fuentes de IA conectadas: ${esc(conn.join(", ") || "ninguna")}${miss.length ? `; sin conectar: ${esc(miss.join(", "))}` : ""}. Redacta: ${esc((t.main || h.providers || []).join(", ") || "ninguno")}. Consejo: ${esc(Object.keys(t).filter(k => k === "verify" || /^council_/.test(k)).map(k => (t[k] || [])[0] || "sin modelo disponible").join("; ") || "no configurado")}. Imágenes: ${esc([...(t.vision_a || []).slice(0, 1), ...(t.vision_b || []).slice(0, 1)].join(" y ") || "no configurado")}. Catálogo de NVIDIA: ${esc(h.nvidia || "no informado")}${/401|403/.test(h.nvidia || "") ? " (la clave venció o no es válida: genere otra en build.nvidia.com y reemplácela en Cloudflare)" : ""}${(h.nvidia_ids || []).length ? ` (${esc(h.nvidia_ids.join(", "))})` : ""}. Modelos gratuitos de OpenRouter: ${esc(h.openrouter_free || "no informado")}${(h.openrouter_free_ids || []).length ? ` (${esc(h.openrouter_free_ids.join(", "))})` : ""}. Clave de NCBI: ${h.ncbi_key ? "sí" : "no, es opcional"}.${(h.version || "").localeCompare("1.16", undefined, { numeric: true }) >= 0 ? "" : " El Worker tiene una versión anterior: actualícelo para sumar GPT y la lista automática de modelos gratuitos."}`
    : h.reason === "codigo" ? "El Worker respondió, pero el código de acceso no coincide." : "No se pudo conectar con el Worker.", h.ok ? "ok" : "alert");
  if (!h.ok || (h.version || "").localeCompare("1.18", undefined, { numeric: true }) < 0) return;
  // Prueba real de los modelos de Cloudflare: cada uno recibe una consulta mínima.
  const box = $("aj-estado"); const p = document.createElement("p"); p.textContent = "Probando cada modelo de Cloudflare…"; box.append(p);
  const pr = await client.health(true);
  const entries = Object.entries(pr.probe || {});
  const okM = entries.filter(([, v]) => v === "responde").map(([m]) => m.split("/").pop());
  const bad = entries.filter(([, v]) => v !== "responde");
  const quota = pr.cloudflare_cuota || (bad.length && bad.every(([, v]) => /4006|daily free allocation|cuota diaria/i.test(v)));
  if (quota) { p.textContent = "La IA de Cloudflare agotó su cuota gratuita de hoy (la usa sobre todo el examen de revisores). Se renueva a las 18:00, hora del centro de México. Mientras tanto el consejo usa Groq, Gemini y NVIDIA: los análisis funcionan, quizá un poco más lentos."; return; }
  p.textContent = entries.length ? `Modelos de Cloudflare que responden: ${okM.length} de ${entries.length} (${okM.join(", ") || "ninguno"}).${bad.length ? ` No responden, se saltan solos: ${bad.map(([m, v]) => `${m.split("/").pop()} (${v.replace(/^error:\s*/, "").slice(0, 90)})`).join("; ")}.` : ""}` : "No se pudo hacer la prueba de modelos.";
};
$("aj-copiar").onclick = async () => {
  const link = personalLink(); if (!link) return;
  try { await navigator.clipboard.writeText(link); $("aj-copiar").textContent = "Copiado"; }
  catch { $("aj-enlace").select(); $("aj-copiar").textContent = "Selecciónelo y cópielo"; }
};

// ---------- Revisores del consejo: asignación, examen y reputación ----------
const CATL = Object.fromEntries(ROLE_IDS.map(r => [r, P.ROLES[r][0]]));
const baseOf = m => String(m || "").toLowerCase().replace(/^@cf\//, "").split("/").pop().replace(/:free$|-instruct.*$|-fp8.*$/, "");
const shortModel = m => String(m || "").split("/").pop().replace(/-instruct.*$|-fp8.*$|:free$/, "");
function rolesLine() {
  const a = getAssign(STORE); const ex = examGet(STORE);
  const model = t => shortModel(ex.results?.[t]?.model) || ({ verify: "Qwen 3.8 (Groq)", council_b: "Gemini Flash-Lite", council_c: "GPT-OSS 120B", council_d: "DeepSeek o Qwen grande (NVIDIA)", council_e: "Kimi K2 u otro grande (NVIDIA)", council_f: "Sexto modelo grande (NVIDIA)" })[t] || t;
  $("roles-now").innerHTML = `<p class="hint">${a.source === "examen" ? `Asignación por examen del ${esc(a.date)}.` : a.source === "examen parcial" ? `Asignación por examen parcial del ${esc(a.date)} (${a.done} de 6 modelos medidos).` : "Asignación inicial (suposición, sin examen todavía)."}</p>
    <table class="roles"><thead><tr><th scope="col">Función</th><th scope="col">Modelo</th></tr></thead><tbody>${ROLE_IDS.map(r => `<tr><td>${esc(CATL[r])}</td><td>${esc(model(a.map[r]))}</td></tr>`).join("")}</tbody></table>`;
}
function examTable(res) {
  const { detail } = scoreExam(res.results || {}); const tasks = Object.keys(detail); if (!tasks.length) return "";
  const cell = x => { const n = x.tp + x.fn; return `${x.tp}/${n}${x.fp ? `<span class="fp"> +${x.fp} falsas</span>` : ""}`; };
  return `<div class="table-wrap"><table class="roles"><thead><tr><th scope="col">Modelo</th>${ROLE_IDS.map(r => `<th scope="col">${esc(CATL[r])}</th>`).join("")}</tr></thead><tbody>
    ${tasks.map(t => `<tr><td>${esc(shortModel(detail[t].model))}</td>${ROLE_IDS.map(r => `<td>${cell(detail[t].d[r])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="hint">Errores encontrados de los sembrados en cada tema; «falsas» son objeciones que no correspondían a ningún error sembrado.</p>`;
}
function repLine() {
  const r = repGet(STORE); const models = Object.keys(r);
  $("rep-table").innerHTML = models.length ? `<div class="table-wrap"><table class="roles"><thead><tr><th scope="col">Modelo</th>${ROLE_IDS.map(c => `<th scope="col">${esc(CATL[c])}</th>`).join("")}</tr></thead><tbody>
    ${models.map(m => `<tr><td>${esc(shortModel(m))}</td>${ROLE_IDS.map(c => { const x = r[m][c]; return `<td>${x ? `${x.ok} ciertas, ${x.bad} falsas` : "sin datos"}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div>`
    : `<p class="hint">Todavía sin datos: se llena con los casos que analice.</p>`;
}
$("exam-run").onclick = async () => {
  const btn = $("exam-run"); if (!client.hasAI()) { $("exam-state").textContent = "Primero conecte la IA en esta misma pantalla."; return; }
  btn.disabled = true; const st = examGet(STORE); st.results = st.results || {};
  const total = TASKS.length * EXAM_CASES.length; let done = Object.values(st.results).reduce((t, r) => t + Object.keys(r.cases || {}).length, 0);
  try {
    for (const task of TASKS) for (const c of EXAM_CASES) {
      if (st.results[task]?.cases?.[c.id]) continue;
      $("exam-state").textContent = `Examen en curso: ${done} de ${total} revisiones. No cierre esta página.`;
      const user = `CASO ORIGINAL:\n${c.caseText}\n\n${c.calcs}\n\nMEMO DE IMAGEN: no hay\n\n${P.evidenceBlock(c.articles)}\n\nPROBLEMAS DETECTADOS POR LA PÁGINA:\nninguno\n\nANÁLISIS:\n${c.analysis}`;
      try {
        const r = await client.chat({ task, system: P.VERIFY, json: true, maxTokens: 1500, user, deadline: Date.now() + 150000 }, secs => { $("exam-state").textContent = `${waitText(secs)} (${done} de ${total})`; });
        let probs = []; try { probs = (parseJSONLoose(r.content).problemas || []).filter(p => p && p.cita); } catch { /* respuesta no válida: cuenta como nada encontrado */ }
        // Si detrás de la tarea respondió otro modelo (un respaldo), los casos previos eran de otro modelo: se empieza de nuevo.
        const prev = st.results[task]; if (prev && prev.model && baseOf(prev.model) !== baseOf(r.model)) { done -= Object.keys(prev.cases || {}).length; st.results[task] = null; }
        st.results[task] = st.results[task] || { cases: {} }; st.results[task].model = r.model; st.results[task].cases[c.id] = probs.map(p => ({ cita: p.cita, tipo: p.tipo || "" }));
        done++; examSet(STORE, st);
      } catch (e) { onAuthError(e); /* este modelo no respondió ahora; se reintenta al continuar */ }
      await new Promise(res => setTimeout(res, 3000)); // espacio entre consultas para no chocar con límites por minuto
    }
    const complete = TASKS.filter(t => EXAM_CASES.every(c => st.results[t]?.cases?.[c.id]));
    const { scores, detail } = scoreExam(st.results);
    repSeedFromExam(STORE, detail); // el examen alimenta la reputación por modelo: un modelo que objeta en falso no veta solo
    // Asignación aunque falten modelos: los que no terminaron cuentan con un puntaje bajo (0.4) y una pequeña
    // preferencia por su función inicial; así los medidos ocupan las funciones donde demostraron ser mejores.
    const prior = Object.fromEntries(TASKS.map(t => [t, Object.fromEntries(ROLE_IDS.map(r => [r, 0.4 + (getAssign(STORE).source === "suposicion" && getAssign(STORE).map[r] === t ? 0.01 : 0)]))])); // sin medir: debajo de un medido promedio
    for (const t of complete) prior[t] = scores[t];
    if (complete.length) {
      const map = bestAssignment(prior); setAssign(STORE, map, complete.length === TASKS.length ? "examen" : "examen parcial", { done: complete.length }); COUNCIL = buildCouncil();
      $("exam-state").textContent = complete.length === TASKS.length ? "Examen terminado. Las funciones se asignaron según los resultados."
        : `Examen parcial: ${complete.length} de ${TASKS.length} modelos terminaron y ya se asignaron según sus resultados; los demás conservan una función provisional. Vuelva a pulsar el botón más tarde para completar.`;
    } else $("exam-state").textContent = "Ningún modelo terminó todavía (no respondieron por ahora). Vuelva a pulsar el botón más tarde para continuar donde se quedó.";
  } finally { btn.disabled = false; $("exam-results").innerHTML = examTable(examGet(STORE)); rolesLine(); }
};
$("exam-reset").onclick = () => { resetAssign(STORE); examReset(STORE); COUNCIL = buildCouncil(); $("exam-results").innerHTML = ""; $("exam-state").textContent = "Se volvió a la asignación inicial."; rolesLine(); };
$("rep-reset").onclick = () => { repReset(STORE); repLine(); };

// ---------- Uso de hoy: cuánto se gastó de cada cuota gratuita y qué queda ----------
const PROV = { groq: "Groq", gemini: "Google", nvidia: "NVIDIA", cloudflare: "Cloudflare", openrouter: "OpenRouter", github: "GitHub", mistral: "Mistral" };
const fmtN = n => Number(n || 0).toLocaleString("es-MX");
// Límites publicados de los planes gratuitos (dic 2026). Google no publica un número fijo: se ve cuando responde «límite».
function quotaText(prov, model, u, sum) {
  if (prov === "cloudflare") return "Cuota compartida por todos los modelos de Cloudflare (ver arriba)";
  if (prov === "groq") return `${u.rem_req != null ? `quedan ${fmtN(u.rem_req)} de ${fmtN(u.lim_req || 1000)} consultas hoy; ` : "límite 1,000 consultas al día; "}tokens hoy ${fmtN(u.tin + u.tout)} de 200,000 por modelo${u.tin + u.tout > 160000 ? " (casi agotado)" : ""}`;
  if (prov === "nvidia") return "Sin tope diario publicado; máximo 40 consultas por minuto";
  if (prov === "openrouter") return u.rem_req != null ? `quedan ${fmtN(u.rem_req)} consultas hoy` : "límite 50 consultas al día (sin crédito)";
  if (prov === "gemini") return "Google no publica el tope; si se agota responde «límite»";
  return "";
}
async function usageLine() {
  const box = $("uso-tabla"); if (!box) return;
  if (!client.hasAI()) { box.innerHTML = `<p class="hint">Conecte la IA para ver el uso.</p>`; return; }
  box.innerHTML = `<p class="hint">Consultando el uso de hoy…</p>`;
  const [u, h] = await Promise.all([client.usage(), client.health()]);
  if (!u.ok) { box.innerHTML = `<p class="hint">${u.reason === "version" ? "El Worker tiene una versión anterior: actualícelo para ver el uso." : "No se pudo leer el uso de hoy."}</p>`; return; }
  const a = getAssign(STORE); const roleOf = {}; // qué funciones del consejo dependen de cada modelo (como titular)
  for (const r of ROLE_IDS) { const first = (h.tasks?.[a.map[r]] || [])[0]; if (first) (roleOf[first] = roleOf[first] || []).push(CATL[r]); }
  if ((h.tasks?.main || [])[0]) (roleOf[h.tasks.main[0]] = roleOf[h.tasks.main[0]] || []).unshift("Redacta el análisis");
  const rows = Object.entries(u.models || {}).sort((x, y) => y[1].calls - x[1].calls);
  const cfPct = Math.min(100, Math.round(100 * (u.cloudflare_neurons || 0) / (u.cloudflare_neurons_limit || 10000)));
  const resetLocal = new Date(Date.UTC(+u.day.slice(0, 4), +u.day.slice(5, 7) - 1, +u.day.slice(8, 10) + 1)).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
  const exhausted = rows.filter(([, v]) => v.limit > 0 && v.limit >= v.ok).map(([k]) => k.split("|")[1].split("/").pop());
  box.innerHTML = `<p>${u.cloudflare_cuota ? `<strong>Cloudflare agotó su cuota de hoy.</strong> ` : ""}Cloudflare: ${fmtN(u.cloudflare_neurons)} de ${fmtN(u.cloudflare_neurons_limit)} neuronas (${cfPct} %, estimado). Las cuotas diarias se renuevan a las ${esc(resetLocal)} (hora local).</p>
    ${exhausted.length ? `<p class="alert-inline">Hoy se agotaron: ${esc(exhausted.join(", "))}. Mientras tanto sus funciones las cubre un respaldo, y el aviso de capacidad de cada análisis lo indica.</p>` : ""}
    ${rows.length ? `<div class="table-wrap"><table class="roles"><thead><tr><th scope="col">Modelo</th><th scope="col">Para qué se usa</th><th scope="col">Consultas hoy</th><th scope="col">Tokens</th><th scope="col">Lo que queda</th></tr></thead><tbody>
    ${rows.map(([k, v]) => { const [prov, model] = k.split("|"); const roles = roleOf[`${prov} (${model})`] || [];
      return `<tr><td>${esc(PROV[prov] || prov)}: ${esc(shortModel(model))}</td><td>${roles.length ? esc(roles.join(", ")) : "respaldo"}</td><td>${fmtN(v.ok)} bien${v.limit ? `, ${fmtN(v.limit)} con límite agotado` : ""}${v.fail ? `, ${fmtN(v.fail)} con error` : ""}</td><td>${fmtN(v.tin + v.tout)}${prov === "cloudflare" ? ` (${fmtN(v.neurons)} neuronas)` : ""}</td><td>${esc(quotaText(prov, model, v, u))}</td></tr>`; }).join("")}</tbody></table></div>`
    : `<p class="hint">Hoy todavía no se ha consultado ningún modelo.</p>`}
    <p class="hint">Conteo aproximado que lleva el Worker (puede reiniciarse si Cloudflare limpia su memoria). Las búsquedas de artículos no gastan estas cuotas.</p>`;
}
$("uso-actualizar").onclick = usageLine;
try { rolesLine(); repLine(); $("exam-results").innerHTML = examTable(examGet(STORE)); } catch { /* */ }

function memLine() { const n = client.memory.count(); $("mem-count").textContent = n ? `${plural(n, "respuesta guardada", "respuestas guardadas")}.` : "No hay respuestas guardadas."; }
$("mem-clear").onclick = () => { client.memory.clear(); memLine(); };
$("fb-export").onclick = () => {
  const data = JSON.stringify(fbLoad(), null, 2);
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  a.download = `retroalimentacion-asistente-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(a.href);
};

// ---------------- Inicio ----------------
readMagicLink();
try { memLine(); } catch { /* */ }
selectTab(location.hash.slice(1) || "caso", false);
fillSettings();
updateFbCount();
refreshStatus();


// ---------------- Vademécum (fichas técnicas oficiales de CIMA, sin IA) ----------------
const vad = createVademecum({ getText: (u, k) => client.getText(u, k), searchInFicha: (sec, q) => client.cimaSearch(sec, q) });
let VAD = { groups: [] };
// Búsqueda: primero el Compendio Nacional (México). Si es una marca, se identifica su sal (registro europeo) y se
// muestra la ficha mexicana de esa sal. La ficha europea completa y la de la FDA quedan como consulta adicional.
const mx = createMexico(async (u, v) => { const r = await fetch(v ? `${u}?v=${encodeURIComponent(v)}` : u, v ? {} : { cache: "no-cache" }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
let MXR = [];
const cap = s => String(s || "").replace(/\s*\/\s*/g, " / ").toLowerCase().replace(/(^|[\s/(-])\p{L}/gu, c => c.toUpperCase());
async function runVademecum(q = $("vad-q").value, mode = $("vad-modo").value) {
  const st = $("vad-estado"), btn = $("vad-btn"); $("vad-ficha").innerHTML = ""; $("vad-resultados").innerHTML = "";
  q = String(q).trim(); if (q.length < 3) { show(st, "Escriba al menos 3 letras.", "warn"); return; }
  busy(btn, true, "Buscando…");
  try {
    let groups = [], via = "";
    try {
      if (mode === "auto") { const r = await mx.searchAuto(q); groups = r.groups; if (r.how && r.how !== "nombre") via = `Tipo de medicamento: ${r.how}. `; }
      else { groups = await mx.search(q, mode); if (mode === "clase") { const c = classOf(q); via = c.length ? `Tipo de medicamento: ${c.map(x => x[0]).join(", ")}. ` : `Medicamentos cuyo mecanismo (Generalidades) menciona «${q}». `; } }
    } catch (e) { show(st, `No se pudo cargar el Compendio Nacional (${esc(e.message)}).`, "alert"); }
    if (!groups.length && mode === "auto") { // ¿marca comercial? se busca su sal
      try {
        const r = await vad.search(q, "nombre"); const salts = [...new Set(r.groups.map(g => g.salt))].slice(0, 4);
        for (const salt of salts) { const g = await mx.search(salt); if (g.length) { groups.push(...g.slice(0, 2)); via = `«${q}» contiene ${salt} (identificado en el registro europeo de marcas). `; } }
      } catch { /* sin registro europeo: se sigue */ }
      if (!groups.length) { // marca de EE. UU.: la FDA dice el genérico en inglés; su raíz basta para hallar la sal en español
        for (const gen of (await sources.fdaBrandGeneric(q)).slice(0, 3)) {
          for (const part of gen.split(/\s+and\s+|,\s*/)) { const root = part.split(" ")[0].replace(/e$/, ""); const g = root.length > 4 ? await mx.search(root) : [];
            if (g.length) { groups.push(...g.slice(0, 2)); via = `«${q}» contiene ${gen} (según la FDA). `; } }
        }
      }
    }
    MXR = groups;
    const meta = mx.meta();
    const when = meta ? `Compendio Nacional de Insumos para la Salud al ${fmtDate(meta.revisado_hasta)}` : "Compendio Nacional de Insumos para la Salud";
    if (!groups.length) {
      show(st, mode === "indicacion" ? `Ningún medicamento del Compendio Nacional menciona «${esc(q)}» en sus indicaciones. Pruebe con el término de la ficha (por ejemplo «diabetes mellitus tipo 2», «hipertensión arterial», «insuficiencia cardiaca»).`
        : `«${esc(q)}» no está en el Compendio Nacional (que reúne los medicamentos del sector público). Puede consultar la <button type="button" class="btn-link" data-vad-eu="${esc(q)}">ficha técnica europea</button> o la <button type="button" class="btn-link" data-vad-fda="${esc(q)}">ficha de la FDA</button>.`, "warn");
      return;
    }
    st.hidden = true;
    $("vad-resultados").innerHTML = `<p class="hint">${esc(via)}${plural(groups.length, "medicamento", "medicamentos")} en el ${esc(when)}.</p>
      <ul class="vad-list">${groups.map((g, i) => { const m = g[0]; const ind = (m.indicaciones || "").split("\n")[0];
        const off = g.every(x => x.excluido);
        return `<li><button type="button" class="vad-item" data-vad-mx="${i}"><span class="vad-salt">${esc(cap(m.nombre))}${off ? " (excluido del Compendio)" : ""}</span><span class="vad-sub">${esc([...new Set(g.map(x => x.grupo).filter(Boolean))].join("; "))}${ind ? `. ${esc(ind.slice(0, 140))}` : ""}</span></button></li>`; }).join("")}</ul>`;
    if (groups.length === 1) openFichaMX(groups[0]);
  } finally { busy(btn, false); }
}
const MX_SECS = [["indicaciones", "Indicaciones", true], ["dosis", "Vía de administración y dosis", true], ["contraindicaciones", "Contraindicaciones y precauciones", true],
  ["interacciones", "Interacciones", false], ["adversos", "Efectos adversos", false], ["embarazo", "Riesgo en el embarazo", false], ["generalidades", "Generalidades (mecanismo de acción)", false], ["descripcion", "Presentaciones del Compendio", false]];
const isoToMx = t => String(t).replace(/(\d{4})-(\d{2})-(\d{2})/g, (m, y, mo, d) => `${+d}/${+mo}/${y}`).replace(/^CNIS\b/, "la versión 2025 del Compendio");
const paras = t => esc(t).split("\n").map(l => `<p>${l}</p>`).join("");
function openFichaMX(g) {
  const box = $("vad-ficha"); const m = g[0];
  const secs = MX_SECS.map(([k, t, open]) => {
    const vals = [...new Set(g.map(x => x[k]).filter(Boolean))]; if (!vals.length) return "";
    const body = k === "embarazo" ? vals.map(v => `<p>${esc(EMBARAZO[v.trim()] || v)}</p>`).join("") : vals.map(paras).join("<hr>");
    const claves = k === "descripcion" ? `<p class="hint">Claves del Compendio: ${esc([...new Set(g.flatMap(x => x.claves || []))].join(", "))}</p>` : "";
    return `<details class="vad-sec"${open ? " open" : ""}><summary>${esc(t)}</summary><div class="vad-txt">${body}${claves}</div></details>`;
  }).join("");
  const src = [...new Map(g.map(x => [x.fuente?.url, x.fuente])).values()].filter(Boolean);
  box.innerHTML = `<article class="vad-card" id="vad-card">
    <h2>${esc(cap(m.nombre))}</h2>
    <p class="m">${esc([...new Set(g.map(x => x.grupo).filter(Boolean))].join("; "))}</p>
    ${g.every(x => x.excluido) ? `<p class="notice warn">El Consejo de Salubridad General excluyó este medicamento del Compendio el ${esc(fmtDate(g[0].excluido.fecha))} (<a href="${esc(g[0].excluido.url)}" target="_blank" rel="noopener">DOF</a>). Ya no forma parte del cuadro del sector público; la ficha se muestra como referencia.</p>`
      : g.some(x => (x.excluidas || []).length) ? `<p class="hint">Presentaciones excluidas del Compendio: ${g.flatMap(x => x.excluidas || []).map(e => `${esc(e.claves.join(", "))} el ${esc(fmtDate(e.fecha))} (<a href="${esc(e.url)}" target="_blank" rel="noopener">DOF</a>)`).join("; ")}.</p>` : ""}
    ${secs}
    <p class="vad-links"><button type="button" class="btn btn-small" data-vad-fda="${esc(m.nombre)}">Ficha de EE. UU. (FDA)</button> <button type="button" class="btn btn-small" data-vad-eu="${esc(m.nombre)}">Ficha técnica europea completa</button> <a href="${COFEPRIS_VISOR}" target="_blank" rel="noopener">Marcas y registros en México (COFEPRIS)</a></p>
    <div id="vad-extra"></div>
    <p class="hint">Texto oficial del Compendio Nacional de Insumos para la Salud (Consejo de Salubridad General), copiado sin cambios de ${src.map(f => f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(isoToMx(f.doc || "el DOF"))}</a>` : esc(isoToMx(f.doc || ""))).join(" y ")}${m.pagina ? `, página ${m.pagina} del PDF` : ""}. El Compendio es la referencia del sector público; la IPP de cada marca puede agregar indicaciones.</p>
  </article>`;
  box.scrollIntoView({ behavior: "smooth", block: "start" });
}
// Ficha de la FDA (EE. UU.): oficial y completa, en inglés.
async function openFDA(nombre) {
  const box = $("vad-extra") || $("vad-ficha"); box.innerHTML = `<p class="hint">Buscando la ficha de la FDA…</p>`;
  let L = null, used = "";
  for (const en of drugNamesEN(nombre)) { L = await sources.fetchLabel(en); if (L) { used = en; break; } }
  if (!L) { box.innerHTML = `<p class="notice warn">No se encontró la ficha de la FDA para «${esc(nombre)}». Puede buscarla en <a href="https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=${encodeURIComponent(nombre)}" target="_blank" rel="noopener">DailyMed</a>.</p>`; return; }
  const sec = (t, v, open = false) => v ? `<details class="vad-sec"${open ? " open" : ""}><summary>${esc(t)}</summary><div class="vad-txt" lang="en">${paras(v)}</div></details>` : "";
  box.innerHTML = `<section class="vad-card"><h3>Ficha de la FDA (EE. UU.): ${esc(used)}${L.brand ? ` (${esc(L.brand)})` : ""}</h3>
    ${L.boxed ? `<div class="notice alert" lang="en"><strong>Recuadro de advertencia:</strong> ${esc(L.boxed)}</div>` : ""}
    ${sec("Indicaciones (Indications and usage)", L.indications, true)}${sec("Dosis (Dosage and administration)", L.dosageFull || L.dosage, true)}${sec("Contraindicaciones", L.contraindications)}${sec("Advertencias y precauciones", L.warnings)}${sec("Efectos adversos", L.adverse)}${sec("Interacciones", (L.interactions || "").slice(0, 4000))}${sec("Embarazo y poblaciones especiales", L.pregnancy)}
    <p class="hint">Texto oficial de la etiqueta de la FDA, en inglés${L.effective ? `, versión ${esc(L.effective.slice(0, 4))}` : ""}. <a href="${esc(L.url)}" target="_blank" rel="noopener">Ver en DailyMed</a>. Las indicaciones aprobadas en EE. UU. pueden diferir de las de México.</p></section>`;
}
async function openEU(nombre) {
  const box = $("vad-extra") || $("vad-ficha"); box.innerHTML = `<p class="hint">Buscando la ficha técnica europea…</p>`;
  try {
    const r = await vad.search(nombre, "auto"); const g = r.groups[0];
    if (!g) { box.innerHTML = `<p class="notice warn">No se encontró «${esc(nombre)}» en el registro europeo (CIMA).</p>`; return; }
    await openFicha(g.rep, g, box);
  } catch (e) { box.innerHTML = `<p class="notice alert">No se pudo consultar el registro europeo (${esc(e.message)}).</p>`; }
}
async function openFicha(m, g, box = $("vad-ficha")) {
  box.innerHTML = `<p class="hint">Abriendo la ficha técnica de ${esc(m.nombre)}…</p>`;
  try {
    const d = await vad.detail(m.nregistro); const med = d.med || m;
    const pa = (med.principiosActivos || []).map(p => `${String(p.nombre || "").toLowerCase()}${p.cantidad ? ` ${p.cantidad} ${p.unidad || ""}` : ""}`).join(" + ");
    const atc = (med.atcs || []).find(x => +x.nivel === 4) || (med.atcs || []).slice(-1)[0]; // el grupo terapéutico dice más que el nombre
    const secs = SECTIONS.map(([n, t]) => { const x = d.sections.get(n); return x && x.html ? `<details class="vad-sec"${/^4\.[23]$/.test(n) ? " open" : ""}><summary>${esc(n)} ${esc(t)}</summary><div class="vad-txt">${sanitizeFicha(x.html)}</div></details>` : ""; }).join("");
    const whole = !secs && d.sections.get("*") ? `<div class="vad-txt">${sanitizeFicha(d.sections.get("*").html)}</div>` : "";
    const others = g && g.items.length > 1 ? `<details><summary>Otras presentaciones con la misma sal (${g.items.length - 1})</summary><ul class="vad-otras">${g.items.filter(x => x !== m).slice(0, 30).map(x => `<li><button type="button" class="btn-link" data-vad-n="${esc(x.nregistro)}">${esc(x.nombre)}</button>${x.labtitular ? `, ${esc(x.labtitular)}` : ""}</li>`).join("")}</ul></details>` : "";
    box.innerHTML = `<article class="vad-card" id="vad-card">
      <h2>${esc(med.nombre)}</h2>
      <p class="m">${pa ? `<strong>Sal:</strong> ${esc(pa)}. ` : ""}${atc ? `<strong>Grupo (ATC ${esc(atc.codigo)}):</strong> ${esc(atc.nombre)}. ` : ""}${med.labtitular ? `<strong>Laboratorio:</strong> ${esc(med.labtitular)}. ` : ""}${med.receta ? "Con receta." : "Sin receta."}${med.triangulo ? " Bajo seguimiento adicional de seguridad." : ""}${med.psum ? " <strong>Con problemas de suministro en España.</strong>" : ""}</p>
      ${secs || whole || `<p class="notice warn">Esta ficha no está disponible por secciones. Ábrala completa en los enlaces de abajo.</p>`}
      <p class="vad-links"><a href="${esc(d.ftHtml)}" target="_blank" rel="noopener">Ficha técnica completa</a>${d.ftPdf ? ` <a href="${esc(d.ftPdf)}" target="_blank" rel="noopener">Ficha en PDF</a>` : ""} <a href="${esc(d.web)}" target="_blank" rel="noopener">Ver en CIMA</a> <a href="${COFEPRIS_VISOR}" target="_blank" rel="noopener">Registro en México (COFEPRIS)</a></p>
      ${others}
      <p class="hint">Ficha técnica europea: texto oficial autorizado por la AEMPS (España), mostrado sin cambios. Es más detallada que el Compendio; compruebe la IPP vigente en México antes de prescribir.</p>
    </article>`;
  } catch (e) { box.innerHTML = `<p class="notice alert">No se pudo abrir la ficha (${esc(e.message)}). <a href="https://cima.aemps.es/cima/publico/detalle.html?nregistro=${encodeURIComponent(m.nregistro)}" target="_blank" rel="noopener">Ábrala en CIMA</a>.</p>`; }
}
$("vad-form").addEventListener("submit", e => { e.preventDefault(); runVademecum(); });
$("tab-vademecum").addEventListener("click", e => {
  const x0 = e.target.closest("[data-vad-mx]"); if (x0) { const g = MXR[+x0.dataset.vadMx]; if (g) openFichaMX(g); return; }
  const fda = e.target.closest("[data-vad-fda]"); if (fda) { if (!$("vad-extra")) $("vad-ficha").innerHTML = ""; openFDA(fda.dataset.vadFda); return; }
  const eu = e.target.closest("[data-vad-eu]"); if (eu) { if (!$("vad-extra")) $("vad-ficha").innerHTML = ""; openEU(eu.dataset.vadEu); return; }
  const g = e.target.closest("[data-vad-g]"); if (g) { const x = VAD.groups[+g.dataset.vadG]; if (x) openFicha(x.rep, x); return; }
  const n = e.target.closest("[data-vad-n]"); if (n) { const grp = VAD.groups.find(x => x.items.some(i => i.nregistro === n.dataset.vadN)); const m = grp?.items.find(i => i.nregistro === n.dataset.vadN); if (m) openFicha(m, grp); }
});
// Enlaces al Vademécum desde cualquier sección: <a data-vad="metformina">
document.addEventListener("click", e => {
  const a = e.target.closest("a[data-vad]"); if (!a) return;
  e.preventDefault(); selectTab("vademecum"); $("vad-q").value = a.dataset.vad; $("vad-modo").value = "auto"; runVademecum(a.dataset.vad, "auto");
  window.scrollTo({ top: 0, behavior: "smooth" });
});
// Convierte en enlaces la primera mención de cada fármaco dentro de un bloque ya mostrado (análisis, plan, ficha FDA).
function linkDrugs(root, extra = []) {
  if (!root) return [];
  const names = findDrugNames(root.textContent, [...extra, ...DRUG_NAMES]);
  if (!names.length) return [];
  const done = new Set(); const re = new RegExp(`(?<!\\p{L})(${names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?!\\p{L})`, "iu");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement.closest("a,button,summary,code,pre,h1,h2,.vad-chips,.art,.log,.evlist") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    let n = node;
    for (;;) {
      const m = n.nodeValue.match(re); if (!m) break;
      const key = m[1].toLowerCase();
      if (done.has(key)) { const rest = n.splitText(m.index + m[1].length); n = rest; continue; }
      done.add(key);
      const mid = n.splitText(m.index); const after = mid.splitText(m[1].length);
      const a = document.createElement("a"); a.href = "#vademecum"; a.dataset.vad = m[1]; a.className = "vad-link"; a.title = "Ver en el Vademécum"; a.textContent = m[1];
      mid.replaceWith(a); n = after;
    }
  }
  return [...done];
}
// En un análisis: enlaza cada fármaco al Vademécum y pone una fila de accesos directos antes del análisis completo.
function vadLinks(root, extra = []) {
  try {
    const names = linkDrugs(root, extra.filter(Boolean)); if (!names.length) return;
    const h = root.querySelector("h2.res-section") || root.firstElementChild;
    const uniq = [...new Map([...root.querySelectorAll("a.vad-link")].map(a => [a.dataset.vad.toLowerCase(), a.dataset.vad])).values()];
    h.insertAdjacentHTML("beforebegin", `<p class="vad-chips">Ver en el Vademécum: ${uniq.map(n => `<a href="#vademecum" data-vad="${esc(n)}">${esc(n)}</a>`).join(" ")}</p>`);
  } catch { /* los enlaces son un extra: nunca rompen el resultado */ }
}
