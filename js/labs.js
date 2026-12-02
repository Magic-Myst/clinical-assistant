// Cálculos verificados a partir del texto del caso (regla del skill: "calcular, no describir").
// Extrae valores de laboratorio escritos en unidades mexicanas y calcula conversiones y
// criterios con código, para que la IA no tenga que hacer aritmética (donde más se equivoca).
// Se envían a la IA como "CÁLCULOS VERIFICADOS". Solo usa el primer valor de cada análisis
// (el actual); los valores previos entre paréntesis se ignoran.

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
function grab(text, names, extra = String.raw`(?:\s+(?:en\s+ayuno|s[eé]rica|s[eé]rico|central|capilar|total|plasm[aá]tica))?`) {
  const re = new RegExp(String.raw`(?:^|[^a-záéíóúñ])(?:${names})${extra}\s*(?:de|=|:)?\s*${NUM}`, "i");
  const m = text.match(re);
  return m ? parseFloat(m[1].replace(",", ".")) : NaN;
}
const r1 = x => Math.round(x * 10) / 10;

export function extractLabs(text) {
  const t = text.replace(/ /g, " ");
  const age = +((t.match(/(?:mujer|hombre|femenin[oa]|masculino|var[oó]n|paciente|edad)\D{0,15}?(\d{1,3})\s*años/i) || t.match(/(\d{1,3})\s*años/i) || [])[1] || NaN);
  const sex = /\b(mujer|femenin[oa]|paciente\s+f\b)/i.test(t) ? "F" : /\b(hombre|masculino|var[oó]n)\b/i.test(t) ? "M" : "";
  return {
    age, sex,
    glu: grab(t, "glucosa|glucemia|glu"),
    na: grab(t, "sodio|na\\+?"),
    k: grab(t, "potasio|k\\+?"),
    cr: grab(t, "creatinina|cr"),
    bun: grab(t, "bun|nitr[oó]geno\\s+ure[ií]co"),
    urea: grab(t, "urea"),
    ast: grab(t, "ast|tgo"),
    alt: grab(t, "alt|tgp"),
    plt: grab(t, "plaquetas|plt"),
    hba1c: grab(t, "hba1c|hemoglobina\\s+glucosilada|a1c"),
    hco3: grab(t, "bicarbonato|hco3-?"),
  };
}

// Devuelve líneas de texto listas para la IA (vacío si no hay nada que calcular).
export function verifiedCalcs(text) {
  const L = extractLabs(text); const out = [];
  const ok = x => Number.isFinite(x) && x > 0;
  let bun = L.bun;
  if (!ok(bun) && ok(L.urea)) bun = L.urea / 2.14;

  if (ok(L.glu)) {
    out.push(`Glucosa ${L.glu} mg/dL = ${r1(L.glu / 18)} mmol/L.`);
    out.push(L.glu >= 600
      ? `Cumple el criterio de glucosa para estado hiperosmolar (≥600 mg/dL); falta confirmar osmolaridad efectiva ≥320.`
      : `NO cumple el criterio de glucosa para estado hiperosmolar hiperglucémico (requiere ≥600 mg/dL = 33.3 mmol/L).`);
    if (ok(L.na)) {
      const eff = 2 * L.na + L.glu / 18;
      out.push(`Osmolaridad efectiva = 2×Na + glucosa/18 = ${r1(eff)} mOsm/kg${eff >= 320 ? " (≥320)" : " (<320)"}.`);
      if (ok(bun)) out.push(`Osmolaridad total = 2×Na + glucosa/18 + BUN/2.8 = ${r1(eff + bun / 2.8)} mOsm/kg.`);
      out.push(`Sodio corregido por glucosa (factor 1.6) = ${r1(L.na + 1.6 * (L.glu - 100) / 100)} mEq/L.`);
    }
  }
  if (ok(L.cr)) {
    out.push(`Creatinina ${L.cr} mg/dL = ${Math.round(L.cr * 88.4)} µmol/L.`);
    if (ok(L.age) && L.sex) {
      const f = L.sex === "F", k = f ? 0.7 : 0.9, a = f ? -0.241 : -0.302, s = L.cr / k;
      const g = 142 * Math.min(s, 1) ** a * Math.max(s, 1) ** -1.2 * 0.9938 ** L.age * (f ? 1.012 : 1);
      out.push(`TFGe CKD-EPI 2021 = ${Math.round(g)} mL/min/1.73 m² (${f ? "mujer" : "hombre"}, ${L.age} años)${g < 30 ? ": metformina contraindicada por debajo de 30 (verificar en IPP)" : g < 45 ? ": revisar dosis de metformina (verificar en IPP)" : ""}.`);
    }
  }
  if (ok(L.age) && ok(L.ast) && ok(L.alt) && ok(L.plt)) {
    const plt = L.plt > 1000 ? L.plt / 1000 : L.plt;
    const f = L.age * L.ast / (plt * Math.sqrt(L.alt)); const low = L.age >= 65 ? 2.0 : 1.3;
    out.push(`FIB-4 = ${Math.round(f * 100) / 100} (${f < low ? "bajo" : f > 2.67 ? "alto" : "indeterminado"}; cortes <${low} / >2.67).`);
  } else if (ok(L.ast) || ok(L.alt)) {
    out.push(`FIB-4 no calculable: faltan ${["edad", "AST", "ALT", "plaquetas"].filter((_, i) => !ok([L.age, L.ast, L.alt, L.plt][i])).join(", ")}.`);
  }
  if (ok(L.hba1c)) out.push(`HbA1c ${L.hba1c}% ≈ glucosa promedio estimada ${Math.round(28.7 * L.hba1c - 46.7)} mg/dL.`);
  if (ok(L.k) && L.k < 3.3) out.push(`Potasio ${L.k} mEq/L (<3.3): no iniciar insulina hasta reponerlo.`);
  return out;
}

export function calcsBlock(text) {
  const c = verifiedCalcs(text);
  return c.length ? "CÁLCULOS VERIFICADOS POR LA PÁGINA (correctos; úsalos tal cual y no los contradigas):\n- " + c.join("\n- ") : "";
}

// Probabilidad post-prueba (sección 3.5 del skill). Entradas en porcentaje.
export function bayes(prePct, sensPct, espPct) {
  const p = prePct / 100, se = sensPct / 100, sp = espPct / 100;
  if (!(p > 0 && p < 1 && se > 0 && se <= 1 && sp > 0 && sp <= 1)) return null;
  const lrp = sp === 1 ? Infinity : se / (1 - sp), lrn = (1 - se) / sp;
  const post = lr => { if (lr === Infinity) return 1; const o = p / (1 - p) * lr; return o / (1 + o); };
  const r1 = x => Math.round(x * 1000) / 10;
  return { lrPos: lrp === Infinity ? Infinity : Math.round(lrp * 100) / 100, lrNeg: Math.round(lrn * 100) / 100, postPos: r1(post(lrp)), postNeg: r1(post(lrn)) };
}
