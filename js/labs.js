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
const rd = (x, d) => Math.round(Number((x * 10 ** d).toPrecision(12))) / 10 ** d; // redondeo sin ruido de punto flotante
const r1 = x => rd(x, 1);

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
      ? `Cumple el criterio de glucosa para estado hiperosmolar (≥600 mg/dL); falta confirmar osmolaridad efectiva >300 o total >320 mOsm/kg (consenso ADA/EASD/JBDS 2024).`
      : `NO cumple el criterio de glucosa para estado hiperosmolar hiperglucémico (requiere ≥600 mg/dL = 33.3 mmol/L).`);
    if (ok(L.na)) {
      const eff = 2 * L.na + L.glu / 18;
      out.push(`Osmolaridad efectiva = 2×Na + glucosa/18 = ${r1(eff)} mOsm/kg (${r1(eff) > 300 ? ">300: cumple" : "≤300: no cumple"} el criterio de hiperosmolaridad del consenso 2024).`);
      if (ok(bun)) out.push(`Osmolaridad total = 2×Na + glucosa/18 + BUN/2.8 = ${r1(eff + bun / 2.8)} mOsm/kg (${r1(eff + bun / 2.8) > 320 ? ">320" : "≤320"}).`);
      out.push(`Sodio corregido por glucosa (factor 1.6) = ${r1(L.na + 1.6 * (L.glu - 100) / 100)} mEq/L.`);
    }
  }
  if (ok(L.cr)) {
    out.push(`Creatinina ${L.cr} mg/dL = ${Math.round(L.cr * 88.4)} µmol/L.`);
    if (ok(L.age) && L.sex) {
      const f = L.sex === "F", k = f ? 0.7 : 0.9, a = f ? -0.241 : -0.302, s = L.cr / k;
      const g = rd(142 * Math.min(s, 1) ** a * Math.max(s, 1) ** -1.2 * 0.9938 ** L.age * (f ? 1.012 : 1), 0);
      out.push(`TFGe CKD-EPI 2021 = ${g} mL/min/1.73 m² (${f ? "mujer" : "hombre"}, ${L.age} años)${g < 30 ? ": metformina contraindicada por debajo de 30 (verificar en IPP)" : g < 45 ? ": revisar dosis de metformina (verificar en IPP)" : ""}.`);
    }
  }
  if (ok(L.age) && ok(L.ast) && ok(L.alt) && ok(L.plt)) {
    const plt = L.plt > 1000 ? L.plt / 1000 : L.plt;
    const f = rd(L.age * L.ast / (plt * Math.sqrt(L.alt)), 2); const low = L.age >= 65 ? 2.0 : 1.3;
    out.push(`FIB-4 = ${f} (${f < low ? "bajo" : f > 2.67 ? "alto" : "indeterminado"}; cortes <${low} / >2.67).`);
  } else if (ok(L.ast) || ok(L.alt)) {
    out.push(`FIB-4 no calculable: faltan ${["edad", "AST", "ALT", "plaquetas"].filter((_, i) => !ok([L.age, L.ast, L.alt, L.plt][i])).join(", ")}.`);
  }
  if (ok(L.hba1c)) out.push(`HbA1c ${L.hba1c}% ≈ glucosa promedio estimada ${Math.round(28.7 * L.hba1c - 46.7)} mg/dL.`);
  if (ok(L.k) && L.k < 3.3) out.push(`Potasio ${L.k} mEq/L (<3.3): no iniciar insulina hasta reponerlo.`);
  out.push(...trendLines(text));
  out.push(...redFlagPatterns(text, L));
  out.push(...criticalMissing(text, L).map(x => `DATO CRÍTICO FALTANTE: ${x.dato}. ${x.por_que}`));
  return out;
}

