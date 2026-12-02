// Calculadoras clínicas. Funcionan sin internet y sin IA.
// Cada una devuelve el número calculado (nunca estimado) y su interpretación.
// Fuente de cada fórmula en "ref". Unidades convencionales de México (mg/dL).

const yes = v => v === true || v === "si";
const n = v => (v === "" || v === null || v === undefined || isNaN(+v)) ? NaN : +v;
const need = (vals, ids) => ids.filter(id => isNaN(n(vals[id])));
// Redondeo exacto: quita el ruido de punto flotante antes de redondear (99.74999999 → 99.75 → 99.8).
const rd = (x, d) => Math.round(Number((x * 10 ** d).toPrecision(12))) / 10 ** d;
const r1 = x => rd(x, 1);
const r2 = x => rd(x, 2);
const SEX = { id: "sexo", label: "Sexo", type: "select", options: [["M", "Hombre"], ["F", "Mujer"]] };
const AGE = { id: "edad", label: "Edad", type: "number", unit: "años" };
const num = (id, label, unit, extra = {}) => ({ id, label, type: "number", unit, ...extra });
const chk = (id, label, pts) => ({ id, label, type: "check", pts });

function sumChecks(fields, vals) {
  return fields.filter(f => f.type === "check" && yes(vals[f.id])).reduce((s, f) => s + (f.pts ?? 1), 0);
}
function missing(ids) { return { error: "Faltan datos: " + ids.join(", ") }; }

// Rangos posibles por campo: atrapa errores de captura (talla en metros, plaquetas en unidades, glucosa en mmol/L).
const RANGES = {
  peso: [2, 400, "kg"], talla: [50, 250, "cm (p. ej. 170, no 1.70)"], cintura: [40, 250, "cm"], imc: [10, 100, "kg/m²"],
  tg: [10, 10000, "mg/dL"], hdl: [5, 200, "mg/dL"], pas: [40, 300, "mmHg"], pad: [20, 200, "mmHg"],
  glu: [20, 3000, "mg/dL (si la tiene en mmol/L, multiplique por 18)"], ins: [0.1, 1000, "µU/mL"], edad: [18, 120, "años (adultos)"],
  cr: [0.1, 30, "mg/dL (si la tiene en µmol/L, divida entre 88.4)"], acr: [0, 30000, "mg/g"], ast: [1, 30000, "U/L"],
  plt: [1, 2000, "×10³/µL (p. ej. 250, no 250000)"], bili: [0.1, 80, "mg/dL"], inr: [0.5, 20, ""], na: [100, 200, "mEq/L"], alb: [0.5, 7, "g/dL"],
  pre: [0, 100, "%"], sens: [0, 100, "%"], esp: [0, 100, "%"], umbral_t: [0, 100, "%"], umbral_d: [0, 100, "%"],
};
export function outOfRange(calc, vals) {
  const bad = [];
  for (const f of calc.fields) {
    if (f.type !== "number" || !(f.id in RANGES || f.id === "alt")) continue;
    const x = n(vals[f.id]); if (isNaN(x)) continue;
    const [lo, hi, u] = f.id === "alt" ? [1, 30000, "U/L"] : RANGES[f.id];
    if (x < lo || x > hi) bad.push(`${f.label}: ${x} está fuera de lo posible (${lo} a ${hi} ${u})`);
  }
  return bad;
}
export function runCalculator(calc, vals) {
  const bad = outOfRange(calc, vals);
  if (bad.length) return { error: "Revise el dato: " + bad.join("; ") + "." };
  return calc.compute(vals);
}

