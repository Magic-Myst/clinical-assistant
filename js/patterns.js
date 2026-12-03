// Patrones clínicos detectados por código (sin IA) a partir del texto y los laboratorios del caso.
// Cada patrón trae búsquedas de PubMed ya probadas (términos MeSH/título-resumen, en inglés) y,
// cuando aplica, la prueba que más cambia la conducta. Así la evidencia no depende de que un modelo
// gratuito estructure bien el caso, y nunca se busca con el texto crudo del caso.

import { extractLabs, extractTrends } from "./labs.js";

const fold = t => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
function val(t, names) {
  const m = t.match(new RegExp(String.raw`(?:^|[^a-z])(?:${names})\s*(?:de|=|:)?\s*${NUM}`, "i"));
  return m ? parseFloat(m[1].replace(",", ".")) : NaN;
}

export function caseSignals(text) {
  const t = fold(text);
  const L = extractLabs(text);
  const fa = val(t, "fosfatasa alcalina|fa|alp"), ggt = val(t, "ggt|gamma ?glutamil\\w*"), bili = val(t, "bilirrubina total|bt|bilirrubina");
  const tfge = val(t, "tfge|tfg|egfr"), ldl = val(t, "ldl|c-ldl|colesterol ldl"), tg = val(t, "trigliceridos|tg"), lipasa = val(t, "lipasa");
  const a1c = extractTrends(text).find(x => /a1c/i.test(x.name));
  const s = {
    age: L.age, sex: L.sex,
    diabetes: /diabet|\bdm ?2\b|\bdm2\b|hba1c|\ba1c\b/.test(t),
    weightLoss: /perdida (?:de )?(?:\d+(?:[.,]\d+)? ?kg|peso)|perdio \d+(?:[.,]\d+)? ?kg|bajo \d+(?:[.,]\d+)? ?kg|adelgaz|baja de peso/.test(t) && !/perdida de peso intencional|dieta para bajar/.test(t),
    worsening: (a1c && a1c.delta >= 1) || /descontrol|descompensaci|empeor\w* (?:la |el )?(?:control|glucemi|diabetes)/.test(t),
    newOnset: /diabetes (?:de )?(?:reciente|nueva|inicio reciente)|recien diagnosticad/.test(t),
    hyper: L.glu >= 300 || L.hba1c >= 9,
    crisis: L.glu >= 250 && /cetonas? positiv|cetonemia|cetonuria positiv|acidosis|ph 7\.[0-2]/.test(t) || L.glu >= 600,
    cholestasis: fa >= 200 || ggt >= 150 || bili >= 1.5 || /acolia|heces (?:claras|blancas|acolicas)|coluria|ictericia|prurito colestas/.test(t),
    jaundice: /ictericia|coluria|acolia|heces (?:claras|blancas|acolicas)/.test(t) || bili >= 2.5,
    epigastric: /dolor (?:abdominal )?epigastric|epigastralgia|dolor en epigastrio/.test(t),
    masld: /higado graso|esteatosis|masld|nafld|esteatohepatitis|mash|nash/.test(t) || (Number.isFinite(L.ast) && Number.isFinite(L.alt) && /fib-?4/.test(t)),
    ckd: tfge < 60 || /albuminuria|microalbuminuria|proteinuria|enfermedad renal cronica|\berc\b|\bcac\b|\buacr\b/.test(t),
    dyslip: ldl >= 130 || tg >= 200 || /dislipidemia|hipercolesterolemia|hipertrigliceridemia/.test(t),
    hta: /\bhta\b|hipertension/.test(t),
    pancreatitis: lipasa >= 180 || /pancreatitis/.test(t),
    elderlySU: /glibenclamida|glimepirida|gliclazida|glipizida|sulfonilurea/.test(t) && (L.age >= 65),
    smoker: /fumador|tabaquismo|paquetes-ano|exfumador/.test(t),
  };
  return s;
}

