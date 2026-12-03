import { journalTier, TOP_JOURNALS_FILTER } from "./scholar.js?v=3.20";
// Búsqueda en vivo: PubMed (E-utilities), ClinicalTrials.gov (API v2) y Europe PMC (preprints).
// Este módulo no usa IA. Recibe una función getText(url) para poder pasar por el Worker
// y un parseXML(texto) (DOMParser en el navegador) para leer las respuestas de PubMed.

const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";

// ---------- Clasificación por diseño de estudio ----------
// Nivel GRADE *inicial* según el diseño. No sustituye la evaluación completa
// (sesgo, inconsistencia, imprecisión, etc.): eso lo hace el médico o la IA con advertencia.
const LEVELS = [
  { rank: 1, key: "guia", label: "Guía de práctica clínica", grade: "Guía (evaluar con AGREE II)", ntier: "N0", match: /practice guideline|^guideline$|consensus development conference/i },
  { rank: 2, key: "ma", label: "Metaanálisis / revisión sistemática", grade: "⊕⊕⊕⊕ inicial si agrupa ECA", ntier: "N1", match: /meta-analysis|systematic review/i },
  { rank: 3, key: "eca", label: "Ensayo clínico aleatorizado", grade: "⊕⊕⊕⊕ inicial", ntier: "N1", match: /randomized controlled trial|equivalence trial|pragmatic clinical trial/i },
  { rank: 4, key: "ensayo", label: "Ensayo clínico no aleatorizado", grade: "⊕⊕○○ inicial", ntier: "N3", match: /^clinical trial/i },
  { rank: 4, key: "obs", label: "Estudio observacional", grade: "⊕⊕○○ inicial", ntier: "N1 solo con ≥2 cohortes; si no N3", match: /observational study|comparative study|multicenter study|cohort|validation study|evaluation study/i },
  { rank: 5, key: "rev", label: "Revisión narrativa", grade: "⊕○○○ (contexto)", ntier: "contexto, no sostiene recomendación", match: /^review$|scoping review/i },
  { rank: 6, key: "caso", label: "Reporte de caso", grade: "⊕○○○", ntier: "N3", match: /case reports/i },
];
// Rango 9: cualquier diseño identificado (revisión, reporte de caso…) debe poder reemplazarlo.
const OTHER = { rank: 9, key: "otro", label: "Otro diseño", grade: "sin clasificar", ntier: "N3" };

export function classify(pubTypes) {
  let best = OTHER;
  for (const pt of pubTypes) {
    for (const lv of LEVELS) {
      if (lv.match.test(pt.trim()) && lv.rank < best.rank) best = lv;
    }
  }
  return best;
}

// ---------- Constructor de consultas ----------
const HUMANS = 'NOT (animals[mh] NOT humans[mh]) NOT "retracted publication"[pt] NOT "published erratum"[pt] NOT "retraction of publication"[pt]';

// Qué tipos de estudio buscar según el enfoque de la pregunta.
export const FOCUS_BUCKETS = {
  tratamiento: ["guia", "ma", "eca", "otros"],
  diagnostico: ["guia", "ma", "dx"],
  pronostico: ["guia", "ma", "px"],
  general: ["guia", "ma", "eca", "otros"],
  guia: ["guia", "ma"],           // usados por el análisis de caso
  caso_tx: ["ma", "top", "eca"],
  caso_dx: ["dx", "top", "ma"],
  bib_panorama: ["guia", "cochrane", "top", "ma", "rev"],
  bib_dx: ["guia", "top", "dx", "ma"],
  bib_tx: ["guia", "cochrane", "top", "ma", "eca"],
  bib_px: ["guia", "top", "px", "ma"],
  bib_farmacos: ["guia", "top", "eca", "ma"],
  novedades: ["guia", "top", "ma", "eca"],
};