// Datos críticos que faltan, por reglas fijas: lo no reportado es desconocido, no ausente.
export function criticalMissing(text, L = extractLabs(text)) {
  const t = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const has = re => re.test(t); const out = [];
  const ketoData = has(/\bph\b|bicarbonato|hco3|beta-?\s?hidroxibutirato|cetonas? (?:en )?(?:sangre|sericas?|capilares?)|cetonemia|brecha anionica|anion gap/);
  if ((L.glu >= 250 || (has(/descontrol|descompensaci/) && L.glu >= 200)) && !ketoData)
    out.push({ dato: "pH venoso, bicarbonato y cetonas en sangre (β-hidroxibutirato)", por_que: `Sin ellos no se puede descartar cetoacidosis${has(/cetonuria|cetonas en orina/) ? "; la cetonuria negativa no basta" : ""}.`, clave: "cad" });
  const fa = /fosfatasa alcalina\s*(?:de|=|:)?\s*(\d+)/.exec(t), cholest = (fa && +fa[1] >= 200) || has(/\bggt\s*(?:de|=|:)?\s*[2-9]\d\d|acolia|heces (?:claras|blancas|acolicas)|coluria|ictericia|bilirrubina total\s*(?:de|=|:)?\s*(?:1\.[5-9]|[2-9])/);
  if (cholest) {
    if (!has(/bilirrubina (?:directa|conjugada|indirecta)/)) out.push({ dato: "bilirrubina directa e indirecta", por_que: "Confirma si la colestasis es conjugada (obstructiva o hepatocelular).", clave: "bd" });
    if (!has(/leucocit|biometria|\bbh\b|neutrofil/)) out.push({ dato: "biometría hemática con leucocitos", por_que: "Junto con la temperatura, necesaria para descartar colangitis.", clave: "bh" });
    if (!has(/\binr\b|tiempo de protrombina|\btp\b|coagulacion/)) out.push({ dato: "tiempos de coagulación (TP/INR)", por_que: "Antes de procedimientos biliares o biopsia; también refleja función hepática.", clave: "coag" });
  }
  if (!has(/\bfc\b|frecuencia cardiaca|lpm|\bta\b|tension arterial|presion arterial|\d{2,3}\/\d{2,3}\s*mm ?hg|temperatura|\d{2}(?:\.\d)?\s*°?\s*c\b|satur|sato2|spo2/))
    out.push({ dato: "signos vitales (FC, TA, temperatura, SatO2) y exploración abdominal", por_que: "No reportados: fiebre, taquicardia o hipotensión cambiarían la urgencia.", clave: "sv" });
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
  const pc = x => rd(x * 100, 1);
  return { lrPos: lrp === Infinity ? Infinity : rd(lrp, 2), lrNeg: rd(lrn, 2), postPos: pc(post(lrp)), postNeg: pc(post(lrn)) };
}

// ---------- Tendencias del propio paciente (el paciente es su mejor control) ----------
// Lee "HbA1c 11.8% (hace 8 meses 7.4%)" o "Cr 1.4 (previa 0.9, hace 6 meses)".
const LAB_NAMES = "hba1c|a1c|glucosa|glucemia|creatinina|cr|tfge|tfg|ldl|hdl|trigliceridos|triglicéridos|tg|colesterol|alt|tgp|ast|tgo|fa|ggt|bilirrubina|hemoglobina|hb|plaquetas|albumina|albúmina|sodio|na|potasio|k|tsh|psa|ferritina|peso|imc|pas|pad|acr|albuminuria|ácido úrico|acido urico|pcr";
const UNIT_MO = { semana: 0.23, semanas: 0.23, mes: 1, meses: 1, año: 12, años: 12, anio: 12, anios: 12 };
export function extractTrends(text) {
  const out = [];
  const re = new RegExp(String.raw`(?:^|[^a-záéíóúñ])(${LAB_NAMES})\s*:?\s*(\d+(?:[.,]\d+)?)\s*(%|mg\/dl|mg\/g|g\/dl|u\/l|kg|mmhg|meq\/l|ml\/min[^\s,;)]*)?\s*\(([^)]{3,60})\)`, "gi");
  let m;
  while ((m = re.exec(text))) {
    const inside = m[4];
    const prev = inside.match(/(\d+(?:[.,]\d+)?)/g);
    const when = inside.match(/hace\s+(\d+(?:[.,]\d+)?)\s*(semanas?|mes(?:es)?|años?|anios?)/i);
    if (!prev || !when || !/hace|previ|anterior|antes/i.test(inside)) continue;
    const nums = prev.map(x => parseFloat(x.replace(",", ".")));
    const t = parseFloat(when[1].replace(",", "."));
    const prevVal = nums.find(v => v !== t);
    if (prevVal === undefined) continue;
    const cur = parseFloat(m[2].replace(",", "."));
    const months = t * (UNIT_MO[when[2].toLowerCase()] || 1);
    const d = cur - prevVal, pct = prevVal ? d / prevVal * 100 : 0;
    out.push({ name: m[1], cur, prev: prevVal, unit: m[3] || "", months, delta: d, pct, perMonth: months ? d / months : null });
  }
  return out;
}
export function trendLines(text) {
  const r1 = x => Math.round(x * 100) / 100;
  return extractTrends(text).map(t => `${t.name}: ${t.prev}${t.unit} hace ${r1(t.months)} meses → ${t.cur}${t.unit} ahora: cambio ${t.delta > 0 ? "+" : ""}${r1(t.delta)} (${t.pct > 0 ? "+" : ""}${Math.round(t.pct)}%)${t.perMonth !== null ? `, ≈${t.perMonth > 0 ? "+" : ""}${r1(t.perMonth)} por mes` : ""}.`);
}