// Exclusiones comunes: tecnología experimental y poblaciones o temas que no corresponden a la práctica del internista.
export const NOT_EXPERIMENTAL = ` NOT ("artificial intelligence"[ti] OR "deep learning"[ti] OR "machine learning"[ti] OR radiomic*[ti] OR exosom*[ti] OR "cell-free"[ti] OR "liquid biopsy"[ti] OR mice[ti] OR murine[ti])`;
const NOT_OFFTOPIC_LIVER = ` NOT (genetic[ti] OR inherited[ti] OR pediatric[ti] OR paediatric[ti] OR children[ti] OR infant*[ti] OR transplant*[ti] OR "liver surgery"[ti] OR hepatectomy[ti] OR "primary sclerosing"[ti] OR "primary biliary"[ti] OR pregnancy[ti])`;

// Búsquedas: { id, motivo, proposito: guia|diagnostico|tratamiento, consulta (PubMed), terminos (pertinencia), prioridad }
export function patternSearches(text) {
  const s = caseSignals(text); const out = [];
  const add = (o) => out.push(o);
  if (s.diabetes && s.weightLoss && (s.worsening || s.newOnset) && (!Number.isFinite(s.age) || s.age >= 50)) {
    add({ id: "dm-pancreas", motivo: "diabetes que empeora o de inicio reciente con pérdida de peso", prioridad: 1, proposito: "diagnostico",
      consulta: `(pancreatic neoplasms[mh] OR "pancreatic cancer"[tiab] OR "pancreatic adenocarcinoma"[tiab]) AND ("new-onset diabetes"[tiab] OR "new onset diabetes"[tiab] OR "worsening glycemic control"[tiab] OR "pancreatogenic"[tiab] OR "ENDPAC"[tiab])${NOT_EXPERIMENTAL}`,
      terminos: ["pancreatic cancer", "pancreatic adenocarcinoma", "pancreatic neoplasm"] });
  }
  if (s.cholestasis && (s.weightLoss || s.jaundice || s.epigastric)) {
    add({ id: "colestasis-masa", motivo: "colestasis con pérdida de peso o dolor: descartar obstrucción maligna", prioridad: 1, proposito: "diagnostico",
      consulta: `("pancreatic cancer"[tiab] OR "malignant biliary obstruction"[tiab] OR cholangiocarcinoma[tiab]) AND ("computed tomography"[tiab] OR "pancreatic protocol"[tiab] OR MRCP[tiab] OR "endoscopic ultrasound"[tiab]) AND (sensitivity[tiab] OR accuracy[tiab])${NOT_EXPERIMENTAL}`,
      terminos: ["pancreatic", "biliary", "cholangiocarcinoma"], prueba: { prueba: "TC abdominal con protocolo de páncreas", entidad: "obstrucción biliar maligna o cáncer de páncreas" } });
  }
  if (s.cholestasis) {
    add({ id: "colestasis", motivo: "patrón colestásico", prioridad: 2, proposito: "guia",
      consulta: `("abnormal liver"[tiab] OR "liver chemistries"[tiab] OR "liver blood tests"[tiab] OR "elevated alkaline phosphatase"[tiab] OR "cholestatic liver"[tiab] OR "obstructive jaundice"[tiab]) AND (evaluation[ti] OR management[ti] OR approach[ti] OR guideline*[ti])${NOT_OFFTOPIC_LIVER}`,
      terminos: ["cholestasis", "cholestatic", "jaundice", "liver tests", "liver blood tests"] });
  }
  if (s.diabetes && (s.hyper || s.worsening)) {
    add({ id: "ada", motivo: "diabetes descontrolada: estándar de atención vigente", prioridad: 2, proposito: "guia",
      consulta: `"standards of care in diabetes"[ti] AND (pharmacologic[ti] OR glycemic[ti] OR hospital[ti] OR "older adults"[ti] OR hypoglycemia[ti])`, terminos: ["diabetes"] });
    add({ id: "insulina", motivo: "hiperglucemia que requiere insulina", prioridad: 3, proposito: "tratamiento",
      consulta: `"type 2 diabetes"[tiab] AND ("insulin initiation"[tiab] OR "basal insulin"[tiab] OR "basal-bolus"[tiab] OR "inpatient hyperglycemia"[tiab])`,
      terminos: ["insulin"] });
  }
  if (s.crisis) add({ id: "cad-ehh", motivo: "posible crisis hiperglucémica", prioridad: 1, proposito: "guia",
    consulta: `("diabetic ketoacidosis"[tiab] OR "hyperosmolar hyperglycemic"[tiab]) AND (consensus[ti] OR guideline*[ti] OR management[ti])`, terminos: ["ketoacidosis", "hyperosmolar"] });
  if (s.weightLoss) add({ id: "peso", motivo: "pérdida de peso involuntaria", prioridad: 3, proposito: "diagnostico",
    consulta: `("unintentional weight loss"[tiab] OR "involuntary weight loss"[tiab] OR "unexplained weight loss"[tiab])`, terminos: ["weight loss"] });
  if (s.masld) add({ id: "masld", motivo: "hígado graso metabólico", prioridad: 3, proposito: "guia",
    consulta: `(MASLD[tiab] OR "steatotic liver disease"[tiab] OR NAFLD[tiab] OR "fatty liver"[tiab]) AND (guideline*[ti] OR guidance[ti] OR consensus[ti] OR "practice"[ti])`, terminos: ["steatotic", "fatty liver", "masld", "nafld"] });
  if (s.diabetes && s.ckd) add({ id: "erc-dm", motivo: "enfermedad renal y diabetes", prioridad: 3, proposito: "guia",
    consulta: `(diabetes[tiab] AND "chronic kidney disease"[tiab]) AND (KDIGO[tiab] OR guideline*[ti] OR consensus[ti])`, terminos: ["kidney"] });
  if (s.pancreatitis) add({ id: "pancreatitis", motivo: "pancreatitis o lipasa elevada", prioridad: 2, proposito: "guia",
    consulta: `pancreatitis[ti] AND (guideline*[ti] OR consensus[ti] OR management[ti])`, terminos: ["pancreatitis"] });
  if (s.elderlySU) add({ id: "su-anciano", motivo: "sulfonilurea en adulto mayor", prioridad: 4, proposito: "tratamiento",
    consulta: `(sulfonylurea*[tiab] OR glimepiride[tiab] OR glyburide[tiab]) AND hypoglycemia[tiab] AND ("older adults"[tiab] OR elderly[tiab] OR aged[mh])`, terminos: ["hypoglyc"] });
  if (s.dyslip && s.diabetes && !out.some(o => o.prioridad <= 1)) add({ id: "lipidos", motivo: "dislipidemia en diabetes", prioridad: 4, proposito: "guia",
    consulta: `(dyslipidemia[tiab] OR "LDL cholesterol"[tiab]) AND diabetes[tiab] AND (guideline*[ti] OR consensus[ti])`, terminos: ["cholesterol", "lipid", "dyslipid"] });
  return out.sort((a, b) => a.prioridad - b.prioridad);
}

// Prueba clave de respaldo (si la IA no la definió): la del patrón más prioritario que tenga una.
export function patternKeyTest(text) {
  return (patternSearches(text).find(p => p.prueba) || {}).prueba || null;
}

// Problema clínico que representa cada patrón (para el resumen); vacío = mismo problema que otro patrón.
export const PROBLEM = { "dm-pancreas": "Diabetes que empeora con pérdida de peso", "colestasis-masa": "Colestasis con pérdida de peso o dolor epigástrico",
  colestasis: "", ada: "Diabetes descontrolada", insulina: "", "cad-ehh": "Posible crisis hiperglucémica", peso: "Pérdida de peso involuntaria",
  masld: "Hígado graso metabólico", "erc-dm": "Enfermedad renal con diabetes", pancreatitis: "Pancreatitis o lipasa elevada",
  "su-anciano": "Sulfonilurea en adulto mayor: riesgo de hipoglucemia", lipidos: "Dislipidemia en diabetes" };
