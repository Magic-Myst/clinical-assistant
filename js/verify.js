// Verificación del análisis (fase P7 del skill), en dos capas:
// 1) codeChecks: lo que se puede comprobar con código, sin IA.
// 2) applyFixes: aplica las correcciones del modelo revisor, solo si la frase citada existe.
// Todo lo que se corrige o queda pendiente se muestra al médico; nada se esconde.

export const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .toLowerCase().replace(/[«»"“”'’`*_|]/g, " ").replace(/\s+/g, " ").trim();

// Busca la frase tolerando acentos, mayúsculas, espacios y formato Markdown.
export function findLoose(haystack, needle) {
  const n = norm(needle); if (n.length < 6) return -1;
  // mapa de posiciones del texto normalizado al original
  const map = []; let out = "";
  const src = String(haystack);
  for (let i = 0; i < src.length; i++) {
    const c = norm(src[i]) || (/\s|[«»"“”'’`*_|]/.test(src[i]) ? " " : "");
    if (!c) continue;
    if (c === " " && out.endsWith(" ")) continue;
    for (const ch of c) { out += ch; map.push(i); }
  }
  const k = out.indexOf(n);
  if (k < 0) return -1;
  return { start: map[k], end: map[k + n.length - 1] + 1 };
}

export function codeChecks(analysis, { caseText = "", articles = [] } = {}) {
  const issues = [];
  const caseN = norm(caseText);
  const tiers = new Map(articles.map(a => [a.pmid, a.ntier || ""]));

  for (const line of analysis.split("\n")) {
    // "Descartado: X — «texto del caso»": el texto debe existir en el caso.
    const bare = line.replace(/[*_#>|-]/g, " ").replace(/\s+/g, " ").trim();
    const isHeader = /^descartad[oa]s?\s*:?$/i.test(bare) || /\bning[uú]n[oa]?\b.*descart|descart.*\bning[uú]n[oa]?\b/i.test(bare);
    if (/descartad/i.test(line) && !isHeader && /^descartad/i.test(bare)) {
      const quotes = [...line.matchAll(/[«"“]([^»"”]{4,})[»"”]/g)].map(m => m[1]);
      if (!quotes.length) {
        issues.push({ tipo: "descartado_sin_dato", cita: line.replace(/^[-*\s]+/, "").slice(0, 160),
          explicacion: "Se descarta una entidad sin citar el dato del caso que la descarta." });
      }
      for (const q of quotes) {
        if (!caseN.includes(norm(q))) issues.push({ tipo: "dato_inventado", cita: q,
          explicacion: "La frase citada como dato del caso no aparece en el caso." });
      }
    }
    // N0 atribuido a un artículo que la página no clasificó como guía.
    if (/\bN0\b/.test(line)) {
      for (const m of line.matchAll(/PMID\s*:?\s*(\d{5,9})/gi)) {
        const t = tiers.get(m[1]);
        if (t && t !== "N0") issues.push({ tipo: "nivel_inflado", cita: line.replace(/^[-*\s]+/, "").slice(0, 160),
          explicacion: `Se presenta como N0 (estándar de guía) un artículo que la página clasificó como ${t}.` });
      }
    }
  }
  return issues;
}

// fixes: [{cita, reemplazo, tipo, explicacion}] → aplica las que encuentra.
export function applyFixes(text, fixes) {
  let out = text; const applied = [], notFound = [];
  for (const f of fixes) {
    if (!f || !f.cita) continue;
    const pos = findLoose(out, f.cita);
    if (pos === -1) { notFound.push(f); continue; }
    const rep = (f.reemplazo || "").trim();
    out = out.slice(0, pos.start) + (rep ? `⟦FIX⟧${rep}⟦/FIX⟧` : "⟦DEL⟧") + out.slice(pos.end);
    applied.push(f);
  }
  return { text: out, applied, notFound };
}
