// Traductor básico español → inglés para búsquedas en PubMed SIN usar IA.
// PubMed indexa en inglés: una búsqueda en español devuelve poco o nada.
// Cuando la IA está disponible, la página usa la IA para traducir; esto es el respaldo.
// Puedes agregar términos: la clave va en minúsculas y sin acentos.

const PHRASES = {
  "sindrome metabolico": "metabolic syndrome",
  "diabetes mellitus tipo 2": "type 2 diabetes mellitus", "diabetes tipo 2": "type 2 diabetes mellitus", "dm2": "type 2 diabetes mellitus",
  "diabetes mellitus tipo 1": "type 1 diabetes mellitus", "diabetes tipo 1": "type 1 diabetes mellitus", "dm1": "type 1 diabetes mellitus",
  "diabetes gestacional": "gestational diabetes", "prediabetes": "prediabetic state",
  "resistencia a la insulina": "insulin resistance", "hipertension arterial": "hypertension",
  "higado graso": "fatty liver", "enfermedad hepatica grasa": "fatty liver", "esteatosis hepatica": "fatty liver",
  "esteatohepatitis": "steatohepatitis", "masld": "MASLD", "nafld": "NAFLD", "mash": "MASH",
  "enfermedad renal cronica": "chronic kidney disease", "erc": "chronic kidney disease", "nefropatia diabetica": "diabetic nephropathies",
  "insuficiencia renal aguda": "acute kidney injury", "lesion renal aguda": "acute kidney injury",
  "insuficiencia cardiaca": "heart failure", "fraccion de eyeccion preservada": "preserved ejection fraction",
  "fraccion de eyeccion reducida": "reduced ejection fraction", "fibrilacion auricular": "atrial fibrillation",
  "cardiopatia isquemica": "myocardial ischemia", "infarto agudo de miocardio": "myocardial infarction", "infarto": "myocardial infarction",
  "enfermedad arterial coronaria": "coronary artery disease", "evento vascular cerebral": "stroke", "evc": "stroke", "ictus": "stroke",
  "enfermedad cardiovascular": "cardiovascular diseases", "riesgo cardiovascular": "cardiovascular risk",
  "tromboembolia pulmonar": "pulmonary embolism", "trombosis venosa profunda": "venous thrombosis",
  "enfermedad pulmonar obstructiva cronica": "pulmonary disease, chronic obstructive", "epoc": "COPD",
  "neumonia adquirida en la comunidad": "community-acquired pneumonia", "infeccion de vias urinarias": "urinary tract infections",
  "pie diabetico": "diabetic foot", "neuropatia diabetica": "diabetic neuropathies", "retinopatia diabetica": "diabetic retinopathy",
  "hipoglucemia": "hypoglycemia", "hiperglucemia": "hyperglycemia", "cetoacidosis diabetica": "diabetic ketoacidosis",
  "estado hiperosmolar": "hyperglycemic hyperosmolar nonketotic coma",
  "hipotiroidismo": "hypothyroidism", "hipertiroidismo": "hyperthyroidism", "sindrome de ovario poliquistico": "polycystic ovary syndrome",
  "acido urico": "uric acid", "hiperuricemia": "hyperuricemia", "gota": "gout",
  "colesterol ldl": "LDL cholesterol", "colesterol hdl": "HDL cholesterol", "trigliceridos": "triglycerides",
  "dislipidemia": "dyslipidemias", "hipercolesterolemia": "hypercholesterolemia", "hipertrigliceridemia": "hypertriglyceridemia",
  "perdida de peso": "weight loss", "cirugia bariatrica": "bariatric surgery", "obesidad": "obesity", "sobrepeso": "overweight",
  "agonistas glp-1": "glucagon-like peptide-1 receptor agonists", "agonistas del receptor glp-1": "glucagon-like peptide-1 receptor agonists",
  "agonista glp-1": "glucagon-like peptide-1 receptor agonists", "glp-1": "GLP-1",
  "inhibidores sglt2": "sodium-glucose transporter 2 inhibitors", "isglt2": "sodium-glucose transporter 2 inhibitors", "sglt2": "SGLT2",
  "inhibidores dpp-4": "dipeptidyl-peptidase IV inhibitors", "idpp4": "dipeptidyl-peptidase IV inhibitors",
  "sindrome cardiovascular renal metabolico": "cardiovascular-kidney-metabolic syndrome", "ckm": "cardiovascular-kidney-metabolic syndrome",
  "hemoglobina glucosilada": "glycated hemoglobin", "hba1c": "glycated hemoglobin",
  "monitoreo continuo de glucosa": "continuous glucose monitoring", "tasa de filtracion glomerular": "glomerular filtration rate",
  "anemia ferropenica": "anemia, iron-deficiency", "cirrosis hepatica": "liver cirrhosis", "cirrosis": "liver cirrhosis",
  "pancreatitis aguda": "acute pancreatitis", "colecistitis": "cholecystitis", "apendicitis": "appendicitis",
  "hernia inguinal": "inguinal hernia", "sepsis": "sepsis", "choque septico": "septic shock",
  "artritis reumatoide": "rheumatoid arthritis", "lupus eritematoso sistemico": "lupus erythematosus, systemic", "lupus": "lupus erythematosus, systemic",
  "osteoporosis": "osteoporosis", "sarcopenia": "sarcopenia", "fragilidad": "frailty", "adulto mayor": "aged", "adultos mayores": "aged",
  "polifarmacia": "polypharmacy", "deprescripcion": "deprescriptions", "interacciones farmacologicas": "drug interactions",
  "apnea obstructiva del sueno": "sleep apnea, obstructive", "depresion": "depression", "deterioro cognitivo": "cognitive dysfunction",
  "demencia": "dementia", "cancer": "neoplasms", "tuberculosis": "tuberculosis", "dengue": "dengue", "vih": "HIV",
  "hepatitis c": "hepatitis C", "hepatitis b": "hepatitis B",
  "ensayo clinico": "clinical trial", "metaanalisis": "meta-analysis", "guia": "guideline", "guias": "guideline",
  "tratamiento": "therapy", "diagnostico": "diagnosis", "pronostico": "prognosis", "prevencion": "prevention",
  "mortalidad": "mortality", "eventos cardiovasculares": "cardiovascular events", "seguridad": "safety", "eficacia": "efficacy",
  "hipertension": "hypertension", "diabetes": "diabetes mellitus", "nefropatia": "kidney diseases", "anemia": "anemia",
  "embarazo": "pregnancy", "ninos": "child", "mujeres": "women", "hombres": "men", "ancianos": "aged",
  "mexico": "Mexico", "mexicanos": "Mexico", "latinoamerica": "Latin America", "hispanos": "Hispanic or Latino", "latinos": "Hispanic or Latino",
  "efectos adversos": "adverse effects", "dieta": "diet", "ejercicio": "exercise", "ayuno intermitente": "intermittent fasting",
};

