// Funciones del consejo y qué modelo cumple cada una.
// La asignación sale del examen de revisores (errores sembrados) si ya se corrió; si no, de una suposición razonable.
// La reputación por uso real (objeciones confirmadas o refutadas por la página) decide cuánto pesa una sola voz.

export const ROLE_IDS = ["seguridad", "farmacologia", "evidencia", "diagnostico", "decision", "integridad"];
export const TASKS = ["verify", "council_b", "council_c", "council_d", "council_e", "council_f"];

// Suposición inicial (antes del examen): lo que exige más conocimiento médico, a los modelos más grandes.
// verify = Qwen 3.8 (Groq); council_b = Gemini Flash-Lite; council_c = GPT-OSS 120B; council_d/e/f = modelos grandes de NVIDIA (con respaldo).
// Primer examen (3 dic 2026): Qwen el mejor en todo y Gemini el más preciso en farmacología.
export const DEFAULT_ASSIGN = { seguridad: "verify", farmacologia: "council_b", diagnostico: "council_d", evidencia: "council_c", decision: "council_e", integridad: "council_f" };

// Tema de cada tipo de observación.
export function catOf(tipo = "") {
  if (/dosis|contraindicacion|interaccion/.test(tipo)) return "farmacologia";
  if (/cita_desviada|frase_no_textual|nivel/.test(tipo)) return "evidencia";
  if (/dato_inventado|contradice_calculo|desconocido/.test(tipo)) return "integridad";
  if (/omision_peligrosa|descartado_sin_dato|contradice_contexto|urgencia/.test(tipo)) return "seguridad";
  if (/termino_incorrecto|diagnostico/.test(tipo)) return "diagnostico";
  return "decision";
}

const KEY_ASSIGN = "ac-roles", KEY_REP = "ac-reputacion", KEY_EXAM = "ac-examen";
const read = (store, k, d) => { try { const v = JSON.parse(store.getItem(k) || "null"); return v ?? d; } catch { return d; } };
const write = (store, k, v) => { try { store.setItem(k, JSON.stringify(v)); } catch { /* almacenamiento lleno o bloqueado */ } };

// Versión del consejo: en la 2 cambiaron los modelos de council_c a council_f (Worker 1.21). Las asignaciones y los
// resultados del examen de esas tareas ya no aplican; los de verify (Qwen) y council_b (Gemini) se conservan.
export const COUNCIL_V = 3; // 3: el examen de hoy mezcló el Worker viejo y el nuevo en las tareas c a f
const SAME_SINCE_V1 = ["verify", "council_b"];
export function getAssign(store) {
  const a = read(store, KEY_ASSIGN, null);
  if (a && a.v === COUNCIL_V && ROLE_IDS.every(r => TASKS.includes(a.map?.[r]))) return a;
  return { map: { ...DEFAULT_ASSIGN }, source: "suposicion" };
}
export const setAssign = (store, map, source, extra = {}) => write(store, KEY_ASSIGN, { v: COUNCIL_V, map, source, date: new Date().toISOString().slice(0, 10), ...extra });
export const resetAssign = store => { try { store.removeItem(KEY_ASSIGN); } catch { /* nada */ } };

// Reputación por modelo y tema: aciertos y errores ponderados. Puntaje = (aciertos+1)/(aciertos+errores+2).
export function repGet(store) { return read(store, KEY_REP, {}); }
export function repUpdate(store, model, cat, good, w = 1) {
  if (!model || !cat) return;
  const r = repGet(store); r[model] = r[model] || {}; const c = r[model][cat] = r[model][cat] || { ok: 0, bad: 0 };
  c[good ? "ok" : "bad"] = Math.round((c[good ? "ok" : "bad"] + w) * 10) / 10;
  write(store, KEY_REP, r);
}
// Reputación del examen: aciertos y objeciones falsas de cada modelo por tema (se suman a la del uso real).
const KEY_EXREP = "ac-reputacion-examen";
export function repSeedFromExam(store, detail) {
  const r = {}; for (const t of Object.keys(detail || {})) { const m = detail[t].model; if (!m) continue; r[m] = r[m] || {};
    for (const [cat, x] of Object.entries(detail[t].d)) { const c = r[m][cat] = r[m][cat] || { ok: 0, bad: 0 }; c.ok += x.tp; c.bad += x.fp; } }
  write(store, KEY_EXREP, r);
}
// Puntaje para el veto: solo cuentan aciertos frente a objeciones falsas (omitir no hace daño al vetar).
export function repScore(store, model, cat) {
  const a = repGet(store)?.[model]?.[cat], b = read(store, KEY_EXREP, {})?.[model]?.[cat];
  if (!a && !b) return null;
  const ok = (a?.ok || 0) + (b?.ok || 0), bad = (a?.bad || 0) + (b?.bad || 0);
  return (ok + 1) / (ok + bad + 2);
}
export const repReset = store => { try { store.removeItem(KEY_REP); } catch { /* nada */ } };
export const repExamGet = store => read(store, KEY_EXREP, {});

// Examen guardado (para continuar donde se quedó).
export function examGet(store) {
  const e = read(store, KEY_EXAM, { results: {} });
  if (e.v === COUNCIL_V) return e;
  const kept = Object.fromEntries(Object.entries(e.results || {}).filter(([t]) => SAME_SINCE_V1.includes(t)));
  return { v: COUNCIL_V, results: kept };
}
export const examSet = (store, v) => write(store, KEY_EXAM, { ...v, v: COUNCIL_V });
export const examReset = store => { try { store.removeItem(KEY_EXAM); } catch { /* nada */ } };

// Peso de cada función: un error de seguridad o de fármacos daña más; esas funciones van primero a los mejores.
export const ROLE_WEIGHT = { seguridad: 1.5, farmacologia: 1.5, diagnostico: 1.2, evidencia: 1, decision: 1, integridad: 1 };
// Mejor asignación rol→tarea: prueba todas las permutaciones (6! = 720) y maximiza la suma ponderada de puntajes.
export function bestAssignment(scores, tasks = TASKS) {
  const roles = ROLE_IDS; let best = null, bestSum = -Infinity;
  const perm = (arr, k = 0) => {
    if (k === arr.length) {
      const sum = roles.reduce((t, r, i) => t + (scores[arr[i]]?.[r] ?? 0) * (ROLE_WEIGHT[r] || 1), 0);
      if (sum > bestSum) { bestSum = sum; best = arr.slice(); }
      return;
    }
    for (let i = k; i < arr.length; i++) { [arr[k], arr[i]] = [arr[i], arr[k]]; perm(arr, k + 1); [arr[k], arr[i]] = [arr[i], arr[k]]; }
  };
  const pool = tasks.slice(0, roles.length);
  if (pool.length < roles.length) return null;
  perm(pool.slice());
  return Object.fromEntries(roles.map((r, i) => [r, best[i]]));
}
