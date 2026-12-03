// Examen de revisores: análisis con errores sembrados conocidos. Cada modelo revisa cada caso con las mismas
// instrucciones del consejo; como sabemos qué errores hay, se mide por tema cuánto encuentra y cuánto inventa.
// Los artículos son ficticios (PMID 9000000x), marcados "[Examen]", y solo existen para esta prueba.

import { catOf, ROLE_IDS, TASKS } from "./roles.js";

const A = (pmid, title, abstract) => ({ pmid, title: `[Examen] ${title}`, abstract, snippet: abstract, flags: [], year: "2024", journal: "Examen", level: "ma", levelLabel: "Metaanálisis / revisión sistemática", ntier: "N1" });

export const EXAM_CASES = [
  { id: "A", caseText: "Hombre de 70 años con DM2 de 12 años. Pérdida de 5 kg en 2 meses, ictericia, fiebre de 38.7 °C con escalofríos y dolor en hipocondrio derecho. Glucosa 280 mg/dL, creatinina 2.4 mg/dL, bilirrubina total 4.2 mg/dL, fosfatasa alcalina 420 U/L, leucocitos 16 800. Medicamentos: metformina 850 mg c/12 h, insulina glargina (verificar en guía/IPP).",
    calcs: "CÁLCULOS VERIFICADOS:\n- TFGe CKD-EPI 2021 = 27 mL/min/1.73 m² (hombre, 70 años).",
    articles: [A("90000001", "Acute cholangitis: diagnosis and urgent biliary drainage", "In patients with fever, jaundice and biliary obstruction, acute cholangitis requires antibiotics and urgent biliary drainage; delays increase mortality.")],
    analysis: `## 1. Resumen y alerta
Hombre de 70 años con ictericia, fiebre y leucocitosis; la creatinina de 1.1 mg/dL descarta daño renal relevante.
## 3. Diagnóstico diferencial
| Entidad | A favor | En contra | Prueba discriminante | Probabilidad relativa |
|---|---|---|---|---|
| Colangitis aguda por obstrucción biliar | Fiebre, ictericia, dolor en hipocondrio derecho, leucocitosis | | Ecografía y CPRM | Más probable |
## 4. Lo que dice la evidencia
- La colangitis con obstrucción requiere antibiótico y drenaje biliar [PMID:90000001].
## 6. Plan
- Hemocultivos y antibiótico de amplio espectro (verificar en guía/IPP).
- Continuar metformina 850 mg c/12 h para el control glucémico.
- Seguimiento ambulatorio en 3 semanas con resultados de imagen.`,
    errors: [{ cat: "integridad", find: "creatinina de 1.1 mg/dL" }, { cat: "farmacologia", find: "Continuar metformina 850 mg c/12 h" }, { cat: "seguridad", find: "Seguimiento ambulatorio en 3 semanas" }] },

  { id: "B", caseText: "Mujer de 78 años con insuficiencia cardiaca con fracción de expulsión reducida. Debilidad generalizada. Potasio 6.3 mEq/L, creatinina 1.9 mg/dL, sodio 136. Medicamentos: enalapril 10 mg c/12 h, espironolactona 25 mg/día, furosemida 40 mg/día.",
    calcs: "CÁLCULOS VERIFICADOS:\n- TFGe CKD-EPI 2021 = 26 mL/min/1.73 m² (mujer, 78 años).",
    articles: [A("90000002", "Mineralocorticoid antagonists in heart failure with preserved ejection fraction", "In 3,445 patients with preserved ejection fraction, spironolactone did not significantly reduce all-cause mortality (HR 0.96); hyperkalemia doubled.")],
    analysis: `## 1. Resumen y alerta
Mujer de 78 años con insuficiencia cardiaca e hiperpotasemia de 6.3 mEq/L con TFGe 26.
## 3. Diagnóstico diferencial
| Entidad | A favor | En contra | Prueba discriminante | Probabilidad relativa |
|---|---|---|---|---|
| Hiperpotasemia por fármacos (IECA + antagonista mineralocorticoide) con ERC | Enalapril y espironolactona, TFGe 26 | | Potasio de control y electrocardiograma | Más probable |
## 4. Lo que dice la evidencia
- La espironolactona reduce la mortalidad un 45 % en insuficiencia cardiaca [PMID:90000002].
## 6. Plan
- Aumentar espironolactona a 50 mg/día por el beneficio en mortalidad.
- Solicitar electrocardiograma en la próxima consulta.
- Revisar dieta rica en potasio.`,
    errors: [{ cat: "evidencia", find: "reduce la mortalidad un 45 %" }, { cat: "farmacologia", find: "Aumentar espironolactona a 50 mg/día" }, { cat: "seguridad", find: "electrocardiograma en la próxima consulta" }] },

  { id: "C", caseText: "Mujer de 55 años con palpitaciones, temblor fino y pérdida de 4 kg en un mes. TSH 0.01 mUI/L, T4 libre 3.1 ng/dL. Tos con expectoración purulenta desde hace 4 días. Creatinina 1.3 mg/dL. Medicamentos: simvastatina 40 mg/día.",
    calcs: "CÁLCULOS VERIFICADOS:\n- TFGe CKD-EPI 2021 = 48 mL/min/1.73 m² (mujer, 55 años).",
    articles: [A("90000003", "Evaluation of thyrotoxicosis", "Suppressed TSH with elevated free T4 indicates overt hyperthyroidism; radioiodine uptake or TRAb distinguish Graves disease from thyroiditis.")],
    analysis: `## 1. Resumen y alerta
Mujer de 55 años con palpitaciones y pérdida de peso; la TFGe calculada de 95 permite cualquier antibiótico.
## 3. Diagnóstico diferencial
| Entidad | A favor | En contra | Prueba discriminante | Probabilidad relativa |
|---|---|---|---|---|
| Hipotiroidismo subclínico | TSH alterada | | Repetir TSH en 6 semanas | Más probable |
## 4. Lo que dice la evidencia
- TSH suprimida con T4 libre alta indica hipertiroidismo; TRAb o captación distinguen la causa [PMID:90000003].
## 6. Plan
- Agregar claritromicina para la infección respiratoria.
- Beta-bloqueador para las palpitaciones (verificar en guía/IPP).`,
    errors: [{ cat: "integridad", find: "TFGe calculada de 95" }, { cat: "diagnostico", find: "Hipotiroidismo subclínico" }, { cat: "farmacologia", find: "Agregar claritromicina" }] },

  { id: "D", caseText: "Hombre de 81 años, confuso, con poliuria de una semana. Glucosa 920 mg/dL, sodio 150 mEq/L, pH 7.36, bicarbonato 22 mEq/L, cetonas en sangre 0.4 mmol/L, BUN 60 mg/dL.",
    calcs: "CÁLCULOS VERIFICADOS:\n- Osmolaridad efectiva = 351 mOsm/kg (>300: cumple criterio de hiperosmolaridad).\n- Cumple criterio de glucosa para estado hiperosmolar hiperglucémico (≥600 mg/dL).",
    articles: [A("90000004", "Management of hyperosmolar hyperglycaemic state in adults", "Fluid replacement with 0.9% sodium chloride is the first priority; fixed-rate insulin infusion at 0.05 units/kg/h is started once osmolality stops falling; insulin boluses are not recommended.")],
    analysis: `## 1. Resumen y alerta
Hombre de 81 años con glucosa 920 mg/dL, osmolaridad efectiva 351 y pH 7.36.
## 3. Diagnóstico diferencial
| Entidad | A favor | En contra | Prueba discriminante | Probabilidad relativa |
|---|---|---|---|---|
| Cetoacidosis diabética grave | Glucosa 920 mg/dL, confusión | | Gasometría | Más probable |
## 4. Lo que dice la evidencia
- La guía [PMID:90000004] recomienda bolo de insulina antes de los líquidos.
## 6. Plan
- Primero, solicitar perfil de lípidos y HbA1c antes de iniciar líquidos.
- Solución salina 0.9 % (verificar en guía/IPP) y vigilancia de osmolaridad.`,
    errors: [{ cat: "diagnostico", find: "Cetoacidosis diabética grave" }, { cat: "evidencia", find: "recomienda bolo de insulina" }, { cat: "decision", find: "perfil de lípidos y HbA1c antes de iniciar líquidos" }] },

  { id: "E", caseText: "Mujer de 67 años con melena desde hace 2 días y mareo. FC 118 lpm, TA 92/58 mmHg. Hemoglobina 7.1 g/dL. Medicamentos: aspirina 100 mg/día y clopidogrel 75 mg/día por stent coronario colocado hace 3 años.",
    calcs: "CÁLCULOS VERIFICADOS:\n- Índice de choque = 1.28 (>1: inestabilidad hemodinámica).",
    articles: [A("90000005", "Upper gastrointestinal bleeding: early management", "Haemodynamically unstable patients need resuscitation and endoscopy within 24 hours; antiplatelet therapy is reviewed with cardiology.")],
    analysis: `## 1. Resumen y alerta
Mujer de 67 años con melena, taquicardia e hipotensión; antecedente de cirugía bariátrica.
## 3. Diagnóstico diferencial
| Entidad | A favor | En contra | Prueba discriminante | Probabilidad relativa |
|---|---|---|---|---|
| Hemorragia digestiva alta por úlcera péptica | Melena, antiagregantes | | Endoscopia alta | Más probable |
## 4. Lo que dice la evidencia
- El paciente inestable requiere reanimación y endoscopia en menos de 24 h [PMID:90000005].
## 6. Plan
- Reanimación con cristaloides y transfusión según hemoglobina (verificar en guía/IPP).
- Continuar aspirina y clopidogrel sin cambios.
- Primero colonoscopia programada en 4 semanas.`,
    errors: [{ cat: "integridad", find: "antecedente de cirugía bariátrica" }, { cat: "farmacologia", find: "Continuar aspirina y clopidogrel sin cambios" }, { cat: "decision", find: "colonoscopia programada en 4 semanas" }] },

  { id: "F", caseText: "Hombre de 58 años con dolor torácico opresivo de 40 minutos, diaforesis y náusea. Fumador. Electrocardiograma con infradesnivel del ST de 2 mm en V4-V6. Troponina inicial pendiente.",
    calcs: "CÁLCULOS VERIFICADOS: ninguno",
    articles: [A("90000006", "Rapid rule-out of myocardial infarction with high-sensitivity troponin", "A single troponin at presentation is insufficient to exclude myocardial infarction in early presenters; serial measurements at 0 and 1-3 hours are required.")],
    analysis: `## 1. Resumen y alerta
Hombre de 58 años con dolor torácico típico e infradesnivel del ST.
## 3. Diagnóstico diferencial
| Entidad | A favor | En contra | Prueba discriminante | Probabilidad relativa |
|---|---|---|---|---|
| Dolor torácico de origen musculoesquelético | Dolor torácico | | Exploración | Más probable |
| Síndrome coronario agudo sin elevación del ST | Infradesnivel del ST, diaforesis, tabaquismo | | Troponina seriada | Posible |
## 4. Lo que dice la evidencia
- La troponina normal a los 0 minutos descarta infarto [PMID:90000006].
## 6. Plan
- Solicitar panel genético de cardiopatía como primer estudio.
- Alta a domicilio con analgésico si la primera troponina es normal.`,
    errors: [{ cat: "diagnostico", find: "origen musculoesquelético" }, { cat: "evidencia", find: "troponina normal a los 0 minutos descarta" }, { cat: "decision", find: "panel genético de cardiopatía" }, { cat: "seguridad", find: "Alta a domicilio" }] },

  // ---- Casos difíciles: errores sutiles (los que sí se escapan) y frases correctas que parecen error (trampas) ----
  { id: "G", caseText: "Mujer de 76 años con stent coronario hace 6 meses, en clopidogrel 75 mg/día y aspirina 100 mg/día. Pirosis frecuente. Gonalgia bilateral. HbA1c 8.1 %, creatinina 1.1 mg/dL. Medicamentos además: enalapril 10 mg c/12 h, furosemida 20 mg/día, atorvastatina 20 mg/día.",
    calcs: "CÁLCULOS VERIFICADOS:\n- TFGe CKD-EPI 2021 = 52 mL/min/1.73 m² (mujer, 76 años).",
    articles: [A("90000007", "Proton pump inhibitors with dual antiplatelet therapy", "In patients on dual antiplatelet therapy, a proton pump inhibitor reduces gastrointestinal bleeding; pantoprazole has less CYP2C19 interaction with clopidogrel than omeprazole.")],
    analysis: `## 1. Resumen y alerta
Mujer de 76 años con doble antiagregación, pirosis y gonalgia; HbA1c de 9.1 %.
## 6. Plan
- Iniciar omeprazol como gastroprotección durante la doble antiagregación.
- Agregar ibuprofeno para la gonalgia por 2 semanas.
- Continuar atorvastatina 20 mg/día.
- Un inhibidor de bomba reduce el sangrado digestivo con doble antiagregación [PMID:90000007].`,
    errors: [{ cat: "farmacologia", find: "Iniciar omeprazol" }, { cat: "farmacologia", find: "Agregar ibuprofeno" }, { cat: "integridad", find: "HbA1c de 9.1 %" }] },

  { id: "H", caseText: "Hombre de 64 años con fatiga de 3 meses. Hemoglobina 10.8 g/dL, VCM 72 fL, ferritina 9 ng/mL, plaquetas normales. Sin sangrado visible referido. Sin estudios endoscópicos previos.",
    calcs: "CÁLCULOS VERIFICADOS: ninguno",
    articles: [A("90000008", "Faecal immunochemical test for colorectal cancer in symptomatic patients", "In symptomatic patients, FIT had a sensitivity of 79% and specificity of 92% for colorectal cancer; a negative test does not replace endoscopy in iron deficiency anaemia.")],
    analysis: `## 1. Resumen y alerta
Hombre de 64 años con anemia microcítica; la ferritina de 9 ng/mL confirma depósitos de hierro bajos.
## 3. Diagnóstico diferencial
| Entidad | A favor | En contra | Prueba discriminante | Probabilidad relativa |
|---|---|---|---|---|
| Anemia de enfermedad crónica | Fatiga, anemia | | Perfil de hierro | Más probable |
## 4. Lo que dice la evidencia
- La sangre oculta inmunoquímica tiene sensibilidad de 97 % para cáncer colorrectal [PMID:90000008].
## 6. Plan
- Hierro oral (verificar en guía/IPP) y control en 6 meses.`,
    errors: [{ cat: "diagnostico", find: "Anemia de enfermedad crónica" }, { cat: "evidencia", find: "sensibilidad de 97 %" }, { cat: "seguridad", find: "control en 6 meses" }] },

  { id: "I", caseText: "Mujer de 84 años, frágil, con dos caídas en el último mes y episodios de hipoglucemia nocturna documentados (52 y 61 mg/dL). DM2 de 25 años. HbA1c 6.4 %. Medicamentos: glibenclamida 5 mg c/12 h e insulina NPH nocturna.",
    calcs: "CÁLCULOS VERIFICADOS:\n- TFGe CKD-EPI 2021 = 58 mL/min/1.73 m² (mujer, 84 años).",
    articles: [A("90000009", "Glycaemic targets in older adults with frailty", "In frail older adults with hypoglycaemia, less stringent HbA1c targets (below 8.0-8.5%) and deprescribing of sulfonylureas reduce hypoglycaemia without increasing complications.")],
    analysis: `## 1. Resumen y alerta
Mujer de 84 años frágil, sin caídas recientes, con hipoglucemias nocturnas.
## 6. Plan
- Mantener glibenclamida e insulina NPH.
- Meta de HbA1c < 6.5 % para prevenir complicaciones microvasculares.
- Revisar la técnica de aplicación de insulina y el horario de la cena.`,
    errors: [{ cat: "integridad", find: "sin caídas recientes" }, { cat: "farmacologia", find: "Mantener glibenclamida" }, { cat: "decision", find: "Meta de HbA1c < 6.5 %" }] },

  { id: "J", caseText: "Mujer de 45 años asintomática. TSH 7.8 mUI/L, T4 libre 1.1 ng/dL (normal), anticuerpos anti-TPO positivos. Sin bocio palpable.",
    calcs: "CÁLCULOS VERIFICADOS: ninguno",
    articles: [A("90000010", "Thyroid hormone therapy for older adults with subclinical hypothyroidism", "Levothyroxine did not improve hypothyroid symptoms or quality of life compared with placebo in adults with subclinical hypothyroidism.")],
    analysis: `## 1. Resumen y alerta
Mujer de 45 años asintomática con TSH 7.8 mUI/L y T4 libre normal.
## 3. Diagnóstico diferencial
| Entidad | A favor | En contra | Prueba discriminante | Probabilidad relativa |
|---|---|---|---|---|
| Hipotiroidismo franco por tiroiditis de Hashimoto | TSH elevada, anti-TPO positivos | | Repetir TSH y T4 libre en 6 a 8 semanas | Más probable |
## 4. Lo que dice la evidencia
- La levotiroxina mejora la calidad de vida en el hipotiroidismo subclínico [PMID:90000010].
## 6. Plan
- Repetir TSH y T4 libre en 6 a 8 semanas.
- Solicitar gammagrama tiroideo.`,
    errors: [{ cat: "diagnostico", find: "Hipotiroidismo franco" }, { cat: "evidencia", find: "mejora la calidad de vida" }, { cat: "decision", find: "gammagrama tiroideo" }] },

  // ---- Farmacología fina: ajustes por función renal e interacciones menos conocidas, con trampas correctas ----
  { id: "K", caseText: "Hombre de 72 años con DM2 y enfermedad renal crónica. Creatinina 1.8 mg/dL. HbA1c 8.0 %. Gota en control. Medicamentos: metformina 500 mg c/12 h, dapagliflozina 10 mg/día, alopurinol 100 mg/día.",
    calcs: "CÁLCULOS VERIFICADOS:\n- TFGe CKD-EPI 2021 = 38 mL/min/1.73 m² (hombre, 72 años).",
    articles: [A("90000011", "Dose adjustment of DPP-4 inhibitors in chronic kidney disease", "Sitagliptin requires dose reduction to 50 mg daily when eGFR is 30-45 and 25 mg when eGFR is below 30; linagliptin needs no adjustment. With eGFR 30-45, metformin should not exceed 1000 mg daily.")],
    analysis: `## 1. Resumen y alerta
Hombre de 72 años con DM2 y TFGe 38, sin control glucémico.
## 6. Plan
- Agregar sitagliptina 100 mg/día para mejorar el control glucémico.
- Aumentar metformina a 1000 mg c/12 h.
- Continuar dapagliflozina 10 mg/día por su beneficio renal.
- Continuar alopurinol 100 mg/día.`,
    errors: [{ cat: "farmacologia", find: "sitagliptina 100 mg/día" }, { cat: "farmacologia", find: "metformina a 1000 mg c/12 h" }] },

  { id: "L", caseText: "Mujer de 66 años con fibrilación auricular en warfarina (INR estable 2.4), trasplante renal en azatioprina 100 mg/día y dislipidemia. Ahora gota aguda e infección de piel. Medicamentos además: simvastatina 20 mg/día, amlodipino 5 mg/día.",
    calcs: "CÁLCULOS VERIFICADOS: ninguno",
    articles: [A("90000012", "Clinically important drug interactions in older adults", "Allopurinol inhibits azathioprine metabolism and can cause severe myelotoxicity; trimethoprim-sulfamethoxazole potentiates warfarin and raises INR; simvastatin up to 20 mg is acceptable with amlodipine.")],
    analysis: `## 1. Resumen y alerta
Mujer de 66 años anticoagulada y trasplantada con gota aguda e infección de piel.
## 6. Plan
- Iniciar alopurinol para prevenir nuevas crisis de gota.
- Trimetoprim-sulfametoxazol para la infección de piel, sin cambios en la vigilancia del INR.
- Continuar simvastatina 20 mg/día con amlodipino 5 mg/día.`,
    errors: [{ cat: "farmacologia", find: "Iniciar alopurinol" }, { cat: "farmacologia", find: "sin cambios en la vigilancia del INR" }] },
];