const DRUGS = {
  metformina: "metformin", insulina: "insulin", aspirina: "aspirin", "acido acetilsalicilico": "aspirin", paracetamol: "acetaminophen", metamizol: "metamizole", heparina: "heparin", warfarina: "warfarin",
  digoxina: "digoxin", vitamina: "vitamin", levotiroxina: "levothyroxine", estatinas: "statins", estatina: "statin",
  sulfonilureas: "sulfonylurea compounds", glibenclamida: "glyburide", tiazolidinedionas: "thiazolidinediones",
  ezetimiba: "ezetimibe", colchicina: "colchicine", alopurinol: "allopurinol", febuxostat: "febuxostat",
  "acido bempedoico": "bempedoic acid", fenofibrato: "fenofibrate", "omega 3": "omega-3 fatty acids",
  espironolactona: "spironolactone", finerenona: "finerenone", furosemida: "furosemide", clortalidona: "chlorthalidone",
  hidroclorotiazida: "hydrochlorothiazide", amlodipino: "amlodipine", "sacubitrilo/valsartan": "sacubitril valsartan",
  glimepirida: "glimepiride", atorvastatina: "atorvastatin", rosuvastatina: "rosuvastatin", simvastatina: "simvastatin", pravastatina: "pravastatin",
  omeprazol: "omeprazole", pantoprazol: "pantoprazole", esomeprazol: "esomeprazole", losartan: "losartan", telmisartan: "telmisartan", valsartan: "valsartan",
  enalapril: "enalapril", captopril: "captopril", metoprolol: "metoprolol", carvedilol: "carvedilol", bisoprolol: "bisoprolol", clopidogrel: "clopidogrel",
  apixaban: "apixaban", rivaroxaban: "rivaroxaban", dapagliflozina: "dapagliflozin", empagliflozina: "empagliflozin", sitagliptina: "sitagliptin",
  linagliptina: "linagliptin", semaglutida: "semaglutide", dulaglutida: "dulaglutide", liraglutida: "liraglutide", pioglitazona: "pioglitazone",
  glargina: "insulin glargine", prednisona: "prednisone", paracetamol: "acetaminophen", ibuprofeno: "ibuprofen", naproxeno: "naproxen", tramadol: "tramadol",
};

const STOP = new Set(("de del la las el los y o en con sin para por que se su sus al un una unos unas sobre entre mas " +
  "pacientes paciente estudios estudio recientes reciente nuevo nuevos ultimos ultimas busca buscar dame quiero " +
  "evidencia informacion como cual cuales es son hay uso efecto efectos vs versus contra").split(" "));

