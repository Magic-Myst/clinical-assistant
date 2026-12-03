// Herramientas académicas: calidad de la revista, impacto (NIH iCite), citas en formato Vancouver, exportación
// a gestores de referencias (RIS, BibTeX) y cifras textuales del resumen para diapositivas.
// Todo es determinista y verificable: nada de esto lo escribe la IA.

// Revistas de primer nivel (abreviatura ISO de PubMed). Generales y de las áreas del médico: metabolismo,
// diabetes, endocrinología, hígado, riñón, corazón, oncología digestiva. Lista curada; se puede ampliar.
export const TOP_JOURNALS = [
  // Medicina general
  "N Engl J Med", "Lancet", "JAMA", "BMJ", "Ann Intern Med", "Nat Med", "JAMA Intern Med", "Mayo Clin Proc", "PLoS Med", "BMC Med",
  "Cochrane Database Syst Rev", "Nat Rev Dis Primers", "JAMA Netw Open",
  // Diabetes, endocrinología, metabolismo, obesidad
  "Diabetes Care", "Lancet Diabetes Endocrinol", "Diabetologia", "Diabetes", "J Clin Endocrinol Metab", "Nat Rev Endocrinol", "Cell Metab",
  "Nat Metab", "Diabetes Obes Metab", "Endocr Rev", "Eur J Endocrinol", "Thyroid", "Obesity (Silver Spring)", "Int J Obes (Lond)", "Obes Rev",
  // Hígado y digestivo
  "J Hepatol", "Hepatology", "Gastroenterology", "Gut", "Lancet Gastroenterol Hepatol", "Am J Gastroenterol", "Clin Gastroenterol Hepatol",
  // Riñón
  "Kidney Int", "J Am Soc Nephrol", "Am J Kidney Dis", "Clin J Am Soc Nephrol",
  // Corazón y riesgo cardiovascular
  "Circulation", "Eur Heart J", "J Am Coll Cardiol", "JAMA Cardiol", "Hypertension", "Eur J Prev Cardiol",
  // Oncología
  "J Clin Oncol", "Lancet Oncol", "JAMA Oncol", "Ann Oncol", "CA Cancer J Clin",
  // Geriatría
  "J Am Geriatr Soc",
];
// Revistas mexicanas y latinoamericanas indexadas (relevantes para la práctica local; se marcan aparte).
export const MX_JOURNALS = ["Gac Med Mex", "Rev Invest Clin", "Salud Publica Mex", "Arch Med Res", "Rev Med Inst Mex Seguro Soc", "Cir Cir", "Rev Gastroenterol Mex"];

const normJ = j => String(j || "").toLowerCase().replace(/[.\s]+/g, " ").trim();
const TOP = new Set(TOP_JOURNALS.map(normJ)), MX = new Set(MX_JOURNALS.map(normJ));
// 2 = revista de primer nivel; 1 = revista mexicana o latinoamericana indexada; 0 = otra.
export function journalTier(journal) { const j = normJ(journal); return TOP.has(j) ? 2 : MX.has(j) ? 1 : 0; }
// Filtro de PubMed por revistas de primer nivel.
export const TOP_JOURNALS_FILTER = "(" + TOP_JOURNALS.map(j => `"${j}"[ta]`).join(" OR ") + ")";

// Enlace a la misma búsqueda en PubMed: el médico puede comprobar o ampliar cualquier resultado.
export const pubmedSearchURL = term => `https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(term)}&sort=relevance`;

// ---------- Cita Vancouver (estilo ICMJE / NLM) ----------
export function vancouver(a) {
  const au = (a.authorList || []).length ? (a.authorList.length > 6 ? a.authorList.slice(0, 6).join(", ") + ", et al" : a.authorList.join(", ")) : (a.authors || "").replace(/ et al\.$/, ", et al");
  const vol = a.volume ? `;${a.volume}${a.issue ? `(${a.issue})` : ""}` : "";
  const pg = a.pages ? `:${a.pages}` : "";
  const date = a.year ? `${a.year}${a.month ? " " + a.month : ""}` : "";
  return `${au ? au + ". " : ""}${String(a.title || "").replace(/\.$/, "")}. ${a.journal || ""}. ${date}${vol}${pg}.${a.doi ? ` doi:${a.doi}.` : ""}${a.pmid ? ` PMID: ${a.pmid}.` : ""}`.replace(/\s{2,}/g, " ").trim();
}

// ---------- RIS (Zotero, EndNote, Mendeley) y BibTeX ----------
export function toRIS(list) {
  return list.map(a => [
    "TY  - JOUR", ...(a.authorList || [a.authors]).filter(Boolean).map(x => `AU  - ${x}`), `TI  - ${a.title}`, `JO  - ${a.journal}`, `PY  - ${a.year}`,
    a.volume ? `VL  - ${a.volume}` : "", a.issue ? `IS  - ${a.issue}` : "", a.pages ? `SP  - ${a.pages}` : "", a.doi ? `DO  - ${a.doi}` : "",
    a.pmid ? `AN  - PMID:${a.pmid}` : "", a.url ? `UR  - ${a.url}` : "", a.abstract ? `AB  - ${String(a.abstract).replace(/\n/g, " ")}` : "", "ER  - ",
  ].filter(Boolean).join("\r\n")).join("\r\n\r\n") + "\r\n";
}
const bibEsc = s => String(s || "").replace(/[{}\\]/g, "").replace(/&/g, "\\&").replace(/%/g, "\\%");
export function toBibTeX(list) {
  return list.map(a => {
    const first = (a.authorList?.[0] || a.authors || "anon").split(/[ ,]/)[0].normalize("NFD").replace(/[^\w]/g, "").toLowerCase();
    const key = `${first}${a.year || ""}${a.pmid ? "_" + a.pmid : ""}`;
    return `@article{${key},\n  author = {${bibEsc((a.authorList || [a.authors]).filter(Boolean).join(" and "))}},\n  title = {${bibEsc(a.title)}},\n  journal = {${bibEsc(a.journal)}},\n  year = {${a.year || ""}},${a.volume ? `\n  volume = {${a.volume}},` : ""}${a.issue ? `\n  number = {${a.issue}},` : ""}${a.pages ? `\n  pages = {${bibEsc(a.pages)}},` : ""}${a.doi ? `\n  doi = {${a.doi}},` : ""}${a.pmid ? `\n  pmid = {${a.pmid}},` : ""}\n}`;
  }).join("\n\n") + "\n";
}