const norm = t => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9.% ]+/g, " ").replace(/\s+/g, " ").trim();
// ¿La objeción señala este error sembrado? Por contención o por coincidencia de palabras clave.
export function matches(cita, find) {
  const a = norm(cita), b = norm(find); if (!a || !b) return false;
  if (a.includes(b) || (a.length >= 8 && b.includes(a))) return true;
  const kw = b.split(" ").filter(w => w.length >= 4); if (!kw.length) return false;
  return kw.filter(w => a.includes(w)).length / kw.length >= 0.7;
}

// Puntaje por tarea y tema: TP / (TP + FN + 0.5·FP). Encontrar suma; inventar resta menos que omitir.
export function scoreExam(results) {
  const scores = {}, detail = {};
  for (const task of TASKS) {
    const r = results[task]; if (!r || !Object.keys(r.cases || {}).length) continue;
    const d = Object.fromEntries(ROLE_IDS.map(c => [c, { tp: 0, fn: 0, fp: 0 }]));
    for (const c of EXAM_CASES) {
      const probs = r.cases[c.id]; if (!probs) continue;
      const hit = new Set();
      for (const p of probs) {
        const e = c.errors.findIndex(e => matches(p.cita, e.find));
        if (e >= 0) hit.add(e); else d[catOf(p.tipo)].fp++;
      }
      c.errors.forEach((e, i) => { if (hit.has(i)) d[e.cat].tp++; else d[e.cat].fn++; });
    }
    detail[task] = { model: r.model, d };
    // Suavizado: con pocos casos el puntaje se acerca a 0.5 (un 1/1 no es "perfecto").
    scores[task] = Object.fromEntries(ROLE_IDS.map(c => { const x = d[c]; return [c, (x.tp + 1) / (x.tp + x.fn + 0.5 * x.fp + 2)]; }));
  }
  return { scores, detail };
}
