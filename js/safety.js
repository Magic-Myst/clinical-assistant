// Correcciones de seguridad que hace la página por código, después del consejo de revisión.
// No dependen de votos ni de modelos: se aplican siempre y quedan registradas para el médico.
//   1. Lo no reportado es desconocido, no ausente ("sin fiebre" sin dato → "fiebre no reportada").
//   2. Cetoacidosis no se descarta sin pH, bicarbonato y cetonas en sangre.
//   3. Sin esquema oncológico antes de la confirmación histológica.
//   4. Una prueba de imagen negativa no descarta una neoplasia: ruta de persistencia de la sospecha.
//   5. Diferencial sin porcentajes inventados: probabilidad relativa; confianza global en tres ejes.

const fold = t => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// ¿La línea está en un bloque "Descartados" (encabezado propio) o es ella misma un descarte?
const inDiscard = (lines, i) => {
  if (/^\s*[-*•]?\s*(?:\*\*)?descartad/i.test(lines[i])) return true;
  for (let k = i - 1; k >= Math.max(0, i - 12); k--) { const l = lines[k].trim(); if (/^#{1,3}\s*\d/.test(l)) return false; if (/^(?:\*\*)?descartad[oa]s?(?:\*\*)?\s*:?\s*$/i.test(l)) return true; }
  return false;
};
const sectionOf = (lines, i) => { for (let k = i; k >= 0; k--) { const h = lines[k].match(/^#{1,3}\s*(\d+)\b/); if (h) return +h[1]; } return 0; };

// Hallazgos que suelen "negarse" sin dato. [patrón en el análisis, raíz a buscar en el caso, femenino]
const NEG_TERMS = [
  ["fiebre", /fiebre|febril|temperatura|°c/, true], ["leucocitosis", /leucocit|biometria|\bbh\b/, true], ["deshidratación", /deshidrat|mucosas|turgencia|ortostat/, true],
  ["ictericia(?: marcada| clínica)?", /icteric|ictericia/, true], ["taquicardia", /taquicard|\bfc\b|frecuencia cardiaca|lpm/, true],
  ["hipotensión", /hipotens|\bta\b|presion arterial|tension arterial|mm ?hg/, true], ["ascitis", /ascitis/, true], ["masa palpable", /masa|palpa/, true],
  ["vómito", /vomit/, false], ["diarrea", /diarrea|evacuaciones/, true], ["sangrado", /sangrad|hemorrag|melena|hematemesis/, false],
  ["encefalopatía", /encefalopat|confus|orientad/, true], ["prurito", /prurito/, false], ["coluria", /coluria|orina oscura/, true],
  ["signos de irritación peritoneal", /peritone|rebote|blumberg/, false], ["datos de choque", /choque|shock/, false],
];
function unknownNotAbsent(lines, caseF, log) {
  return lines.map((line, i) => {
    const sec = sectionOf(lines, i);
    if (sec === 0 || sec >= 8) return line;
    let l = line;
    for (const [term, root, fem] of NEG_TERMS) {
      if (root.test(caseF)) continue;
      const re = new RegExp(`\\b(sin|no hay|niega|ausencia de|ausente(?:s)? de|sin datos de|sin evidencia de)\\s+(${term})\\b`, "gi");
      l = l.replace(re, (all, _neg, what) => { log.push({ tipo: "desconocido_no_ausente", antes: all, despues: `${what} no reportad${fem ? "a" : "o"}` }); return `${what} no reportad${fem ? "a" : "o"}`; });
      // "sin fiebre ni leucocitosis": el segundo término también
      l = l.replace(new RegExp(`\\bni\\s+(?:datos de\\s+|signos de\\s+)?(${term})\\b`, "gi"), (all, what) => { log.push({ tipo: "desconocido_no_ausente", antes: all, despues: `; ${what} no reportad${fem ? "a" : "o"}` }); return `; ${what} no reportad${fem ? "a" : "o"}`; });
    }
    l = l.replace(/\s+;/g, ";");
    // Un "Descartado" que se apoyaba en un dato no reportado deja de ser descarte.
    if (l !== line && inDiscard(lines, i)) l = /descartad/i.test(l) ? l.replace(/descartad[oa]s?/i, "No descartable aún (faltan datos)") : l.replace(/^(\s*[-*•]?\s*)/, "$1No descartable aún (faltan datos): ");
    return l;
  });
}

function ketoacidosis(lines, caseF, log) {
  const ketoData = /\bph\b|bicarbonato|hco3|hidroxibutirato|cetonas? (?:en )?(?:sangre|sericas?|capilares?)|cetonemia|brecha anionica|anion gap/.test(caseF);
  if (ketoData) return lines;
  return lines.map((line, i) => {
    if (sectionOf(lines, i) === 8 || !/cetoacidosis|\bCAD\b/i.test(line) || (line.match(/\|/g) || []).length >= 3) return line; // las filas de tabla no se tocan
    if (!inDiscard(lines, i) && !/descart|no hay|sin evidencia|excluid|no cumple|no presenta|ausencia/i.test(line)) return line;
    const fixed = /^\s*[-*•]?\s*(?:\*\*)?(?:descartad[oa]s?:?\s*)?(?:la\s+)?cetoacidosis/i.test(line) || inDiscard(lines, i)
      ? line.replace(/^(\s*[-*•]?\s*).*$/, "$1No descartada aún: cetoacidosis diabética. Faltan pH, bicarbonato y cetonas en sangre (β-hidroxibutirato); la cetonuria negativa no basta.")
      : line.replace(/\s*$/, " No se puede descartar cetoacidosis sin pH, bicarbonato y cetonas en sangre.");
    log.push({ tipo: "descarte_sin_dato", antes: line.trim().slice(0, 160), despues: fixed.trim().slice(0, 160) });
    return fixed;
  });
}

const CHEMO = /(quimioterapia(?:\s+(?:con|a base de|tipo))?\s*[\w‑-]*|gemcitabin\w*|nab[‑-]?paclitaxel|paclitaxel|folfirinox|mfolfirinox|capecitabin\w*|oxaliplatin\w*|cisplatin\w*|irinotec\w*|fluorouracil\w*|\b5[‑-]?fu\b)/i;
function noPrematureChemo(lines, caseF, log) {
  if (/biopsia (?:positiva|confirm)|histolog\w* (?:confirm|positiv)|confirmad[oa] por patolog|estadio\s+[iv]+/.test(caseF)) return lines;
  return lines.map((line, i) => {
    const sec = sectionOf(lines, i);
    if (![5, 6, 7].includes(sec) || !CHEMO.test(line)) return line;
    const fixed = line.replace(/[^,;(→\n]*?(?:quimioterapia|gemcitabin|nab[‑-]?paclitaxel|paclitaxel|folfirinox|capecitabin|oxaliplatin|cisplatin|irinotec|fluorouracil|5[‑-]?fu)[^,;)\n]*/i,
      " decisión oncológica en comité multidisciplinario tras confirmación histológica y estadificación");
    if (fixed === line) return line;
    log.push({ tipo: "oncologia_prematura", antes: line.trim().slice(0, 160), despues: fixed.trim().slice(0, 160) });
    return fixed;
  });
}

const MALIGNANT = /c[aá]ncer|adenocarcinoma|carcinoma|neoplasia|tumor|colangiocarcinoma|linfoma|malign/i;
function persistence(lines, log) {
  const s3 = lines.findIndex(l => /^#{1,3}\s*3\b/.test(l));
  const firstRow = s3 >= 0 ? lines.slice(s3 + 1).find(l => (l.match(/\|/g) || []).length >= 3 && !/^\s*\|?\s*:?-{2,}/.test(l) && !/entidad/i.test(l)) || "" : "";
  if (!MALIGNANT.test(firstRow)) return lines;
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    if (sectionOf(lines, i) !== 6) continue;
    const l = lines[i];
    if (!/\bSI\b|\bsi\b/i.test(l) || !/(sin masa|negativ|normal|no muestra|no concluyente|sin lesi[oó]n|no se observa)/i.test(l)) continue;
    if (!/\b(TC|tomograf\w*|imagen|resonancia|RM|RMN|ecograf\w*|ultrason\w*|USG|ecoendoscop\w*)\b/i.test(l)) continue; // solo tras una prueba de imagen
    const near = [l, lines[i + 1] || "", lines[i + 2] || ""].join(" ");
    if (/ecoendoscop|\bUSE\b|\bEUS\b|resonancia|\bRM\b|\bRMN\b|CPRM|colangiorresonancia|MRCP|persist/i.test(near)) continue;
    const indent = (l.match(/^\s*/) || [""])[0] + "   ";
    const add = `${indent}→ Si persiste la sospecha clínica o la colestasis: ecoendoscopia o RM con CPRM antes de descartar (una TC negativa no excluye una lesión pequeña).`;
    out.push(add); log.push({ tipo: "persistencia", antes: l.trim().slice(0, 160), despues: add.trim() });
  }
  return out;
}

// Diferencial: se quitan los porcentajes del modelo y la banda se vuelve probabilidad relativa.
const BAND = /\b(?:muy\s+)?(?:alta|moderada|baja)(?:\s*[‐‑–—-]\s*(?:alta|moderada|baja))?\b(?:\s*[\[(][^\])\n]*[\])])?(?:\s*[–—-]\s*(?=[a-z]))?/i;
const RANK = b => /muy\s+baja/i.test(b) ? 0 : /^baja/i.test(b) ? 1 : /moderada/i.test(b) ? 2 : /alta/i.test(b) ? 3 : -1;
function relativeProbability(lines, log) {
  const s3 = lines.findIndex(l => /^#{1,3}\s*3\b/.test(l)); if (s3 < 0) return lines;
  let end = lines.findIndex((l, k) => k > s3 && /^#{1,3}\s*\d/.test(l)); if (end < 0) end = lines.length;
  const rows = [];
  for (let k = s3 + 1; k < end; k++) {
    const l = lines[k]; if ((l.match(/\|/g) || []).length < 3 || /^\s*\|?\s*:?-{2,}/.test(l)) continue;
    const cells = l.split("|"); const idx = cells.findIndex((c, j) => j > 1 && BAND.test(c));
    if (idx > -1) rows.push({ k, cells, idx, r: RANK(cells[idx].match(BAND)[0].trim()) });
  }
  if (!rows.length) return lines;
  const top = Math.max(...rows.map(x => x.r));
  const out = lines.slice();
  rows.forEach((x, n) => {
    const label = x.r === top ? (n === rows.findIndex(y => y.r === top) ? "Más probable" : "Igual de probable que la primera") : x.r === top - 1 ? "Posible" : "Menos probable";
    const before = x.cells[x.idx];
    const after = before.replace(BAND, label + " ").replace(/\s*\(?\s*~?\s*[≥>≤<]?\s*\d{1,3}\s*(?:[‐‑–—-]\s*\d{1,3}\s*)?%\s*\)?/g, "").replace(/\s{2,}/g, " ");
    if (after !== before) { x.cells[x.idx] = after; out[x.k] = x.cells.join("|"); log.push({ tipo: "sin_porcentaje", antes: before.trim(), despues: after.trim() }); }
  });
  // Encabezado de la columna
  for (let k = s3 + 1; k < end; k++) if (/\|\s*Confianza\s*\|/i.test(out[k])) out[k] = out[k].replace(/\|\s*Confianza\s*\|/i, "| Probabilidad relativa |");
  return out;
}

// Confianza global en tres ejes, calculados por la página.
function threeAxes(lines, { alert, missing }, log) {
  const s9 = lines.findIndex(l => /^#{1,3}\s*9\b/.test(l)); if (s9 < 0) return lines;
  const k = lines.findIndex((l, j) => j > s9 && /Confianza|Cambiar[ií]a si/i.test(l)); if (k < 0) return lines;
  const old = lines[k];
  const cambia = (old.match(/Cambiar[ií]a si\s*:?\s*([^|]+)/i) || [, ""])[1].replace(/\*\*/g, "").trim();
  const base = (old.match(/Base\s*:?\s*([^|]+)/i) || [, ""])[1].replace(/\*\*/g, "").trim();
  const line = `Necesidad de investigar: ${alert ? "Alta" : "Media"} | Confirmación diagnóstica: Indeterminada (pruebas discriminantes pendientes) | Suficiencia de datos: ${missing ? `Incompleta (${missing} ${missing === 1 ? "dato crítico falta" : "datos críticos faltan"})` : "Parcial"}${cambia ? ` | Cambiaría si: ${cambia}` : ""}${base ? ` | Base: ${base}` : ""}`;
  const out = lines.slice(); out[k] = line; log.push({ tipo: "tres_ejes", antes: old.trim().slice(0, 160), despues: line.slice(0, 160) });
  return out;
}

// Citas sin número ("PMID N1", "(cita de referencia)"): no son citas; se dice que no hay cita verificable.
function emptyCites(lines, log) {
  return lines.map(l => {
    const f = l.replace(/\(\s*PMID\s*(?:N[0-3])?\s*\)|\bPMID\s+N[0-3]\b(?!\s*:?\s*\d)/g, "(sin cita verificable)").replace(/\s*\((?:cita de referencia|referencia|ver referencia)\)/gi, "");
    if (f !== l) log.push({ tipo: "cita_vacia", antes: l.trim().slice(0, 160), despues: f.trim().slice(0, 160) });
    return f;
  });
}

export function safetyFixes(analysis, { caseText = "", alert = false, missing = 0 } = {}) {
  const caseF = fold(caseText); const log = [];
  let lines = emptyCites(String(analysis).split("\n"), log);
  lines = unknownNotAbsent(lines, caseF, log);
  lines = ketoacidosis(lines, caseF, log);
  lines = noPrematureChemo(lines, caseF, log);
  lines = persistence(lines, log);
  lines = relativeProbability(lines, log);
  lines = threeAxes(lines, { alert, missing }, log);
  return { text: lines.join("\n"), log };
}
