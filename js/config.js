// Configuración del sitio.
// WORKER_URL: la dirección de tu Cloudflare Worker (paso 3 de la guía), sin "/" al final.
// Ya viene fija: en un equipo nuevo solo hace falta el código, que llega con el enlace personal (#k=…).
export const DEFAULTS = {
  WORKER_URL: "https://asistente-clinico.makidavher.workers.dev",
  YEARS_EVIDENCE: 5,        // ventana de búsqueda para guías y estudios
  YEARS_FRONTIER: 2,        // ventana para "Novedades"
  COUNTRY: "Mexico",        // país que se prioriza al listar ensayos clínicos
  MAX_EVIDENCE_FOR_AI: 10,  // artículos que se envían a la IA (más = más tokens)
};

const KEY = "asistente-clinico-ajustes";

export function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { /* almacenamiento no disponible */ }
  const s = { ...DEFAULTS, ...saved };
  if (!s.WORKER_URL) s.WORKER_URL = DEFAULTS.WORKER_URL;
  return s;
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; }
}
