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
  const issues = [...numberGate(analysis, articles, caseText)];
  const caseN = norm(caseText);
  const tiers = new Map(articles.map(a => [a.pmid, a.ntier || ""]));
  issues.push(...renalCheck(analysis, caseText));

  for (const line of analysis.split("\n")) {
    // "Descartado: X — «texto del caso»": el texto debe existir en el caso.
    const bare = line.replace(/[*_#>|-]/g, " ").replace(/\s+/g, " ").trim();
    const isHeader = /^descartad[oa]s?\s*:?$/i.test(bare) || /\bning[uú]n[oa]?\b.*descart|descart.*\bning[uú]n[oa]?\b/i.test(bare);
    if (/descartad/i.test(line) && !isHeader && /^descartad/i.test(bare)) {
      const quotes = [...line.matchAll(/[«"“]([^»"”]{4,})[»"”]/g)].map(m => m[1]);
      if (!quotes.length) {
        issues.push({ tipo: "descartado_sin_dato", cita: clip(line.replace(/^[-*\s]+/, ""), 160),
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
        if (t && t !== "N0") issues.push({ tipo: "nivel_inflado", cita: clip(line.replace(/^[-*\s]+/, ""), 160),
          explicacion: `Se presenta como N0 (estándar de guía) un artículo que la página clasificó como ${t}.` });
      }
    }
  }
  issues.push(...calibrationCheck(analysis, tiers));
  return issues;
}

// Calibración (regla CALIBRATE del skill): en el diferencial, hipótesis que compiten no pueden sumar más de 100%,
// y una confianza "Alta" no puede descansar solo en evidencia N2/N3.
export function calibrationCheck(analysis, tiers = new Map()) {
  const issues = [];
  const m = analysis.match(/^#{1,3}\s*3\b[^\n]*\n([\s\S]*?)(?=^#{1,3}\s*\d|$(?![\s\S]))/m);
  const sec = m ? m[1] : "";
  const rows = sec.split("\n").filter(l => (l.match(/\|/g) || []).length >= 3 && !/^\s*\|?\s*-{2,}/.test(l));
  const lows = [];
  for (const r of rows) {
    const pm = r.match(/(?:≥|>=|>)\s*(\d{1,3})\s*%|(\d{1,3})\s*[-‐‑–—]\s*\d{1,3}\s*%/);
    if (pm) lows.push({ low: +(pm[1] || pm[2]), cita: pm[0], row: r });
    // "Alta" sostenida solo por evidencia de bajo nivel
    if (/\bAlta\b/i.test(r)) {
      const ids = [...r.matchAll(/(?:PMID\s*:?\s*)?\b(\d{7,9})\b/g)].map(x => x[1]).filter(id => tiers.has(id));
      const strong = ids.some(id => /N0|N1/.test(tiers.get(id))) || /\bN0\b|\bN1\b/.test(r) && !ids.length;
      if (!strong && (ids.length || /\bN[23]\b/.test(r))) issues.push({ tipo: "calibracion", cita: (r.match(/Confianza[^|]*Alta[^|]*/i) || r.match(/\bAlta\b[^|]*/i))[0].trim().slice(0, 120).replace(/\s\S*$/, ""),
        explicacion: "Confianza alta apoyada solo en evidencia de bajo nivel (N2/N3): la confianza no puede superar la certeza de la evidencia.", reemplazo: "" });
    }
  }
  // "Alta" en el diferencial: cada entidad tiene su prueba discriminante pendiente, así que no hay confirmación.
  for (const r of rows) if (/\|\s*(?:\*\*)?Alta\b/i.test(r) || /Confianza[^|]*\bAlta\b/i.test(r)) {
    const hit = r.match(/\bAlta\b[^|]*/i);
    if (hit && !issues.some(i => i.cita === hit[0].trim())) issues.push({ tipo: "calibracion", cita: hit[0].trim(), reemplazo: "",
      explicacion: "«Alta» (≥85 %) en el diferencial exige una prueba confirmatoria; aquí la prueba discriminante sigue pendiente." });
  }
  // El orden del diferencial y su confianza deben coincidir: la primera hipótesis no puede ser la menos probable.
  const BAND = [[/muy baja/i, 0], [/\bbaja\b/i, 1], [/moderada/i, 2], [/\balta\b/i, 3]];
  const band = r => { for (const [re, v] of BAND) if (re.test(r)) return v; return -1; };
  const bands = rows.map(r => ({ r, b: band(r.split("|").slice(-4).join("|")) })).filter(x => x.b >= 0);
  if (bands.length >= 2 && bands.slice(1).some(x => x.b > bands[0].b)) {
    const first = bands[0].r.split("|").map(c => c.trim()).filter(Boolean)[0] || "";
    const hit = bands[0].r.match(/Muy baja[^|]*|\bBaja\b[^|]*|Moderada[^|]*/i);
    if (hit) issues.push({ tipo: "calibracion", cita: hit[0].trim(), reemplazo: "",
      explicacion: `«${first}» encabeza el diferencial y guía el plan, pero tiene menor confianza que hipótesis de más abajo. La confianza de un diagnóstico es su probabilidad clínica según el cuadro; el nivel de la evidencia limita la fuerza de las recomendaciones, no esa probabilidad.` });
  }
  const total = lows.reduce((t, x) => t + x.low, 0);
  if (lows.length >= 2 && total > 105) {
    const top = lows.sort((a, b) => b.low - a.low)[0];
    issues.push({ tipo: "calibracion", cita: top.cita,
      explicacion: `Las probabilidades mínimas del diagnóstico diferencial suman ${total}%: hipótesis que compiten no pueden pasar de 100% (salvo que se diga que coexisten).` });
  }
  return issues;
}


// fixes: [{cita, reemplazo, tipo, explicacion}] → aplica las que encuentra.
// Recorta una frase citada sin partir una palabra ni un número (una cita cortada a la mitad deja basura al corregirla).
function clip(s, n) { s = String(s); if (s.length <= n) return s; const c = s.slice(0, n); const sp = c.search(/\s\S*$/); return sp > n * 0.6 ? c.slice(0, sp) : c; }

export function applyFixes(text, fixes) {
  let out = text; const applied = [], notFound = [];
  for (const f of fixes) {
    if (!f || !f.cita) continue;
    const pos = findLoose(out, f.cita);
    if (pos === -1) { notFound.push(f); continue; }
    const rep = (f.reemplazo || "").trim();
    let after = out.slice(pos.end);
    if (/\w$/.test(f.cita.trim()) && /^\w/.test(after)) {
      after = after.replace(/^\w+/, "");
      const close = (after.match(/^[\])}.,;:]+/) || [""])[0];
      if (close && rep.endsWith(close)) after = after.slice(close.length);
    }
    // Si el reemplazo ya incluye el texto que sigue a la cita, no se repite ("…diagnóstico. para avanzar en el diagnóstico.")
    for (let k = Math.min(rep.length, after.length, 200); k >= 6; k--) {
      const tail = norm(rep.slice(rep.length - k)), head = norm(after.slice(0, k));
      if (tail && tail === head) { after = after.slice(k); break; }
    }
    // Si el reemplazo es la línea completa (p. ej. una fila de tabla), el resto de la línea original ya viene dentro: se quita.
    const eol = after.indexOf("\n"), rest = eol === -1 ? after : after.slice(0, eol);
    const fullRow = /^\s*\|/.test(rep) && /\|\s*$/.test(rep) && (rep.match(/\|/g) || []).length >= 3;
    if (rest.trim() && (fullRow || (rest.trim().length >= 8 && rep.includes("|") && norm(rep).includes(norm(rest).slice(0, Math.min(40, norm(rest).length)))))) after = eol === -1 ? "" : after.slice(eol);
    // Si la cita empezó después del "|" inicial de la fila, ese "|" ya está en el texto: no se repite.
    let start = pos.start;
    if (fullRow) { const lineStart = out.lastIndexOf("\n", start - 1) + 1; if (/^\s*\|?\s*$/.test(out.slice(lineStart, start))) start = lineStart; }
    // En una fila de tabla la marca va dentro de la primera celda, para no romper la tabla.
    const marked = !rep ? "⟦DEL⟧" : (rep.match(/\|/g) || []).length >= 3 ? rep.replace(/^(\s*\|?\s*)([^|]+)/, "$1⟦FIX⟧$2⟦/FIX⟧") : `⟦FIX⟧${rep}⟦/FIX⟧`;
    out = out.slice(0, typeof start === "number" ? start : pos.start) + marked + after;
    applied.push(f);
  }
  return { text: out, applied, notFound };
}

// Cifras estadísticas atribuidas a un artículo: deben aparecer en su resumen (regla 3.1c del skill).
// Solo se revisan números con contexto estadístico (%, HR, OR, RR, AUC, NNT, IC, sensibilidad…),
// para no confundirlos con los valores del paciente.
const STAT = /(\d+(?:[.,]\d+)?)\s*%|\b(?:HR|OR|RR|AUC|NNT|NNH|IC|CI|sensibilidad|especificidad|reducci[oó]n|riesgo relativo|hazard ratio)\b[^\d\n]{0,15}(\d+(?:[.,]\d+)?)/gi;
// Bandas de confianza ("Moderada (60‑85 %)", "Alta [≥85 %]", "Baja‑moderada 30–70%"): son juicio del análisis, no cifras del artículo.
const BAND_RE = /\b(?:muy\s+)?(?:alta|moderada|baja)(?:\s*[‐‑–—-]\s*(?:alta|moderada|baja))?\b\s*[\[(]?\s*[~≈≥>≤<]?\s*\d{1,3}\s*%?\s*(?:[‐‑–—-]\s*\d{1,3}\s*%?)?\s*[\])]?/gi;
export function numberGate(analysis, articles = [], caseText = "") {
  const byId = new Map(articles.map(a => [a.pmid, (a.title + " " + a.abstract).replace(/(\d),(\d{3})\b/g, "$1$2")]));
  const caseNums = (String(caseText).match(/\d+(?:[.,]\d+)?/g) || []).map(x => parseFloat(x.replace(",", ".")));
  const issues = [];
  for (const raw0 of analysis.split("\n")) {
    const raw = raw0.replace(BAND_RE, " ");
    const ids = [...raw.matchAll(/PMID\s*:?\s*(\d{5,9})/gi)].map(m => m[1]).filter(id => byId.has(id));
    if (!ids.length) continue;
    const src = ids.map(id => byId.get(id)).join(" ");
    const srcNums = (src.match(/\d+(?:[.,]\d+)?/g) || []).map(x => parseFloat(x.replace(",", ".")));
    for (const m of raw.matchAll(STAT)) {
      const v = parseFloat((m[1] || m[2]).replace(",", "."));
      if (!Number.isFinite(v) || v === 0) continue;
      const found = srcNums.some(x => Math.abs(x - v) < 0.051 || Math.abs(x * 100 - v) < 0.6 || Math.abs(x - v * 100) < 0.6)
        || caseNums.some(x => Math.abs(x - v) < 0.051); // un valor del propio paciente no se atribuye al artículo
      if (!found) issues.push({ tipo: "cita_desviada", cita: clip(raw0.replace(/^[-*\s]+/, ""), 200),
        explicacion: `La cifra ${m[1] || m[2]} no aparece en el resumen de PMID ${ids.join(", ")}.` });
    }
  }
  // una sola entrada por línea
  return issues.filter((x, i, arr) => arr.findIndex(y => y.cita === x.cita) === i);
}

// Toda frase entre «» que se presente como copia de la fuente debe existir en la fuente.
export function quoteGate(md, sourceText) {
  const issues = [];
  for (const m of md.matchAll(/«([^»]{8,})»/g)) {
    if (findLoose(sourceText, m[1]) === -1) issues.push({ tipo: "frase_no_textual", cita: clip(m[1], 200), explicacion: "Se presenta como frase del resumen, pero no aparece en él." });
  }
  return issues;
}
// Cifras con contexto estadístico que no aparecen en la fuente (para textos sobre un solo artículo).
export function statGate(md, sourceText) {
  const src = String(sourceText).replace(/(\d),(\d{3})\b/g, "$1$2");
  const nums = (src.match(/\d+(?:[.,]\d+)?/g) || []).map(x => parseFloat(x.replace(",", ".")));
  const issues = [];
  for (const line of md.split("\n")) {
    for (const m of line.matchAll(STAT)) {
      const v = parseFloat((m[1] || m[2]).replace(",", "."));
      if (!Number.isFinite(v) || v === 0) continue;
      if (!nums.some(x => Math.abs(x - v) < 0.051 || Math.abs(x * 100 - v) < 0.6 || Math.abs(x - v * 100) < 0.6))
        issues.push({ tipo: "cita_desviada", cita: clip(line.replace(/^[-*|\s]+/, ""), 200), explicacion: `La cifra ${m[1] || m[2]} no aparece en el resumen del artículo.` });
    }
  }
  return issues.filter((x, i, arr) => arr.findIndex(y => y.cita === x.cita) === i);
}

// "Dato inventado" solo aplica a hechos del paciente. En el diagnóstico diferencial (## 3), el plan (## 6), las alarmas
// a vigilar (## 7) y los datos que faltan (## 8) lo que aparece son hipótesis y pruebas propuestas: eso es razonamiento, no un dato del paciente.
// En la auditoría del marco (## 2) solo cuenta si la cita trae un número o afirma un hallazgo.
const ASSERTS = /\b(presenta|present[oó]|tiene|ten[ií]a|refiere|report[oó]|reporta|mostr[oó]|muestra|se encontr[oó]|con antecedente|antecedente de|normal|elevad|disminuid|positiv|negativ|confirmad|document|diagnosticad[oa]|cursa con|evidencia de)/i;
export function isPatientClaim(p, analysis = "") {
  if (!p || !/dato_inventado|dato que no/i.test(p.tipo || "")) return true;
  const pos = analysis ? findLoose(analysis, p.cita) : -1;
  if (pos === -1) return true;
  const before = analysis.slice(0, pos.start);
  const heads = [...before.matchAll(/^#{1,3}\s*(\d+)\b/gm)];
  const sec = heads.length ? +heads[heads.length - 1][1] : 0;
  if ([6, 7, 8].includes(sec)) return false; // plan, alarmas a vigilar y datos que faltan: no son hechos del paciente
  const claimLike = /\d/.test(p.cita) || ASSERTS.test(p.cita);
  if (sec === 3) {
    // En la tabla del diferencial: la entidad (1.ª columna) y la prueba discriminante (4.ª) son propuestas;
    // "A favor" y "En contra" son datos del paciente y sí se revisan.
    const lineStart = before.lastIndexOf("\n") + 1, lineEnd = analysis.indexOf("\n", pos.start);
    const line = analysis.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
    if (line.includes("|")) {
      const cells = line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|");
      let acc = lineStart + (line.match(/^\s*\|/) || [""])[0].length, col = -1;
      for (let i = 0; i < cells.length; i++) { if (pos.start >= acc && pos.start <= acc + cells[i].length) { col = i; break; } acc += cells[i].length + 1; }
      return !(col === 0 || col === 3);
    }
    return claimLike;
  }
  if (sec === 2) return claimLike;
  return true;
}

// Candado de dosis y metas numéricas (regla del skill: "look up, don't guess").
// En junta, plan y curso esperado, toda dosis o meta con número que no tenga cita (PMID / ficha) ni marca de
// verificación recibe "(verificar en guía/IPP)". Se respetan los datos que ya venían en el caso.
const DOSE = /\b(?:\d{1,3}(?:[ ,]\d{3})+|\d+(?:[.,]\d+)?)\s*(?:mg|mcg|µg|g|UI|U|unidades)(?!\s*\/\s*(?:dL|L|mL)\b)(?:\s*\/\s*(?:kg|d[ií]a|h))?(?:\s*(?:c\/\s*\d+\s*h|cada\s+\d+\s*h(?:oras)?|al\s+d[ií]a|\/d[ií]a|diarios?))?\b/gi;
const TARGET = /\b\d+(?:[.,]\d+)?\s*[‐‑‒–—-]\s*\d+(?:[.,]\d+)?\s*(?:mg\/dL|mmol\/L|mmHg|%|mL(?:\/(?:d[ií]a|h|kg))?)(?:\s*\((?!verificar)[^)]{0,30}\))?/gi;
// Umbral con comparador ("< 180 mg/dL", "≥ 1.2 g/kg/día"): solo en líneas de metas, objetivos o umbrales de acción.
const COMP = /[<>≤≥]\s*\d+(?:[.,]\d+)?\s*(?:mg\/dL|mmol\/L|mmHg|%|g\/kg(?:\/d[ií]a)?|kcal\/kg(?:\/d[ií]a)?)/gi;
const TARGET_LINE = /\b(metas?|objetivos?|mantener|umbral(?:es)?|rango|alarma|si\s+\w+\s*[<>≤≥])|→|->|prote[ií]na|kcal/i;
export function doseLock(analysis, caseText = "") {
  const out = []; const locked = [];
  const caseF = String(caseText).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ");
  let sec = 0, targets = false;
  for (const line of String(analysis).split("\n")) {
    const h = line.match(/^#{1,3}\s*(\d+)\b/); if (h) { sec = +h[1]; targets = false; }
    // Subtítulo "Metas" o "Monitoreo y umbrales": sus renglones son metas aunque no lo repitan.
    if (/^\s*(?:\*\*)?\s*(metas?|objetivos?|monitoreo(?: y umbrales)?(?: de acci[oó]n)?|umbrales)\b[^.\n]{0,40}$/i.test(line)) targets = true;
    else if (/^\s*(?:\*\*)?[A-ZÁÉÍÓÚ][^\d|→]{2,40}(?:\*\*)?:?\s*$/.test(line) && !/metas?|umbral|monitoreo/i.test(line)) targets = false;
    if (![5, 6, 7].includes(sec)) { out.push(line); continue; }
    // Basura de correcciones encimadas: "850 mg c/12 h (verificar en guía/IPP) mg c/12 h" → una sola vez.
    let l = line.replace(/(\d+(?:[.,]\d+)?\s*(mg|U|UI|mcg|g)\b(?:\s*c\/\s*\d+\s*h)?)\s*\(verificar en gu[ií]a\/IPP\)\s*\2\b(?:\s*c\/\s*\d+\s*h)?/gi, "$1 (verificar en guía/IPP)");
    const cleaned = l;
    const marks = [];
    const res = [TARGET, DOSE, ...(targets || TARGET_LINE.test(line) ? [COMP] : [])];
    for (const re of res) for (const m of cleaned.matchAll(re)) {
      // Exenta solo si esa cifra ya trae su marca o su cita inmediatamente después (no por estar en la misma línea).
      if (/^[^;,\n]{0,12}?(?:\(verificar en gu[ií]a|\[?PMID|\(ficha)/i.test(cleaned.slice(m.index + m[0].length, m.index + m[0].length + 60))) continue;
      const ctx = cleaned.slice(Math.max(0, m.index - 40), m.index).toLowerCase();
      if (re === DOSE && !/(iniciar|inicio|dosis|reducir|reduce|aumentar|subir|bajar|ajustar|administrar|añadir|agregar|aplicar|usar|indicar|dar|a\s*$|con\s*$|insulina|metformina|lispro|aspart|glulisina|glargina|detemir|degludec|nph|regular|\w+(ina|ida|ol|an|il|ona|ato)\s*$)/i.test(ctx)) continue;
      // Dato del propio caso: la misma cifra con su unidad ya está en el caso (850 mg no cubre 50 mg),
      // y en una dosis, además, sin verbo de cambio (reducir a 500 mg es una indicación nueva).
      const num = m[0].match(/\d+(?:[.,]\d+)?/)[0], unit = (m[0].slice(m[0].indexOf(num) + num.length).trim().match(/^[a-zµ%]+/i) || [""])[0].toLowerCase();
      const inCase = new RegExp(`(?:^|[^0-9.,])${num.replace(".", "\\.")}\\s*${unit}`).test(caseF);
      const change = /(reducir|reduce|aumentar|subir|bajar|ajustar|iniciar|cambiar)\b[^.;]*$/i.test(ctx);
      if (inCase && !change) continue;
      marks.push({ start: m.index, end: m.index + m[0].length, txt: m[0], dose: re === DOSE });
    }
    // Dosis de un fármaco sin respaldo: se retira la cifra. Meta o umbral: se conserva con la marca de verificar.
    for (const mk of marks.sort((a, b) => b.end - a.end).filter((x, i, arr) => arr.findIndex(y => y.end === x.end) === i)) {
      l = mk.dose ? l.slice(0, mk.start) + "dosis por definir según guía/IPP" + l.slice(mk.end) : l.slice(0, mk.end) + " (verificar en guía/IPP)" + l.slice(mk.end);
      locked.push(mk.dose ? `${mk.txt} (retirada)` : mk.txt);
    }
    out.push(l);
  }
  return { text: out.join("\n"), locked };
}

// Función renal: el análisis no puede alegar insuficiencia renal si la TFGe calculada por la página es ≥60
// (sin albuminuria ni lesión aguda mencionadas en el caso).
export function renalCheck(analysis, caseText = "") {
  const g = String(caseText).match(/TFGe[^=\n]*=\s*(\d+(?:[.,]\d+)?)/i);
  if (!g || +g[1].replace(",", ".") < 60 || /albuminuria|proteinuria|lesi[oó]n renal aguda|\bLRA\b|\bIRA\b/i.test(caseText)) return [];
  const out = [];
  const RE = /[^.;\n|]*\b(insuficiencia renal|falla renal|daño renal|renal (?:marginal|limítrofe|disminuida|comprometida)|funci[oó]n renal (?:disminuida|reducida|comprometida|limítrofe|marginal))\b[^.;\n|]*/gi;
  for (const line of analysis.split("\n")) {
    if (/\b(sin|no hay|descarta|conservada|normal)\b[^.;]{0,30}(insuficiencia|falla|daño|funci[oó]n) renal/i.test(line)) continue;
    for (const m of line.matchAll(RE)) out.push({ tipo: "contradice_calculo", cita: clip(m[0].replace(/^[-*\s]+/, "").trim(), 160),
      explicacion: `La TFGe calculada por la página es ${g[1]} mL/min/1.73 m² (≥60) y el caso no menciona albuminuria ni lesión aguda: no hay insuficiencia renal que justifique esta frase.` });
  }
  return out.slice(0, 3);
}

// ¿La objeción "X no aparece en el resumen" es falsa? Se comprueba por código antes de que llegue a la réplica.
// Falsa si X (o su equivalente en inglés) sí está en el resumen del artículo citado en esa línea, o si X es un dato
// del propio paciente (los datos del caso no se atribuyen al artículo). Devuelve el motivo o "".
const ES_EN = { sensibilidad: "sensitiv", especificidad: "specific", diabetes: "diabet", creatinina: "creatinin", bilirrubina: "bilirubin",
  cancer: "cancer", pancreas: "pancrea", pancreatico: "pancrea", elastografia: "elastograph", colangiopancreatografia: "cholangiopancreat",
  resonancia: "magnetic resonance", tomografia: "tomograph", insulina: "insulin", glucosa: "glucose", hemoglobina: "hemoglobin",
  mortalidad: "mortalit", riesgo: "risk", "perdida de peso": "weight loss", peso: "weight", edad: "age", elastasa: "elastase",
  fosfatasa: "phosphatase", ictericia: "jaundice", colestasis: "cholesta", metformina: "metformin", sulfonilurea: "sulfonylurea",
  hipoglucemia: "hypoglyc", tabaquismo: "smok", lipasa: "lipase", tc: "computed tomography", "reciente inicio": "new-onset" };
const foldTxt = t => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export function refutedCiteClaim(p, analysis, articles = [], caseText = "") {
  if (!p || !/cita_desviada|frase_no_textual/.test(p.tipo || "")) return "";
  const m = String(p.explicacion || "").match(/(?:^|[.;]\s)(?:la|el|las|los)?\s*((?:[^.;]|\d\.\d){2,60}?)\s+no (?:aparece|se menciona|está|se encuentra)/i);
  if (!m) return "";
  let x = foldTxt(m[1]).replace(/^(cifra|dato|valor|termino|palabra|mencion de|referencia a)\s+/, "").trim();
  if (!x || x.length < 2) return "";
  // Dato del paciente: no se le atribuye al artículo.
  const num = x.match(/^\d+(?:[.,]\d+)?$/);
  if (num ? new RegExp(`(?:^|[^0-9.,])${x.replace(".", "\\.")}(?![0-9])`).test(foldTxt(caseText)) : foldTxt(caseText).includes(x))
    return `«${m[1]}» es un dato del caso, no algo atribuido al artículo.`;
  // Artículos citados en la línea de la frase (o en la explicación).
  const line = String(analysis).split("\n").find(l => findLoose(l, p.cita) !== -1) || "";
  const ids = [...new Set([...(line + " " + p.explicacion).matchAll(/PMID\s*:?\s*(\d{5,9})/gi)].map(z => z[1]))];
  const src = foldTxt(articles.filter(a => ids.includes(String(a.pmid))).map(a => a.title + " " + a.abstract).join(" "));
  if (!src) return "";
  if (num) { const v = parseFloat(x.replace(",", ".")); const nums = (src.match(/\d+(?:\.\d+)?/g) || []).map(Number);
    return nums.some(n => Math.abs(n - v) < 0.051 || Math.abs(n * 100 - v) < 0.6) ? `la cifra ${m[1]} sí está en el resumen (PMID ${ids.join(", ")}).` : ""; }
  const keys = Object.keys(ES_EN).filter(k => x.includes(k)).map(k => ES_EN[k]);
  if (keys.length && keys.every(k => src.includes(k))) return `el resumen (PMID ${ids.join(", ")}) sí trata «${m[1]}».`;
  if (src.includes(x)) return `el resumen (PMID ${ids.join(", ")}) sí menciona «${m[1]}».`;
  return "";
}

// Una corrección por cita dudosa solo puede quitar la cita, el nivel o la cifra atribuida; nunca contenido clínico.
const CITE_ONLY = /^(pmid|n[0-3]|sens|esp|sensibilidad|especificidad|ic|ci|or|rr|hr|auc|nnt|vpp|vpn)$/;
export function removesClinicalContent(cita, reemplazo) {
  const words = t => foldTxt(t).replace(/\[?pmid\s*:?\s*\d+\]?/g, " ").split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !/^\d/.test(w) && !CITE_ONLY.test(w));
  const after = new Set(words(reemplazo));
  return words(cita).filter(w => !after.has(w));
}

// Bandas a partir de una probabilidad (%). Mientras la prueba discriminante esté pendiente, el tope es 84 %.
export function bandOf(pct) { return pct >= 85 ? "Alta" : pct >= 60 ? "Moderada" : pct >= 30 ? "Baja" : "Muy baja"; }

// Aplica probabilidades validadas al diferencial (sección 3) y a la confianza global (sección 9).
// probs: [{entidad, pct, coexiste}]. Devuelve { text, changed } o null si no se pudo aplicar con seguridad.
export function applyCalibration(analysis, probs) {
  const m = analysis.match(/^#{1,3}\s*3\b[^\n]*\n([\s\S]*?)(?=^#{1,3}\s*\d|$(?![\s\S]))/m);
  if (!m || !Array.isArray(probs) || !probs.length) return null;
  const list = probs.filter(p => p && p.entidad && Number.isFinite(+p.pct)).map(p => ({ ...p, pct: Math.max(1, Math.min(84, Math.round(+p.pct))) }));
  const competing = list.filter(p => !p.coexiste);
  const sum = competing.reduce((t, p) => t + p.pct, 0);
  if (sum > 100) for (const p of competing) p.pct = Math.max(1, Math.floor(p.pct * 100 / sum)); // se escala para no pasar de 100 %
  const BANDTXT = /\b(?:muy\s+)?(?:alta|moderada|baja)(?:\s*[‐‑–—-]\s*(?:alta|moderada|baja))?\b\s*(?:[\[(][^\])]*[\])])?/i;
  let changed = 0;
  const sec = m[1].split("\n").map(line => {
    if ((line.match(/\|/g) || []).length < 3 || /^\s*\|?\s*:?-{2,}/.test(line)) return line;
    const cells = line.split("|"); const name = foldTxt(cells.find(c => c.trim()) || "");
    const p = list.find(x => { const e = foldTxt(x.entidad); return name.includes(e.slice(0, 18)) || e.includes(name.trim().slice(0, 18)); });
    if (!p) return line;
    const idx = cells.findIndex((c, i) => i > 1 && BANDTXT.test(c));
    if (idx === -1) return line;
    cells[idx] = cells[idx].replace(BANDTXT, `${bandOf(p.pct)} (~${p.pct} %${p.coexiste ? ", puede coexistir" : ""})`); changed++;
    return cells.join("|");
  }).join("\n");
  if (!changed) return null;
  let text = analysis.replace(m[1], sec);
  const top = Math.max(...list.map(p => p.pct));
  text = text.replace(/(Confianza\s*:?\s*(?:\*\*)?)\s*(?:muy\s+)?(?:alta|moderada|baja)\b[^|\n]*/i, (all, pre) => `${pre.replace(/\s*$/, " ")}${bandOf(top)} `);
  return { text, changed, applied: list };
}
