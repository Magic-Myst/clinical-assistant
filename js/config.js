// Configuración del sitio.
// WORKER_URL: la dirección de tu Cloudflare Worker (paso 3 de la guía), sin "/" al final.
// También se puede escribir desde la pestaña "Ajustes" de la página sin tocar este archivo.
export const DEFAULTS = {
  WORKER_URL: "",           // ej. "https://asistente-clinico.tu-usuario.workers.dev"
  YEARS_EVIDENCE: 5,        // ventana de búsqueda para guías y estudios
  YEARS_FRONTIER: 2,        // ventana para "Novedades"
  COUNTRY: "Mexico",        // país que se prioriza al listar ensayos clínicos
  MAX_EVIDENCE_FOR_AI: 10,  // artículos que se envían a la IA (más = más tokens)
};

const KEY = "asistente-clinico-ajustes";

export function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { /* almacenamiento no disponible */ }
  return { ...DEFAULTS, ...saved };
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; }
}