export const CALCULATORS = [
  // ---------------- Metabólico ----------------
  {
    id: "imc", group: "Metabólico", name: "IMC e índice cintura/talla",
    fields: [num("peso", "Peso", "kg"), num("talla", "Talla", "cm"), num("cintura", "Cintura (opcional)", "cm")],
    compute(v) {
      const m = need(v, ["peso", "talla"]); if (m.length) return missing(m);
      const imc = r1(n(v.peso) / (n(v.talla) / 100) ** 2); // se clasifica con el mismo valor que se muestra
      const cat = imc < 18.5 ? "bajo peso" : imc < 25 ? "normal" : imc < 30 ? "sobrepeso" : imc < 35 ? "obesidad grado I" : imc < 40 ? "obesidad grado II" : "obesidad grado III";
      const out = { result: `IMC ${r1(imc)} kg/m² — ${cat}`, level: imc >= 30 ? "alert" : imc >= 25 ? "warn" : "ok", detail: [] };
      if (!isNaN(n(v.cintura))) {
        const ict = r2(n(v.cintura) / n(v.talla));
        out.detail.push(`Índice cintura/talla ${r2(ict)} — ${ict >= 0.5 ? "≥0.5: adiposidad central aumentada" : "<0.5"}`);
      }
      return out;
    },
    ref: "Categorías de IMC de la OMS. Índice cintura/talla: punto de corte 0.5 (Ashwell, Obes Rev 2012).",
  },
  {
    id: "sm", group: "Metabólico", name: "Síndrome metabólico (criterios armonizados)",
    fields: [SEX, num("cintura", "Cintura", "cm"), num("tg", "Triglicéridos", "mg/dL"), chk("tg_tx", "En tratamiento para triglicéridos"),
      num("hdl", "Colesterol HDL", "mg/dL"), chk("hdl_tx", "En tratamiento para HDL bajo"), num("pas", "Presión sistólica", "mmHg"),
      num("pad", "Presión diastólica", "mmHg"), chk("pa_tx", "En tratamiento antihipertensivo"), num("glu", "Glucosa en ayuno", "mg/dL"),
      chk("glu_tx", "En tratamiento para glucosa elevada")],
    compute(v) {
      const hombre = v.sexo !== "F"; const crit = []; const faltan = [];
      const c = (ok, txt, ids) => { if (ok === null) faltan.push(...ids); else if (ok) crit.push(txt); };
      c(isNaN(n(v.cintura)) ? null : n(v.cintura) >= (hombre ? 90 : 80), `cintura ≥${hombre ? 90 : 80} cm`, ["cintura"]);
      c(yes(v.tg_tx) ? true : isNaN(n(v.tg)) ? null : n(v.tg) >= 150, "triglicéridos ≥150 mg/dL o tratamiento", ["tg"]);
      c(yes(v.hdl_tx) ? true : isNaN(n(v.hdl)) ? null : n(v.hdl) < (hombre ? 40 : 50), `HDL <${hombre ? 40 : 50} mg/dL o tratamiento`, ["hdl"]);
      const paAlta = n(v.pas) >= 130 || n(v.pad) >= 85, paFalta = isNaN(n(v.pas)) || isNaN(n(v.pad));
      c(yes(v.pa_tx) || paAlta ? true : paFalta ? null : false, "PA ≥130/85 o tratamiento", [isNaN(n(v.pas)) ? "pas" : "pad"]);
      c(yes(v.glu_tx) ? true : isNaN(n(v.glu)) ? null : n(v.glu) >= 100, "glucosa en ayuno ≥100 mg/dL o tratamiento", ["glu"]);
      const k = crit.length;
      const res = k >= 3 ? `CUMPLE criterios (${k} de 5)` : faltan.length && k + faltan.length >= 3 ? `${k} de 5 — incompleto: faltan ${faltan.join(", ")}` : `No cumple (${k} de 5)`;
      return { result: res, level: k >= 3 ? "alert" : k === 2 ? "warn" : "ok", detail: crit.length ? ["Presentes: " + crit.join("; ")] : [] };
    },
    ref: "Alberti KGMM et al. Harmonizing the Metabolic Syndrome. Circulation 2009;120:1640. Cintura con el punto de corte de la IDF para Centro y Sudamérica (≥90 cm H, ≥80 cm M).",
  },
  {
    id: "homa", group: "Metabólico", name: "HOMA-IR",
    fields: [num("glu", "Glucosa en ayuno", "mg/dL"), num("ins", "Insulina en ayuno", "µU/mL")],
    compute(v) {
      const m = need(v, ["glu", "ins"]); if (m.length) return missing(m);
      const h = n(v.glu) * n(v.ins) / 405;
      return { result: `HOMA-IR ${r2(h)}`, level: "info", detail: ["No existe un punto de corte universal: depende de la población y del método de medición de insulina. Interprételo con la referencia de su laboratorio y la población estudiada."] };
    },
    ref: "Matthews DR et al. Diabetologia 1985;28:412 (fórmula con glucosa en mg/dL ÷ 405).",
  },
  {
    id: "tyg", group: "Metabólico", name: "Índice triglicéridos-glucosa (TyG)",
    fields: [num("tg", "Triglicéridos en ayuno", "mg/dL"), num("glu", "Glucosa en ayuno", "mg/dL")],
    compute(v) {
      const m = need(v, ["tg", "glu"]); if (m.length) return missing(m);
      const t = Math.log(n(v.tg) * n(v.glu) / 2);
      return { result: `TyG ${r2(t)}`, level: "info", detail: ["Marcador sustituto de resistencia a la insulina, desarrollado en población mexicana. Los puntos de corte publicados varían según la población estudiada."] };
    },
    ref: "Simental-Mendía LE, Rodríguez-Morán M, Guerrero-Romero F. Metab Syndr Relat Disord 2008;6:299.",
  },
  {
    id: "findrisc", group: "Metabólico", name: "FINDRISC (riesgo de diabetes a 10 años)",
    fields: [SEX, AGE, num("imc", "IMC", "kg/m²"), num("cintura", "Cintura", "cm"),
      { id: "act", label: "¿Actividad física ≥30 min al día?", type: "select", options: [["si", "Sí"], ["no", "No"]] },
      { id: "veg", label: "¿Come verduras o frutas todos los días?", type: "select", options: [["si", "Sí"], ["no", "No"]] },
      chk("antihta", "Toma antihipertensivos"), chk("gluhist", "Antecedente de glucosa alta (incluye embarazo)"),
      { id: "fam", label: "Familiares con diabetes", type: "select", options: [["0", "Ninguno"], ["3", "Abuelos, tíos o primos"], ["5", "Padres, hermanos o hijos"]] }],
    compute(v) {
      const m = need(v, ["edad", "imc", "cintura"]); if (m.length) return missing(m);
      const e = n(v.edad), b = n(v.imc), c = n(v.cintura), h = v.sexo !== "F";
      let s = e < 45 ? 0 : e < 55 ? 2 : e < 65 ? 3 : 4;
      s += b < 25 ? 0 : b <= 30 ? 1 : 3;
      s += h ? (c < 94 ? 0 : c <= 102 ? 3 : 4) : (c < 80 ? 0 : c <= 88 ? 3 : 4);
      s += v.act === "no" ? 2 : 0; s += v.veg === "no" ? 1 : 0;
      s += yes(v.antihta) ? 2 : 0; s += yes(v.gluhist) ? 5 : 0; s += +(v.fam || 0);
      const [cat, risk, lvl] = s < 7 ? ["bajo", "~1 de 100", "ok"] : s <= 11 ? ["ligeramente elevado", "~1 de 25", "ok"] : s <= 14 ? ["moderado", "~1 de 6", "warn"] : s <= 20 ? ["alto", "~1 de 3", "alert"] : ["muy alto", "~1 de 2", "alert"];
      return { result: `${s} puntos — riesgo ${cat}`, level: lvl, detail: [`Riesgo estimado de DM2 a 10 años: ${risk} (cohorte finlandesa original; puede diferir en población mexicana).`] };
    },
    ref: "Lindström J, Tuomilehto J. Diabetes Care 2003;26:725.",
  },
  // ---------------- Renal / hepático ----------------
  {
    id: "tfg", group: "Renal y hepático", name: "TFGe CKD-EPI 2021 + categoría KDIGO",
    fields: [SEX, AGE, num("cr", "Creatinina sérica", "mg/dL"), num("acr", "Albúmina/creatinina en orina (opcional)", "mg/g")],
    compute(v) {
      const m = need(v, ["edad", "cr"]); if (m.length) return missing(m);
      const f = v.sexo === "F", k = f ? 0.7 : 0.9, a = f ? -0.241 : -0.302, s = n(v.cr) / k;
      const g = rd(142 * Math.min(s, 1) ** a * Math.max(s, 1) ** -1.2 * 0.9938 ** n(v.edad) * (f ? 1.012 : 1), 0);
      const G = g >= 90 ? "G1" : g >= 60 ? "G2" : g >= 45 ? "G3a" : g >= 30 ? "G3b" : g >= 15 ? "G4" : "G5";
      const det = [`Categoría ${G}`];
      let A = "";
      if (!isNaN(n(v.acr))) { A = n(v.acr) < 30 ? "A1" : n(v.acr) <= 300 ? "A2" : "A3"; det.push(`Albuminuria ${A}`); }
      det.push("La categoría de ERC requiere ≥3 meses de alteración; un valor aislado no la establece.");
      const lvl = g < 30 || A === "A3" ? "alert" : g < 60 || A === "A2" ? "warn" : "ok";
      return { result: `TFGe ${g} mL/min/1.73 m² — ${G}${A ? " " + A : ""}`, level: lvl, detail: det };
    },
    ref: "Inker LA et al. N Engl J Med 2021;385:1737 (ecuación sin raza). Categorías KDIGO 2024.",
  },
  {
    id: "fib4", group: "Renal y hepático", name: "FIB-4 (fibrosis hepática)",
    fields: [AGE, num("ast", "AST", "U/L"), num("alt", "ALT", "U/L"), num("plt", "Plaquetas", "×10³/µL")],
    compute(v) {
      const m = need(v, ["edad", "ast", "alt", "plt"]); if (m.length) return missing(m);
      const f = r2(n(v.edad) * n(v.ast) / (n(v.plt) * Math.sqrt(n(v.alt))));
      const low = n(v.edad) >= 65 ? 2.0 : 1.3;
      const [txt, lvl] = f < low ? ["riesgo bajo de fibrosis avanzada", "ok"] : f > 2.67 ? ["riesgo alto de fibrosis avanzada", "alert"] : ["indeterminado: considerar elastografía", "warn"];
      const det = [`Puntos de corte: <${low} bajo${n(v.edad) >= 65 ? " (≥65 años)" : ""} · >2.67 alto.`];
      if (n(v.edad) < 35) det.push("Menos validado en menores de 35 años.");
      return { result: `FIB-4 ${f} — ${txt}`, level: lvl, detail: det };
    },
    ref: "Sterling RK et al. Hepatology 2006;43:1317. Corte ≥65 años: McPherson S et al. Am J Gastroenterol 2017;112:740.",
  },
  {
    id: "meld", group: "Renal y hepático", name: "MELD-Na",
    fields: [num("bili", "Bilirrubina total", "mg/dL"), num("inr", "INR", ""), num("cr", "Creatinina", "mg/dL"), num("na", "Sodio", "mEq/L"),
      chk("dial", "Diálisis ≥2 veces en la última semana")],
    compute(v) {
      const m = need(v, ["bili", "inr", "cr", "na"]); if (m.length) return missing(m);
      const b = Math.max(1, n(v.bili)), i = Math.max(1, n(v.inr));
      const c = yes(v.dial) ? 4 : Math.min(4, Math.max(1, n(v.cr)));
      const na = Math.min(137, Math.max(125, n(v.na)));
      let meld = 0.957 * Math.log(c) + 0.378 * Math.log(b) + 1.12 * Math.log(i) + 0.643;
      meld = Math.round(meld * 10); // UNOS: redondear a décimas y multiplicar por 10
      let out = meld;
      if (meld > 11) out = meld + 1.32 * (137 - na) - 0.033 * meld * (137 - na);
      out = Math.min(40, Math.round(out));
      return { result: `MELD-Na ${out} (MELD ${Math.round(meld)})`, level: out >= 20 ? "alert" : out >= 15 ? "warn" : "ok",
        detail: ["Desde 2023 la OPTN (EE. UU.) usa MELD 3.0; verificar qué versión usa su centro de trasplante."] };
    },
    ref: "Kim WR et al. N Engl J Med 2008;359:1018; fórmula OPTN/UNOS 2016.",
  },
  {
    id: "child", group: "Renal y hepático", name: "Child-Pugh",
    fields: [num("bili", "Bilirrubina total", "mg/dL"), num("alb", "Albúmina", "g/dL"), num("inr", "INR", ""),
      { id: "asc", label: "Ascitis", type: "select", options: [["1", "Ausente"], ["2", "Leve / controlada"], ["3", "Moderada a grave"]] },
      { id: "enc", label: "Encefalopatía", type: "select", options: [["1", "Ausente"], ["2", "Grado 1–2"], ["3", "Grado 3–4"]] }],
    compute(v) {
      const m = need(v, ["bili", "alb", "inr"]); if (m.length) return missing(m);
      const b = n(v.bili), a = n(v.alb), i = n(v.inr);
      const s = (b < 2 ? 1 : b <= 3 ? 2 : 3) + (a > 3.5 ? 1 : a >= 2.8 ? 2 : 3) + (i < 1.7 ? 1 : i <= 2.3 ? 2 : 3) + +(v.asc || 1) + +(v.enc || 1);
      const cl = s <= 6 ? "A" : s <= 9 ? "B" : "C";
      return { result: `${s} puntos — clase ${cl}`, level: cl === "A" ? "ok" : cl === "B" ? "warn" : "alert", detail: ["Úselo junto con MELD-Na: miden cosas distintas."] };
    },
    ref: "Pugh RN et al. Br J Surg 1973;60:646.",
  },
  // ---------------- Cardiovascular / tromboembolia ----------------
  {
    id: "cha2ds2", group: "Cardiovascular", name: "CHA₂DS₂-VASc / CHA₂DS₂-VA (fibrilación auricular)",
    fields: [SEX, AGE, chk("icc", "Insuficiencia cardiaca o FEVI reducida"), chk("hta", "Hipertensión"), chk("dm", "Diabetes"),
      chk("evc", "EVC, AIT o tromboembolia previa"), chk("vasc", "Enfermedad vascular (IAM, EAP, placa aórtica)")],
    compute(v) {
      const m = need(v, ["edad"]); if (m.length) return missing(m);
      const e = n(v.edad);
      const va = (yes(v.icc) ? 1 : 0) + (yes(v.hta) ? 1 : 0) + (e >= 75 ? 2 : e >= 65 ? 1 : 0) + (yes(v.dm) ? 1 : 0) + (yes(v.evc) ? 2 : 0) + (yes(v.vasc) ? 1 : 0);
      const vasc = va + (v.sexo === "F" ? 1 : 0);
      return { result: `CHA₂DS₂-VA ${va} · CHA₂DS₂-VASc ${vasc}`, level: va >= 2 ? "alert" : va === 1 ? "warn" : "ok",
        detail: ["ESC 2024 usa CHA₂DS₂-VA (sin sexo): ≥2 se recomienda anticoagular; 1 considerar. Verificar con la guía vigente.",
          "Calcule también HAS-BLED: el riesgo de EVC sin el de sangrado es engañoso."] };
    },
    ref: "Lip GYH et al. Chest 2010;137:263. Van Gelder IC et al. ESC AF Guidelines, Eur Heart J 2024.",
  },
  {
    id: "hasbled", group: "Cardiovascular", name: "HAS-BLED (riesgo de sangrado)",
    fields: [chk("h", "Hipertensión no controlada (PAS >160)"), chk("ren", "Función renal anormal (diálisis, trasplante, Cr ≥2.26 mg/dL)"),
      chk("hep", "Función hepática anormal (cirrosis o bilirrubina >2× y AST/ALT >3×)"), chk("s", "EVC previo"), chk("b", "Sangrado mayor previo o predisposición"),
      chk("l", "INR lábil"), chk("e", "Edad >65 años"), chk("d", "Fármacos (antiagregantes, AINE)"), chk("al", "Alcohol ≥8 bebidas/semana")],
    compute(v) {
      const s = sumChecks(this.fields, v);
      return { result: `${s} puntos${s >= 3 ? " — riesgo alto de sangrado" : ""}`, level: s >= 3 ? "alert" : s === 2 ? "warn" : "ok",
        detail: ["Un puntaje alto indica corregir factores modificables y vigilar más de cerca; por sí solo no contraindica la anticoagulación."] };
    },
    ref: "Pisters R et al. Chest 2010;138:1093.",
  },
  {
    id: "wellstep", group: "Cardiovascular", name: "Wells para tromboembolia pulmonar",
    fields: [chk("tvp", "Signos clínicos de TVP", 3), chk("alt", "TEP es el diagnóstico más probable", 3), chk("fc", "FC >100 lpm", 1.5),
      chk("inm", "Inmovilización ≥3 días o cirugía en 4 semanas", 1.5), chk("prev", "TVP/TEP previa", 1.5), chk("hemo", "Hemoptisis", 1), chk("ca", "Cáncer activo", 1)],
    compute(v) {
      const s = sumChecks(this.fields, v);
      const three = s < 2 ? "baja" : s <= 6 ? "intermedia" : "alta";
      return { result: `${s} puntos — TEP ${s > 4 ? "probable" : "poco probable"}`, level: s > 4 ? "alert" : "ok",
        detail: [`Modelo de 3 niveles: probabilidad ${three}.`, "Si es poco probable, un dímero D negativo permite excluir en la mayoría de los casos; use la calculadora de Bayes para el post-test."] };
    },
    ref: "Wells PS et al. Thromb Haemost 2000;83:416.",
  },
  {
    id: "wellstvp", group: "Cardiovascular", name: "Wells para trombosis venosa profunda",
    fields: [chk("ca", "Cáncer activo"), chk("par", "Parálisis, paresia o yeso reciente en pierna"), chk("cama", "Encamado >3 días o cirugía mayor en 12 semanas"),
      chk("dol", "Dolor localizado en trayecto venoso profundo"), chk("todo", "Toda la pierna edematizada"), chk("pant", "Pantorrilla >3 cm más que la otra"),
      chk("fov", "Edema con fóvea en la pierna sintomática"), chk("col", "Venas superficiales colaterales"), chk("prev", "TVP previa documentada"),
      chk("otro", "Diagnóstico alternativo igual o más probable", -2)],
    compute(v) {
      const s = sumChecks(this.fields, v);
      const three = s <= 0 ? "baja" : s <= 2 ? "intermedia" : "alta";
      return { result: `${s} puntos — TVP ${s >= 2 ? "probable" : "poco probable"}`, level: s >= 2 ? "alert" : "ok", detail: [`Modelo de 3 niveles: probabilidad ${three}.`] };
    },
    ref: "Wells PS et al. N Engl J Med 2003;349:1227.",
  },
  // ---------------- Infeccioso / agudo ----------------
  {
    id: "curb", group: "Infeccioso y agudo", name: "CURB-65 (neumonía)",
    fields: [chk("c", "Confusión nueva"), chk("u", "BUN >19 mg/dL (urea >7 mmol/L)"), chk("r", "FR ≥30 rpm"), chk("b", "PAS <90 o PAD ≤60 mmHg"), chk("e", "Edad ≥65 años")],
    compute(v) {
      const s = sumChecks(this.fields, v);
      const txt = s <= 1 ? "riesgo bajo: valorar manejo ambulatorio" : s === 2 ? "riesgo intermedio: considerar hospitalización" : "riesgo alto: hospitalizar; 4–5 valorar UCI";
      return { result: `${s} puntos — ${txt}`, level: s <= 1 ? "ok" : s === 2 ? "warn" : "alert", detail: ["Si en México le reportan urea (no BUN) en mg/dL: BUN = urea ÷ 2.14."] };
    },
    ref: "Lim WS et al. Thorax 2003;58:377.",
  },
  {
    id: "qsofa", group: "Infeccioso y agudo", name: "qSOFA",
    fields: [chk("fr", "FR ≥22 rpm"), chk("men", "Alteración del estado mental"), chk("pas", "PAS ≤100 mmHg")],
    compute(v) {
      const s = sumChecks(this.fields, v);
      return { result: `${s} de 3`, level: s >= 2 ? "alert" : "ok",
        detail: ["≥2 identifica mayor riesgo de mala evolución en sospecha de infección. No es un criterio diagnóstico de sepsis y es poco sensible: no lo use para descartar."] };
    },
    ref: "Seymour CW et al. JAMA 2016;315:762.",
  },
  // ---------------- Razonamiento diagnóstico ----------------
  {
    id: "bayes", group: "Razonamiento diagnóstico", name: "¿Esta prueba cambia la decisión? (Bayes)",
    fields: [num("pre", "Probabilidad pre-prueba", "%"), num("sens", "Sensibilidad de la prueba", "%"), num("esp", "Especificidad de la prueba", "%"),
      num("umbral_t", "Umbral para tratar (opcional)", "%"), num("umbral_d", "Umbral para descartar (opcional)", "%")],
    compute(v) {
      const m = need(v, ["pre", "sens", "esp"]); if (m.length) return missing(m);
      const p = n(v.pre) / 100, se = n(v.sens) / 100, sp = n(v.esp) / 100;
      if (p <= 0 || p >= 1 || se <= 0 || se > 1 || sp <= 0 || sp > 1) return { error: "Use porcentajes entre 0 y 100 (la pre-prueba no puede ser 0 ni 100)." };
      const lrp = sp === 1 ? Infinity : se / (1 - sp), lrn = (1 - se) / sp;
      const post = lr => { if (lr === Infinity) return 1; const o = p / (1 - p) * lr; return o / (1 + o); };
      const pp = post(lrp), pn = post(lrn);
      const det = [`LR+ ${lrp === Infinity ? "∞" : r2(lrp)} · LR− ${r2(lrn)}`,
        `Si sale POSITIVA → ${r1(pp * 100)}% · Si sale NEGATIVA → ${r1(pn * 100)}%`];
      let lvl = "info";
      const ut = n(v.umbral_t), ud = n(v.umbral_d);
      if (!isNaN(ut) || !isNaN(ud)) {
        const cruza = (!isNaN(ut) && pp * 100 >= ut && p * 100 < ut) || (!isNaN(ud) && pn * 100 <= ud && p * 100 > ud);
        det.push(cruza ? "✔ Al menos un resultado cruza un umbral de decisión: la prueba puede cambiar la conducta."
          : "✘ Ningún resultado cruza un umbral de decisión: la prueba probablemente no cambia la conducta.");
        lvl = cruza ? "ok" : "warn";
      }
      det.push("LR+ >10 o LR− <0.1 mueven mucho la probabilidad; LR cercano a 1 casi no la mueve.");
      return { result: `Post-prueba: ${r1(pp * 100)}% si positiva · ${r1(pn * 100)}% si negativa`, level: lvl, detail: det };
    },
    ref: "Teorema de Bayes con razones de verosimilitud (sección 3.5 del skill clinical-assistant).",
  },
];