export function buildQueries(q, { years = 5, guideYears = years, focus = "general", retmax = 5, terms = [], now = new Date(), since = null } = {}) {
  const y0 = now.getFullYear() - years;
  // "since": ventana por fecha de ingreso a PubMed (para Novedades); si no, por año de publicación.
  const ymd = d => `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
  const date = since ? `("${ymd(since)}"[edat] : "3000"[edat])` : `("${y0}"[dp] : "3000"[dp])`;
  const gdate = since ? date : `("${now.getFullYear() - Math.max(years, guideYears)}"[dp] : "3000"[dp])`;
  const base = `(${q.trim()})`;
  const all = {
    guia: { label: "Guías", term: `${base} AND (guideline[pt] OR practice guideline[pt] OR consensus[ti] OR "position statement"[ti] OR "standards of care"[ti] OR guideline*[ti]) AND ${gdate} ${HUMANS}` },
    ma: { label: "Metaanálisis y revisiones sistemáticas", term: `${base} AND (systematic[sb] OR meta-analysis[pt]) AND ${date} ${HUMANS}` },
    eca: { label: "Ensayos aleatorizados", term: `${base} AND randomized controlled trial[pt] AND ${date} ${HUMANS}` },
    dx: { label: "Diagnóstico (filtro clínico de PubMed)", term: `${base} AND diagnosis/narrow[filter] AND ${date} ${HUMANS}` },
    px: { label: "Pronóstico (filtro clínico de PubMed)", term: `${base} AND prognosis/narrow[filter] AND ${date} ${HUMANS}` },
    otros: { label: "Otros estudios recientes", term: `${base} AND ${date} ${HUMANS}` },
    cochrane: { label: "Revisiones Cochrane", term: `${base} AND "Cochrane Database Syst Rev"[ta] AND ${gdate} ${HUMANS}` },
    rev: { label: "Revisiones narrativas recientes", term: `${base} AND review[pt] NOT systematic[sb] AND ${date} ${HUMANS}` },
    top: { label: "Revistas de primer nivel", term: `${base} AND ${TOP_JOURNALS_FILTER} AND ${date} ${HUMANS}` },
  };
  return (FOCUS_BUCKETS[focus] || FOCUS_BUCKETS.general).map(k => ({ key: k, ...all[k], terms, retmax: k === "otros" ? Math.min(3, retmax) : retmax }));
}

// ---------- Pertinencia ----------
// Un término coincide si todas sus palabras significativas aparecen (por su raíz) en título o resumen.
const fold = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export function isRelevant(article, terms) {
  const list = (terms || []).filter(t => t && t.trim());
  if (!list.length) return true;
  const text = fold(article.title + " " + article.abstract);
  return list.some(t => fold(t).split(/[^a-z0-9-]+/).filter(w => w.length >= 4)
    .every(w => text.includes(w.slice(0, Math.max(4, w.length - 3)))));
}

// ---------- PubMed ----------
function textOf(node) { return node ? node.textContent.replace(/\s+/g, " ").trim() : ""; }

function pickSnippet(parts, max = 400) {
  if (!parts.length) return "(sin resumen disponible)";
  const pref = parts.filter(p => /conclusion|interpretation|results|findings/i.test(p.label));
  let txt = (pref.length ? pref.map(p => p.text).join(" ") : parts.map(p => p.text).join(" "));
  if (!pref.length && txt.length > max) {
    // Sin secciones: quedarse con el final del resumen, donde suelen estar las conclusiones.
    const sents = txt.split(/(?<=[.!?])\s+/);
    txt = sents.slice(-3).join(" ");
  }
  return txt.length > max ? txt.slice(0, max - 1).replace(/\s\S*$/, "") + "…" : txt;
}

export function parsePubmedXML(doc) {
  const out = [];
  for (const art of doc.getElementsByTagName("PubmedArticle")) {
    const cit = art.getElementsByTagName("MedlineCitation")[0];
    const pmid = textOf(cit.getElementsByTagName("PMID")[0]);
    const title = textOf(art.getElementsByTagName("ArticleTitle")[0]).replace(/\.$/, "");
    const journal = textOf(art.getElementsByTagName("ISOAbbreviation")[0]) || textOf(art.getElementsByTagName("Title")[0]);
    let year = textOf(art.getElementsByTagName("PubDate")[0]?.getElementsByTagName("Year")[0]);
    if (!year) year = (textOf(art.getElementsByTagName("MedlineDate")[0]).match(/\d{4}/) || [""])[0];
    const authors = [...art.getElementsByTagName("Author")].slice(0, 3).map(a =>
      textOf(a.getElementsByTagName("LastName")[0]) || textOf(a.getElementsByTagName("CollectiveName")[0])).filter(Boolean);
    const nAuthors = art.getElementsByTagName("Author").length;
    const pubTypes = [...art.getElementsByTagName("PublicationType")].map(textOf);
    const parts = [...art.getElementsByTagName("AbstractText")].map(n => ({ label: n.getAttribute("Label") || n.getAttribute("NlmCategory") || "", text: textOf(n) }));
    let doi = "";
    for (const id of art.getElementsByTagName("ArticleId")) if (id.getAttribute("IdType") === "doi") doi = textOf(id);
    const corr = [...art.getElementsByTagName("CommentsCorrections")].map(c => c.getAttribute("RefType"));
    const lang = textOf(art.getElementsByTagName("Language")[0]);
    // Datos para una cita formal y para verificar: autores completos, volumen, páginas, PMC, fecha de ingreso, sociedad.
    const authorList = [...art.getElementsByTagName("Author")].map(a => { const ln = textOf(a.getElementsByTagName("LastName")[0]); const ini = textOf(a.getElementsByTagName("Initials")[0]); return ln ? `${ln} ${ini}`.trim() : textOf(a.getElementsByTagName("CollectiveName")[0]); }).filter(Boolean);
    const society = [...art.getElementsByTagName("CollectiveName")].map(textOf).filter(Boolean)[0] || "";
    const ji = art.getElementsByTagName("JournalIssue")[0];
    const volume = textOf(ji?.getElementsByTagName("Volume")[0]), issue = textOf(ji?.getElementsByTagName("Issue")[0]);
    const month = textOf(art.getElementsByTagName("PubDate")[0]?.getElementsByTagName("Month")[0]);
    const pages = textOf(art.getElementsByTagName("MedlinePgn")[0]) || textOf(art.getElementsByTagName("ELocationID")[0]);
    let pmcid = ""; for (const id of art.getElementsByTagName("ArticleId")) if (id.getAttribute("IdType") === "pmc") pmcid = textOf(id);
    let entrez = "";
    for (const d of art.getElementsByTagName("PubMedPubDate")) if (/^(entrez|pubmed)$/.test(d.getAttribute("PubStatus") || "") && !entrez) {
      const y = textOf(d.getElementsByTagName("Year")[0]), m = textOf(d.getElementsByTagName("Month")[0]), dd = textOf(d.getElementsByTagName("Day")[0]);
      if (y) entrez = `${y}-${String(m || 1).padStart(2, "0")}-${String(dd || 1).padStart(2, "0")}`;
    }

    const flags = [];
    const retracted = pubTypes.some(p => /retracted publication/i.test(p)) || corr.includes("RetractionIn");
    if (corr.includes("ExpressionOfConcernIn")) flags.push("⚠ expresión de preocupación");
    if (corr.includes("ErratumIn")) flags.push("fe de erratas publicada");
    if (pubTypes.some(p => /preprint/i.test(p))) flags.push("preprint (N3)");
    if (lang === "spa") flags.push("en español");

    let lv = classify(pubTypes);
    // Guías y consensos que PubMed indexa solo como "Review" o "Journal Article": se reconocen por el título.
    if (lv.rank > 1 && /\b(guidelines?|consensus (statement|meeting|conference|report|recommendations)|position statement|practice recommendations|standards of (medical )?care)\b/i.test(title)) lv = LEVELS[0];
    // Una "revisión sistemática" sin búsqueda sistemática ni metaanálisis en el resumen se trata como revisión narrativa.
    const absAll = title + " " + parts.map(p => p.text).join(" ");
    // Sin tipo útil en PubMed, pero el resumen describe una cohorte o casos y controles: estudio observacional.
    if (lv.key === "otro" && /\b(cohort|retrospective|prospective|case-control|registry|population-based|nationwide|database study)\b/i.test(absAll)) lv = LEVELS.find(l => l.key === "obs");
    if (lv.key === "ma" && !/systematic|meta-?analy|pooled|prisma|searched|databases|medline|embase|cochrane/i.test(absAll)) lv = LEVELS.find(l => l.key === "rev");
    out.push({
      pmid, title, journal, year, doi, pubTypes, retracted, flags, authorList, society, volume, issue, month, pages, pmcid, entrez,
      tier: journalTier(journal),
      pmcUrl: pmcid ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/` : "",
      authors: authors.join(", ") + (nAuthors > 3 ? " et al." : ""),
      level: lv.key, rank: lv.rank, levelLabel: lv.label, grade: lv.grade,
      ntier: flags.some(f => /preprint/.test(f)) ? "N3" : lv.ntier,
      snippet: pickSnippet(parts),
      abstract: parts.map(p => (p.label ? p.label + ": " : "") + p.text).join("\n"),
      url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    });
  }
  return out;
}