const strip = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Nombre genérico en inglés para buscar la ficha de la FDA: diccionario, reglas de terminación y variantes.
export function drugNamesEN(nombre) {
  const full = strip(String(nombre || "")).replace(/[^a-z /]/g, " ").replace(/\s+/g, " ").trim();
  const ws = full.split(/[ /]+/).filter(x => x.length > 2 && !/^(de|con|y|sodico|sodica|potasico|clorhidrato|acido)$/.test(x));
  const word = x => DRUGS[x] || drugGuess(x) || x.replace(/ina$/, "in").replace(/ona$/, "one").replace(/ol$/, "ol");
  const first = ws[0] || "";
  return [...new Set([DRUGS[full], ws.map(word).join(" "), drugGuess(first), first.replace(/ina$/, "in"), first.replace(/ina$/, "ine"), first.replace(/a$/, "")].filter(x => x && x.length >= 4))];
}
function drugGuess(w) {
  if (DRUGS[w]) return DRUGS[w];
  if (w.length < 7) return null;
  const rules = [[/azol$/, "azole"], [/ipino$/, "ipine"], [/gliflozina$/, "gliflozin"], [/gliptina$/, "gliptin"], [/statina$/, "statin"], [/glutida$/, "glutide"],
    [/patida$/, "patide"], [/sartan$/, "sartan"], [/prilo?$/, "pril"], [/olol$/, "olol"], [/ona$/, "one"], [/ida$/, "ide"],
    [/ina$/, "ine"], [/ab$/, "ab"]];
  for (const [re, rep] of rules) if (re.test(w)) return w.replace(re, rep);
  return null;
}

// Devuelve { query, unknown }: unknown = palabras que no supo traducir (para avisar al médico).
export function translateQuery(text) {
  let s = " " + strip(text).replace(/[¿?¡!.,;:()"]/g, " ").replace(/\s+/g, " ") + " ";
  const terms = [];
  const keys = Object.keys({ ...PHRASES, ...DRUGS }).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    const re = new RegExp(`\\s${k.replace(/[.*+?^${}()|[\]\\/-]/g, m => "\\" + m)}\\s`, "g");
    if (re.test(s)) {
      const en = PHRASES[k] || DRUGS[k];
      terms.push(en.includes(" ") ? `"${en}"` : en);
      s = s.replace(re, " ");
    }
  }
  const unknown = [];
  for (const w of s.trim().split(" ").filter(Boolean)) {
    if (STOP.has(w) || w.length < 3) continue;
    if (/^\d{4}$/.test(w)) continue;
    const d = drugGuess(w);
    if (d) terms.push(d);
    else { terms.push(w); unknown.push(w); }
  }
  return { query: [...new Set(terms)].join(" AND "), unknown };
}

// ¿El texto parece estar en español? (para decidir si hace falta traducir)
export function looksSpanish(text) {
  const t = strip(text);
  return /[ñáéíóú¿¡]/i.test(text) || /\b(de|del|la|los|las|en|con|para|tratamiento|pacientes|sindrome|diabetes tipo)\b/.test(t);
}

// Fármacos escritos en el caso, por código (respaldo si la IA no los listó): "metformina 850 mg", "glimepirida 4 mg/día".
// Nombres en español del diccionario (sin las clases de fármacos), para enlazar al Vademécum.
export const DRUG_NAMES = Object.keys(DRUGS).filter(k => !/estatinas?$|sulfonilureas|tiazolidinedionas|^vitamina$|omega/.test(k));
export function drugsFromText(text) {
  const out = new Map();
  const t = String(text || "");
  const re = /([A-Za-zÁÉÍÓÚáéíóúñÑ]{5,})(?:\s+(?:de|en))?\s+(\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|g|ui|u)\b(?!\s*\/\s*(?:dl|l|ml)\b)[^,;.\n]{0,25})/gi; // mg/dL o mg/L son laboratorio, no dosis
  let m;
  while ((m = re.exec(t))) {
    const w = strip(m[1]); const en = drugGuess(w);
    if (en && !out.has(en)) out.set(en, { nombre: m[1], generico_en: en, dosis: m[2].trim() });
  }
  for (const [es, en] of Object.entries(DRUGS)) {
    if (!out.has(en) && !/estatinas?|sulfonilureas|tiazolidinedionas|vitamina|omega 3/.test(es) && new RegExp(`\\b${es}\\b`, "i").test(strip(t))) out.set(en, { nombre: es, generico_en: en, dosis: "no indicada" });
  }
  return [...out.values()].slice(0, 10);
}