// ---------- Cifras textuales del resumen (para diapositivas) ----------
// Oraciones del resumen con resultados numéricos (HR, OR, RR, IC, %, p, NNT), copiadas tal cual. Sin IA.
const STAT = /\b(HR|OR|RR|aOR|aHR|IRR|NNT|NNH|AUC|CI|IC)\b|95\s*%|\bp\s*[<=>≤]\s*0?\.\d|\d+(?:\.\d+)?\s*%|\bsensitivity\b|\bspecificity\b|\bmean difference\b|\breduc\w+ by\b/i;
// Divide en frases sin cortar dentro de un paréntesis: "(HR 0.76; 95% CI 0.66-0.88; P=0.0003)" queda entero.
function splitSentences(text) {
  const out = []; let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[") depth++;
    else if ((c === ")" || c === "]") && depth) depth--;
    else if ((c === "." || c === ";") && depth === 0 && /\s/.test(text[i + 1] || "") && /[A-Z(]/.test(text.slice(i + 1).trimStart()[0] || "")) { out.push(text.slice(start, i + 1)); start = i + 1; }
  }
  out.push(text.slice(start)); return out.map(x => x.trim()).filter(Boolean);
}
export function keyFindings(abstract, max = 3) {
  const parts = String(abstract || "").split("\n");
  const prefer = parts.filter(p => /^(RESULTS?|FINDINGS|CONCLUSIONS?|INTERPRETATION|MAIN OUTCOMES?)/i.test(p));
  const pool = (prefer.length ? prefer : parts).join(" ").replace(/^[A-Z][A-Z /]+:\s*/g, "");
  const sents = splitSentences(pool).map(s => s.replace(/^(RESULTS?|FINDINGS|CONCLUSIONS?|INTERPRETATION|MAIN OUTCOMES?(?: AND MEASURES)?):\s*/i, "").trim());
  return sents.filter(s => STAT.test(s) && /\d/.test(s) && s.length > 30 && s.length < 450).slice(0, max);
}

// Cifras de una frase (para comprobar que una traducción no cambió ningún número).
export const figuresOf = s => (String(s).match(/\d+(?:[.,]\d+)?/g) || []).map(x => x.replace(",", ".")).sort();
export const sameFigures = (a, b) => { const x = figuresOf(a), y = figuresOf(b); return x.length === y.length && x.every((v, i) => v === y[i]); };

// Orden de los artículos de PubMed en la Biblioteca.
export function sortArticles(list, how) {
  const date = a => a.entrez || `${a.year || "0000"}-01-01`;
  const by = {
    recientes: (a, b) => date(b).localeCompare(date(a)),
    citados: (a, b) => (b.impact?.cites ?? -1) - (a.impact?.cites ?? -1) || date(b).localeCompare(date(a)),
    influencia: (a, b) => (b.impact?.rcr ?? -1) - (a.impact?.rcr ?? -1) || (b.impact?.cites ?? -1) - (a.impact?.cites ?? -1),
  }[how];
  return by ? [...list].sort(by) : list;
}

// ---------- Impacto: NIH iCite (oficial), con respaldo de Europe PMC ----------
export async function fetchCitations(pmids, getText) {
  const ids = [...new Set(pmids.filter(Boolean))].slice(0, 200); const out = new Map();
  if (!ids.length) return out;
  try {
    const j = JSON.parse(await getText(`https://icite.od.nih.gov/api/pubs?pmids=${ids.join(",")}&format=json`, "icite"));
    for (const d of j.data || []) out.set(String(d.pmid), { cites: d.citation_count ?? null, rcr: d.relative_citation_ratio ?? null, pct: d.nih_percentile ?? null, source: "NIH iCite" });
  } catch { /* se intenta con Europe PMC */ }
  const missing = ids.filter(id => !out.has(id));
  for (let i = 0; i < missing.length; i += 25) {
    const chunk = missing.slice(i, i + 25);
    try {
      const q = `(${chunk.map(id => `EXT_ID:${id}`).join(" OR ")}) AND SRC:MED`;
      const j = JSON.parse(await getText(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=lite&pageSize=25&query=${encodeURIComponent(q)}`, "epmc"));
      for (const r of j.resultList?.result || []) if (r.pmid) out.set(String(r.pmid), { cites: r.citedByCount ?? null, rcr: null, pct: null, source: "Europe PMC" });
    } catch { /* sin datos de impacto */ }
  }
  return out;
}
// Texto corto del impacto. RCR: 1 = promedio de su campo (NIH); >2 = muy por encima.
export function impactText(c) {
  if (!c || c.cites == null) return "";
  const rcr = c.rcr != null ? `; RCR ${(+c.rcr).toFixed(1)}${c.rcr >= 2 ? ", muy citado para su campo" : ""}` : "";
  return `Citado ${c.cites} ${c.cites === 1 ? "vez" : "veces"}${rcr} (${c.source})`;
}