// Instrumento de evaluación según el diseño (sección 3.6 del skill).
export function instrumentFor(a) {
  const t = `${a.title} ${a.abstract}`;
  if (a.level === "guia") return { name: "AGREE II", domains: ["Alcance y objetivo", "Participación de los implicados", "Rigor en la elaboración", "Claridad de la presentación", "Aplicabilidad", "Independencia editorial y conflictos de interés"] };
  if (/sensitivity|specificity|diagnostic accuracy|\bAUC\b|area under the (?:receiver|curve)|likelihood ratio/i.test(t) && a.level !== "eca")
    return { name: "QUADAS-2", domains: ["Selección de pacientes", "Prueba índice", "Estándar de referencia", "Flujo y tiempos", "Aplicabilidad a la pregunta"] };
  if (a.level === "ma") return { name: "AMSTAR-2 (ítems críticos)", domains: ["Protocolo registrado antes de la revisión", "Búsqueda bibliográfica exhaustiva", "Justificación de los estudios excluidos", "Evaluación del riesgo de sesgo de los estudios incluidos", "Métodos de metaanálisis apropiados", "Consideración del riesgo de sesgo al interpretar", "Evaluación del sesgo de publicación"] };
  if (a.level === "eca") return { name: "RoB 2", domains: ["Proceso de aleatorización", "Desviaciones de la intervención asignada", "Datos de desenlace faltantes", "Medición del desenlace", "Selección del resultado reportado"] };
  if (a.level === "caso") return { name: "CARE (reporte de caso)", domains: ["Cronología", "Pruebas diagnósticas y su interpretación", "Intervención y seguimiento", "Diagnósticos alternativos considerados", "Generalización"] };
  return { name: "ROBINS-I", domains: ["Confusión", "Selección de participantes", "Clasificación de la intervención o exposición", "Desviaciones de la intervención", "Datos faltantes", "Medición del desenlace", "Selección del resultado reportado"] };
}