// ---------- GRADE preliminar por código (ayuda al revisor, no veredicto) ----------
export function gradeAssess(a) {
  const t = `${a.title} ${a.abstract}`.toLowerCase(); const flags = [];
  // Una revisión sistemática parte de "alta" solo si agrupa ensayos aleatorizados; si no, de "baja".
  const maOfRcts = /randomi[sz]ed|\brcts?\b|controlled trials/.test(t);
  const start = a.level === "eca" || (a.level === "ma" && maOfRcts) ? 4 : a.level === "ma" || a.level === "obs" || a.level === "ensayo" ? 2 : a.level === "guia" ? null : 1;
  if (start === null) return { start: null, flags: [], final: null };
  if (a.level === "ma" && !maOfRcts) flags.push("no dice que agrupe ensayos aleatorizados");
  const n = [...t.matchAll(/\b(?:n\s*=\s*|total of\s+|included\s+|enrolled\s+)(\d{1,3}(?:,\d{3})*|\d+)\s*(?:patients|participants|subjects|adults|individuals)?/g)].map(x => +x[1].replace(/,/g, ""));
  if (n.length && Math.max(...n) < 100 && a.level !== "ma") flags.push(`muestra pequeña (n=${Math.max(...n)})`);
  const fu = t.match(/(\d+)\s*(?:-|\s)?(weeks?|months?)\s+(?:of\s+)?(?:follow-up|treatment|intervention)/);
  if (fu && (/week/.test(fu[2]) ? +fu[1] < 26 : +fu[1] < 6)) flags.push(`seguimiento corto (${fu[1]} ${/week/.test(fu[2]) ? "semanas" : "meses"})`);
  if (/\bretrospective\b/.test(t)) flags.push("retrospectivo");
  if (/\bpilot\b|\bfeasibility\b/.test(t)) flags.push("piloto");
  if (/single[- ]cent(er|re)/.test(t)) flags.push("un solo centro");
  if (/\bopen[- ]label\b/.test(t) && a.level === "eca") flags.push("abierto (sin cegamiento)");
  if (/\bheterogeneity\b.*\bi(?:2|²)\s*=?\s*(?:[5-9]\d)/.test(t)) flags.push("heterogeneidad alta (I² ≥50%)");
  if (/surrogate|biomarker/.test(t) && !/mortality|death|cardiovascular events|hospitali/.test(t)) flags.push("solo desenlaces sustitutos");
  const down = Math.min(2, flags.filter(f => !/no dice que agrupe/.test(f)).length);
  const final = Math.max(1, start - down);
  return { start, flags, final };
}
export const GRADE_SYM = { 4: "⊕⊕⊕⊕ alta", 3: "⊕⊕⊕○ moderada", 2: "⊕⊕○○ baja", 1: "⊕○○○ muy baja" };

// Patrones de alarma descritos en la literatura, detectados por código (no por la IA).
export function redFlagPatterns(text, L = extractLabs(text)) {
  const out = [];
  const t = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const weightLoss = /perdida (?:de )?(?:\d+(?:[.,]\d+)? ?kg|peso)|perdio \d+(?:[.,]\d+)? ?kg|bajo \d+(?:[.,]\d+)? ?kg|adelgaz|baja de peso/.test(t) && !/perdida de peso intencional|dieta para bajar/.test(t);
  const a1c = extractTrends(text).find(x => /a1c/i.test(x.name));
  const worsening = (a1c && a1c.delta >= 1) || /descontrol|descompensaci|empeor\w* (?:la |el )?(?:control|glucemi|diabetes)/.test(t);
  const diabetes = /diabet|dm2|dm 2|hba1c|a1c/.test(t);
  const newOnset = /diabetes (?:de )?(?:reciente|nueva|inicio reciente)|recien diagnosticad/.test(t);
  if (diabetes && weightLoss && (worsening || newOnset) && (!Number.isFinite(L.age) || L.age >= 50)) {
    out.push(`ALERTA de patrón: ${newOnset ? "diabetes de inicio reciente" : "diabetes que empeora sin causa clara"} con pérdida de peso${Number.isFinite(L.age) ? ` a los ${L.age} años` : ""}. Es una señal descrita de cáncer de páncreas (diabetes pancreatogénica): el diferencial debe incluirlo y el plan, considerar TC con protocolo de páncreas.`);
  }
  return out;
}