export function createSources({ getText, parseXML }) {
  async function esearch(term, retmax) {
    const url = `${EUTILS}esearch.fcgi?db=pubmed&retmode=json&sort=relevance&retmax=${retmax}&term=${encodeURIComponent(term)}`;
    const j = JSON.parse(await getText(url, "ncbi"));
    return { ids: j.esearchresult?.idlist || [], count: +(j.esearchresult?.count || 0) };
  }
  async function efetch(ids) {
    if (!ids.length) return [];
    const url = `${EUTILS}efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(",")}`;
    return parsePubmedXML(parseXML(await getText(url, "ncbi")));
  }

  // Ejecuta las consultas (en serie, para respetar el límite de NCBI) y devuelve artículos
  // sin duplicados, ordenados por nivel de evidencia y luego por año.
  async function searchPubmed(queries, onProgress = () => {}) {
    const ids = new Map(); const log = []; const termsById = new Map();
    const qIndex = new Map();
    for (const [qi, q] of queries.entries()) {
      onProgress(`PubMed: ${q.label}…`);
      try {
        const r = await esearch(q.term, q.retmax);
        log.push({ label: q.label, term: q.term, found: r.count, used: r.ids.length });
        for (const id of r.ids) {
          if (!ids.has(id)) { ids.set(id, q.label); qIndex.set(id, qi); }
          if (q.terms?.length) termsById.set(id, [...(termsById.get(id) || []), ...q.terms]);
        }
      } catch (e) {
        log.push({ label: q.label, term: q.term, error: String(e.message || e) });
      }
    }
    const arts = await efetch([...ids.keys()]);
    const retracted = arts.filter(a => a.retracted);
    let offTopic = arts.filter(a => !a.retracted && !isRelevant(a, termsById.get(a.pmid)));
    // Si el filtro dejaría menos de 3 artículos, no se aplica (mejor algo que nada), y se avisa.
    const relaxed = offTopic.length > 0 && arts.length - retracted.length - offTopic.length < 3;
    if (relaxed) offTopic = [];
    for (const a of arts) { a.found = ids.get(a.pmid) || ""; a.qi = qIndex.has(a.pmid) ? qIndex.get(a.pmid) : 99; }
    // Fe de erratas y avisos de corrección o retractación: no son estudios (llegan si PubMed aún no los clasificó).
    const notice = a => /^(correction|erratum|corrigendum|retraction|expression of concern|withdrawn)\b/i.test(String(a.title || "").trim());
    const kept = arts.filter(a => !a.retracted && !offTopic.includes(a) && !notice(a))
      .sort((a, b) => a.rank - b.rank || (b.tier || 0) - (a.tier || 0) || (+b.year || 0) - (+a.year || 0)); // diseño, luego revista, luego año
    return { articles: kept, retracted, offTopic, relaxed, log };
  }

  async function searchTrials(condition, { countryFirst = "Mexico", max = 8 } = {}) {
    if (!condition) return [];
    const status = encodeURIComponent("RECRUITING|NOT_YET_RECRUITING");
    const url = `https://clinicaltrials.gov/api/v2/studies?format=json&pageSize=${max}&query.cond=${encodeURIComponent(condition)}&filter.overallStatus=${status}`;
    const j = JSON.parse(await getText(url, "ctgov"));
    const trials = (j.studies || []).map(s => {
      const p = s.protocolSection || {};
      const countries = [...new Set((p.contactsLocationsModule?.locations || []).map(l => l.country).filter(Boolean))];
      return {
        nct: p.identificationModule?.nctId,
        title: p.identificationModule?.briefTitle || "",
        status: p.statusModule?.overallStatus === "RECRUITING" ? "Reclutando" : "Aún no recluta",
        phase: (p.designModule?.phases || []).join("/").replace(/PHASE/g, "Fase ").replace(/EARLY_Fase 1/, "Fase 1 temprana").replace(/NA/, "N/A"),
        countries,
        local: countries.includes(countryFirst),
        url: `https://clinicaltrials.gov/study/${p.identificationModule?.nctId}`,
      };
    }).filter(t => t.nct);
    return trials.sort((a, b) => (b.local - a.local));
  }

  async function searchPreprints(q, { years = 2, max = 5, now = new Date() } = {}) {
    const y0 = now.getFullYear() - years;
    const query = `(${q}) AND SRC:PPR AND FIRST_PDATE:[${y0}-01-01 TO ${now.getFullYear() + 1}-12-31]`;
    const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=lite&pageSize=${max}&query=${encodeURIComponent(query)}`;
    const j = JSON.parse(await getText(url, "epmc"));
    return (j.resultList?.result || []).map(r => ({
      id: r.id, title: (r.title || "").replace(/\.$/, ""), date: r.firstPublicationDate || r.pubYear,
      server: r.bookOrReportDetails?.publisher || "preprint", doi: r.doi || "",
      url: `https://europepmc.org/article/PPR/${r.id}`,
    }));
  }

  // ---------- Fichas técnicas oficiales (openFDA, etiquetas de EE. UU.) ----------
  const clip = (arr, n) => (Array.isArray(arr) ? arr.join(" ") : String(arr || "")).replace(/\s+/g, " ").trim().slice(0, n);
  // Marca de EE. UU. → nombre genérico (para encontrar la sal en el Compendio mexicano).
  async function fdaBrandGeneric(brand) {
    const b = String(brand || "").toLowerCase().replace(/[^a-z0-9 -]/g, "").trim(); if (b.length < 3) return [];
    try {
      const j = JSON.parse(await getText(`https://api.fda.gov/drug/label.json?search=openfda.brand_name:%22${encodeURIComponent(b)}%22&limit=3`, "fda"));
      return [...new Set((j.results || []).flatMap(r => r.openfda?.generic_name || []).map(x => x.toLowerCase()))];
    } catch { return []; }
  }
  async function fetchLabel(generic) {
    const g = String(generic || "").toLowerCase().replace(/[^a-z0-9 -]/g, "").trim();
    if (!g) return null;
    const url = `https://api.fda.gov/drug/label.json?search=openfda.generic_name:%22${encodeURIComponent(g)}%22&limit=1`;
    try {
      const j = JSON.parse(await getText(url, "fda"));
      const r = j.results?.[0]; if (!r) return null;
      return {
        generic: g, brand: (r.openfda?.brand_name || []).slice(0, 3).join(", "), indications: clip(r.indications_and_usage, 3000), adverse: clip(r.adverse_reactions, 3000),
        warnings: clip(r.warnings_and_cautions || r.warnings, 3000), pregnancy: clip(r.pregnancy || r.use_in_specific_populations, 2000), dosageFull: clip(r.dosage_and_administration, 5000),
        interactions: clip(r.drug_interactions, 20000), contraindications: clip(r.contraindications, 1200),
        dosage: clip(r.dosage_and_administration, 1500), boxed: clip(r.boxed_warning, 800), renal: /renal|eGFR|creatinine clearance/i.test(clip(r.dosage_and_administration, 6000)),
        effective: r.effective_time || "", url: `https://dailymed.nlm.nih.gov/dailymed/search.cfm?labeltype=all&query=${encodeURIComponent(g)}`,
      };
    } catch { return null; }
  }

  // ---------- Fenotipos: texto → HPO (NLM Clinical Tables) → enfermedades (Monarch) ----------
  // Validado: entre 5 candidatos se elige el que comparte las palabras del hallazgo y no agrega calificativos ajenos
  // ("leucocitaria", "durante infecciones", "neonatal"…). Si ninguno encaja, mejor sin término que con uno equivocado.
  const QUALIFIERS = /leukocyte|infection|during|neonatal|infantile|congenital|fetal|urine|urinary|cerebrospinal|csf|maternal|paternal|transient|episodic|childhood|juvenile|prenatal/i;
  const words = x => String(x).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !/^(level|levels|serum|increased|elevated|decreased|abnormal|concentration|circulating)$/.test(w));
  async function toHPO(term) {
    try {
      const j = JSON.parse(await getText(`https://clinicaltables.nlm.nih.gov/api/hpo/v3/search?terms=${encodeURIComponent(term)}&maxList=5&df=id,name`, "hpo"));
      const ids = j?.[1] || [], disp = j?.[3] || [];
      const q = words(term); let best = null;
      ids.forEach((id, i) => {
        const d = disp[i]; const name = String(Array.isArray(d) ? (d.find(x => x && !/^HP:\d+$/.test(x)) || d[d.length - 1]) : d || id);
        const nw = words(name); const hit = q.filter(w => nw.some(n => n.startsWith(w.slice(0, 5)) || w.startsWith(n.slice(0, 5)))).length;
        const extra = QUALIFIERS.test(name) && !QUALIFIERS.test(term);
        const score = (q.length ? hit / q.length : 0) - (extra ? 1 : 0) - i * 0.01;
        if (!best || score > best.score) best = { term, id, name, score };
      });
      return best && best.score >= 0.5 ? { term, id: best.id, name: best.name } : null;
    } catch { return null; }
  }
  async function monarchCandidates(hpoIds, limit = 10) {
    if (!hpoIds.length) return { ok: false, items: [] };
    const base = "https://api-v3.monarchinitiative.org/v3/api/semsim/search";
    const urls = [`${base}/${encodeURIComponent(hpoIds.join(","))}/${encodeURIComponent("Human Diseases")}?limit=${limit}`,
      `${base}?termset=${encodeURIComponent(hpoIds.join(","))}&group=${encodeURIComponent("Human Diseases")}&limit=${limit}`];
    for (const url of urls) try {
      const j = JSON.parse(await getText(url, "monarch"));
      const arr = Array.isArray(j) ? j : (j.items || j.results || []);
      const items = arr.map(x => ({
        id: x.subject?.id || x.subject_id || x.id || "", name: x.subject?.name || x.subject_label || x.name || "",
        score: Math.round((x.score ?? x.similarity?.average_score ?? 0) * 100) / 100,
      })).filter(x => x.name);
      if (items.length) return { ok: true, items };
    } catch { /* se prueba la otra forma de la dirección */ }
    return { ok: false, items: [] };
  }

  // ---------- Europe PMC genérico (español, texto completo gratuito, libros de referencia) ----------
  async function searchEPMC(query, max = 6) {
    const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=lite&pageSize=${max}&query=${encodeURIComponent(query)}`;
    const j = JSON.parse(await getText(url, "epmc"));
    return (j.resultList?.result || []).map(r => ({
      id: r.id, source: r.source, pmid: r.pmid || "", pmcid: r.pmcid || "", title: String(r.title || "").replace(/<[^>]+>/g, "").replace(/\.$/, ""),
      authors: r.authorString || "", journal: r.journalTitle || r.bookOrReportDetails?.publisher || "", year: r.pubYear || "",
      oa: r.isOpenAccess === "Y", doi: r.doi || "",
      url: r.source === "NBK" ? `https://www.ncbi.nlm.nih.gov/books/${r.id}/` : r.pmcid ? `https://europepmc.org/article/PMC/${r.pmcid}` : `https://europepmc.org/article/${r.source}/${r.id}`,
    }));
  }

  // ---------- MedlinePlus en español (material para pacientes, NLM) ----------
  async function medlinePlus(termEs, max = 5) {
    const xml = await getText(`https://wsearch.nlm.nih.gov/ws/query?db=healthTopicsSpanish&retmax=${max}&term=${encodeURIComponent(termEs)}`, "medline");
    const doc = parseXML(xml); const out = [];
    for (const d of doc.getElementsByTagName("document")) {
      const get = name => { for (const c of d.getElementsByTagName("content")) if (c.getAttribute("name") === name) return c.textContent.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(); return ""; };
      out.push({ url: d.getAttribute("url"), title: get("title"), summary: get("FullSummary").slice(0, 280) });
    }
    return out.filter(x => x.url && x.title);
  }

  // ---------- Un artículo concreto (modo M9 del skill) ----------
  // A diferencia de searchPubmed, aquí NO se excluyen los retractados: se muestran con su alerta.
  async function findArticle(input) {
    const t = String(input || "").trim();
    let m = t.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{5,9})/i) || t.match(/^(?:pmid\s*:?\s*)?(\d{6,9})$/i);
    if (m) return { pmids: [m[1]], how: "PMID" };
    m = t.match(/\b(10\.\d{4,9}\/[^\s"<>]+)/i);
    if (m) { const doi = m[1].replace(/[.,;)]+$/, ""); const r = await esearch(`${doi}[doi]`, 3); return { pmids: r.ids, how: "DOI " + doi }; }
    const clean = t.replace(/["“”]/g, "").replace(/\.$/, "");
    let r = await esearch(`"${clean}"[ti]`, 5);
    if (!r.ids.length) r = await esearch(`${clean.split(/\s+/).filter(w => w.length > 3).slice(0, 12).join(" AND ")}[ti]`, 5);
    return { pmids: r.ids, how: "título" };
  }
  const fetchArticles = ids => efetch(ids);
  async function similar(pmid, max = 6) {
    try {
      const j = JSON.parse(await getText(`${EUTILS}elink.fcgi?dbfrom=pubmed&db=pubmed&linkname=pubmed_pubmed&retmode=json&id=${pmid}`, "ncbi"));
      const ids = (j.linksets?.[0]?.linksetdbs?.find(x => x.linkname === "pubmed_pubmed")?.links || []).map(String).filter(x => x !== String(pmid)).slice(0, max);
      return ids.length ? (await efetch(ids)).filter(a => !a.retracted) : [];
    } catch { return []; }
  }
  async function fullText(pmid) {
    try {
      const r = await searchEPMC(`EXT_ID:${pmid} AND SRC:MED`, 1);
      const x = r[0];
      return x && x.pmcid ? { url: `https://europepmc.org/article/PMC/${x.pmcid}`, oa: x.oa, pmcid: x.pmcid } : null;
    } catch { return null; }
  }

  return { searchPubmed, searchTrials, searchPreprints, fetchLabel, fdaBrandGeneric, toHPO, monarchCandidates, searchEPMC, medlinePlus, findArticle, fetchArticles, similar, fullText };
}

// Interacciones encontradas en el texto de las fichas oficiales (★★★): para cada par, ¿la ficha de A menciona a B o su clase?
export function labelInteractions(drugs, labels) {
  const out = [];
  const termsOf = d => [d.generico_en, ...(String(d.clase_en || "").split(/[,;/]/))].map(x => String(x || "").trim().toLowerCase()).filter(x => x.length >= 4);
  for (const a of drugs) {
    const L = labels.get(a.generico_en); if (!L || !L.interactions) continue;
    const sentences = L.interactions.split(/(?<=[.;])\s+/);
    for (const b of drugs) {
      if (a === b) continue;
      const hits = [];
      for (const t of termsOf(b)) for (const sn of sentences) if (sn.toLowerCase().includes(t) && !hits.includes(sn)) hits.push(sn);
      if (hits.length) out.push({ de: a.nombre || a.generico_en, con: b.nombre || b.generico_en, texto: hits.slice(0, 2).join(" ").slice(0, 420), url: L.url });
    }
  }
  return out;
}
