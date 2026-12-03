// Vademécum, sin IA. Fuente principal: Compendio Nacional de Insumos para la Salud (Consejo de Salubridad General,
// publicado en el DOF), convertido y actualizado cada semana por la tarea de GitHub (data/cnis.json). Respaldos: ficha
// de la FDA (EE. UU., en inglés) y ficha técnica europea de CIMA (AEMPS, España).
// --- Ficha europea (CIMA): ---
// Búsqueda por nombre comercial, por sal (principio activo) o por indicación (texto de la sección 4.1 de la ficha).
// Todo es código: lo que se muestra es el texto oficial de la ficha, no un resumen de un modelo.
export const CIMA = "https://cima.aemps.es/cima/rest/";
export const CIMA_WEB = nreg => `https://cima.aemps.es/cima/publico/detalle.html?nregistro=${encodeURIComponent(nreg)}`;
export const CIMA_FT_HTML = nreg => `https://cima.aemps.es/cima/dochtml/ft/${encodeURIComponent(nreg)}/FichaTecnica.html`;
export const COFEPRIS_VISOR = "https://tramiteselectronicos02.cofepris.gob.mx/BRSDM/";

// Secciones clínicas de la ficha técnica (formato europeo QRD), en el orden en que se muestran.
export const SECTIONS = [
  ["4.1", "Indicaciones"], ["4.2", "Dosis y administración"], ["4.3", "Contraindicaciones"], ["4.4", "Advertencias y precauciones"],
  ["4.5", "Interacciones"], ["4.6", "Embarazo y lactancia"], ["4.7", "Conducción de vehículos"], ["4.8", "Efectos adversos"], ["4.9", "Sobredosis"],
];

const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// Agrupa las presentaciones por sal (VTM): "metformina" junta Dianben, Metformina Normon, etc.
// El representante de cada grupo es el de referencia (no genérico), comercializado y con ficha por secciones.
export function groupBySalt(items) {
  const groups = new Map();
  for (const m of items || []) {
    if (!m || !m.nregistro) continue;
    const salt = m.vtm?.nombre || (m.principiosActivos || []).map(p => p.nombre).join(" + ") || m.nombre;
    const k = norm(salt);
    if (!groups.has(k)) groups.set(k, { salt, items: [] });
    groups.get(k).items.push(m);
  }
  const score = m => (m.comerc ? 4 : 0) + ((m.docs || []).some(d => d.tipo === 1 && d.secc) ? 2 : 0) + (m.generico ? 0 : 1);
  return [...groups.values()].map(g => {
    const items = [...g.items].sort((a, b) => score(b) - score(a));
    const brands = [...new Set(items.filter(m => !m.generico).map(m => brandOf(m.nombre)))].filter(Boolean).slice(0, 8);
    return { salt: g.salt, rep: items[0], items, brands, count: items.length };
  }).sort((a, b) => b.count - a.count);
}
// "DIANBEN 850 mg COMPRIMIDOS RECUBIERTOS CON PELÍCULA" → "Dianben"
export function brandOf(name) {
  const w = String(name || "").split(/\s+\d|\s+(?:comprimidos|cápsulas|capsulas|solución|solucion|polvo|suspensión|suspension|inyectable|crema|gel|parches|sobres)\b/i)[0].trim();
  return w ? w.toLowerCase().replace(/(^|[\s-])\p{L}/gu, c => c.toUpperCase()) : "";
}

// Limpia el HTML de la ficha: solo etiquetas de texto y tablas, sin atributos (salvo colspan/rowspan), sin scripts ni imágenes.
const KEEP = new Set(["P", "UL", "OL", "LI", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "B", "STRONG", "I", "EM", "BR", "SUP", "SUB", "U", "H4", "H5", "H6"]);
export function sanitizeFicha(html, doc) {
  const d = (doc || new DOMParser()).parseFromString(`<div>${html || ""}</div>`, "text/html");
  const root = d.body.firstChild;
  const walk = node => {
    for (const ch of [...node.childNodes]) {
      if (ch.nodeType === 8) { ch.remove(); continue; }
      if (ch.nodeType !== 1) continue;
      if (/^(SCRIPT|STYLE|IMG|IFRAME|OBJECT|EMBED|LINK|META|FORM|INPUT|BUTTON|SVG)$/.test(ch.tagName)) { ch.remove(); continue; }
      walk(ch);
      if (!KEEP.has(ch.tagName)) { ch.replaceWith(...ch.childNodes); continue; }
      for (const a of [...ch.attributes]) if (!/^(colspan|rowspan)$/i.test(a.name)) ch.removeAttribute(a.name);
    }
  };
  walk(root);
  for (const t of root.querySelectorAll("table")) { const w = d.createElement("div"); w.className = "table-wrap"; t.replaceWith(w); w.append(t); }
  for (const h of root.querySelectorAll("h4,h5,h6")) { const p = d.createElement("p"); const b = d.createElement("strong"); b.append(...h.childNodes); p.append(b); h.replaceWith(p); }
  return root.innerHTML.trim();
}

// Respuesta de docSegmentado: puede llegar como lista JSON de secciones, como un objeto o como HTML.
export function parseSections(text) {
  let j = null; try { j = JSON.parse(text); } catch { /* HTML */ }
  const list = Array.isArray(j) ? j : j && Array.isArray(j.secciones) ? j.secciones : j && j.contenido ? [j] : [];
  const out = new Map();
  for (const s of list) if (s && s.seccion) out.set(String(s.seccion), { title: s.titulo || "", html: s.contenido || "" });
  if (!list.length && /<\w/.test(text || "")) out.set("*", { title: "", html: text });
  return out;
}

export function createVademecum({ getText, searchInFicha }) {
  const json = async url => JSON.parse(await getText(url, "cima"));
  const listOf = j => Array.isArray(j?.resultados) ? j.resultados : Array.isArray(j) ? j : [];
  async function byName(q) { return listOf(await json(`${CIMA}medicamentos?nombre=${encodeURIComponent(q)}&comerc=1&autorizados=1`)); }
  async function bySalt(q) { return listOf(await json(`${CIMA}medicamentos?practiv1=${encodeURIComponent(q)}&comerc=1&autorizados=1`)); }
  async function byIndication(q) { return listOf(JSON.parse(await searchInFicha("4.1", q))).filter(m => m.comerc !== false); }

  // mode: auto (nombre y, si no hay, sal), nombre, sal, indicacion
  async function search(q, mode = "auto") {
    q = String(q || "").trim(); if (q.length < 3) return { groups: [], how: "" };
    let items = [], how = "";
    if (mode === "indicacion") { items = await byIndication(q); how = `indicación que contiene «${q}» (sección 4.1 de la ficha técnica)`; }
    else if (mode === "sal") { items = await bySalt(q); how = `sal (principio activo) «${q}»`; }
    else {
      items = await byName(q); how = `nombre «${q}»`;
      if (mode === "auto") {
        const salts = await bySalt(q).catch(() => []); const seen = new Set(items.map(m => m.nregistro));
        for (const m of salts) if (!seen.has(m.nregistro)) items.push(m);
        if (salts.length) how = `nombre comercial o sal «${q}»`;
      }
    }
    return { groups: groupBySalt(items), how, total: items.length };
  }

  async function detail(nregistro) {
    const [med, secs] = await Promise.allSettled([
      json(`${CIMA}medicamento?nregistro=${encodeURIComponent(nregistro)}`),
      getText(`${CIMA}docSegmentado/contenido/1?nregistro=${encodeURIComponent(nregistro)}`, "cima"),
    ]);
    const m = med.status === "fulfilled" ? med.value : null;
    const sections = secs.status === "fulfilled" ? parseSections(secs.value) : new Map();
    return { med: m, sections, ftPdf: (m?.docs || []).find(d => d.tipo === 1)?.url || "", ftHtml: CIMA_FT_HTML(nregistro), web: CIMA_WEB(nregistro) };
  }
  return { search, detail };
}

// ---------- Enlaces desde otras secciones: nombres de fármacos en un texto ----------
// Raíces de denominaciones comunes internacionales (DCI) en español: atrapan fármacos que no están en el diccionario.
const INN_STEMS = /(?<!\p{L})(\p{L}{2,}(?:gliflozina|gliptina|glutida|sartán|sartan|pril|olol|statina|dipino|prazol|mab|cilina|micina|floxacino|tiazida|semida|parina|xabán|xaban|gatrán|gatran|tidina|azepam|azolam|oxetina|pramina|triptán|triptan|lukast|vudina|navir|asvir|previr|ciclovir|conazol|tinib|zumab|ximab|cumab))(?!\p{L})/giu;
export function findDrugNames(text, known = []) {
  const found = new Map();
  const t = String(text || "");
  for (const k of known) { if (!k || k.length < 4) continue; const re = new RegExp(`(?<!\\p{L})${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`, "iu"); const m = t.match(re); if (m && !found.has(norm(k))) found.set(norm(k), m[0]); }
  for (const m of t.matchAll(INN_STEMS)) if (!found.has(norm(m[1]))) found.set(norm(m[1]), m[1]);
  return [...found.values()];
}


// ---------- México: Compendio Nacional de Insumos para la Salud (CNIS) ----------
export const fold = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export const EMBARAZO = { A: "A: estudios controlados no muestran riesgo", B: "B: sin evidencia de riesgo en humanos", C: "C: no se puede descartar riesgo; usar si el beneficio lo justifica",
  D: "D: evidencia de riesgo fetal; solo si el beneficio supera el riesgo", X: "X: contraindicado en el embarazo" };
// Tipos de medicamento: cómo los escribe el médico (alias) y cómo reconocer a sus miembros (por la terminación de la DCI
// o por nombre). Si un tipo no está aquí, se busca la frase en la sección «Generalidades» (mecanismo) del Compendio.
export const CLASSES = [
  ["Inhibidores de DPP-4 (gliptinas)", /\b(i?dpp-?4|dpp ?iv|gliptinas?|dipeptidil)/, /gliptina/],
  ["Inhibidores de SGLT2 (gliflozinas)", /\b(i?sglt-?2|gliflozinas?|cotransportador)/, /gliflozina/],
  ["Agonistas del receptor de GLP-1", /\b(glp-?1|ar ?glp|incretin|glutidas?)/, /glutida|tirzepatida|exenatida/],
  ["Sulfonilureas", /sulfonilurea/, /glibenclamida|glimepirida|glipizida|gliclazida|tolbutamida|clorpropamida/],
  ["Tiazolidinedionas (glitazonas)", /tiazolidinediona|glitazona/, /glitazona/],
  ["Biguanidas", /biguanida/, /^metformina/],
  ["Insulinas", /\binsulinas?\b/, /insulina/],
  ["Estatinas", /estatinas?|inhibidores? de (la )?hmg/, /(atorva|rosuva|prava|simva|fluva|lova|pitava)statina/],
  ["Inhibidores de PCSK9 y afines", /pcsk9/, /evolocumab|alirocumab|inclisir/],
  ["Fibratos", /fibratos?/, /fibrato|gemfibrozilo/],
  ["IECA", /\b(ieca|inhibidores? de (la )?(eca|enzima convertidora))/, /pril\b/],
  ["ARA II (sartanes)", /\b(ara ?(ii|2)|sartan(es)?|antagonistas? (del receptor )?de (la )?angiotensina)/, /sartan/],
  ["Betabloqueadores", /beta ?bloq|betabloq/, /olol\b|carvedilol/],
  ["Calcioantagonistas", /calcioantag|bloqueadores? de (los )?canales de calcio/, /dipino|verapamilo|diltiazem/],
  ["Diuréticos tiazídicos y afines", /tiazid|tiacid/, /tiazida|clortalidona|indapamida/],
  ["Diuréticos de asa", /diureticos? de asa/, /furosemida|bumetanida|torasemida/],
  ["Antagonistas de mineralocorticoides", /mineralocorticoid|aldosterona/, /espironolactona|eplerenona|finerenona/],
  ["Anticoagulantes orales directos", /\b(acod|doac|anticoagulantes? (orales )?directos?)/, /xaban|dabigatran/],
  ["Heparinas", /heparinas?/, /parina/],
  ["Antiagregantes plaquetarios", /antiagregant/, /clopidogrel|prasugrel|ticagrelor|acido acetilsalicilico|cilostazol/],
  ["Inhibidores de la bomba de protones", /\b(ibp|inhibidores? de (la )?bomba de protones)/, /(ome|esome|lanso|dexlanso|panto|rabe)prazol/],
  ["AINE", /\b(aines?|antiinflamatorios? no esteroide)/, /profeno|fenaco|naproxeno|celecoxib|etoricoxib|ketorolaco|meloxicam|indometacina|piroxicam/],
  ["Quinolonas", /quinolona/, /floxacino/],
  ["Macrólidos", /macrolido/, /^(azitromicina|claritromicina|eritromicina)/],
  ["Cefalosporinas", /cefalosporina/, /^cef/],
  ["Benzodiacepinas", /benzodiacep/, /azepam|azolam|clorodiazepoxido/],
  ["ISRS", /\b(isrs|inhibidores? (selectivos? )?de (la )?recaptura de serotonina)/, /oxetina|sertralina|citalopram|paroxetina/],
  ["Corticosteroides sistémicos", /corticoster|glucocortic/, /sona\b|solona|cortisona/],
  ["Bifosfonatos", /bifosfonato/, /dronico|dronato/],
  ["Hipouricemiantes (inhibidores de la xantina oxidasa)", /xantina|hipouricemiante/, /alopurinol|febuxostat/],
  ["Antihistamínicos", /antihistamin/, /loratadina|cetirizina|fexofenadina|clorfenamina|difenhidramina|hidroxizina|bilastina|desloratadina/],
];
export function classOf(q) { const f = fold(q); return CLASSES.filter(([, alias]) => alias.test(f)); }

export function createMexico(fetchJSON) {
  let DATA = null, META = null;
  async function load() {
    if (DATA) return { meds: DATA, meta: META };
    const meta = await fetchJSON("data/cnis-meta.json").catch(() => null); // sin caché: dice si hubo actualización
    const m = await fetchJSON("data/cnis.json", meta?.generado || "0");    // con caché hasta la siguiente actualización
    DATA = (m || []).map((x, i) => ({ ...x, _i: i, _n: fold(x.nombre), _ind: fold(x.indicaciones) })); META = meta;
    return { meds: DATA, meta: META };
  }
  // Busca por nombre genérico (sal) o por indicación. Une las entradas con el mismo nombre (aparece en varios grupos).
  async function search(q, mode = "auto") {
    const { meds } = await load(); const f = fold(q); if (f.length < 3) return [];
    const words = f.split(" ").filter(w => w.length > 2);
    let hits;
    if (mode === "indicacion") hits = meds.filter(m => words.every(w => m._ind.includes(w)));
    else if (mode === "clase") {
      const cls = classOf(q);
      hits = cls.length ? meds.filter(m => cls.some(([, , member]) => member.test(m._n))).sort((a, b) => (a._n.split(/[/+,]| y /).length - b._n.split(/[/+,]| y /).length) || a._n.localeCompare(b._n)) // solos primero, luego combinaciones
        : (() => { // por mecanismo, en «Generalidades»: las palabras con contenido (sin «inhibidor», «agonista»…)
            const key = f.replace(/-/g, " ").split(" ").filter(w => w.length > 3 && !/^(inhib|agonis|antagon|bloque|medicament|farmac|para|como|tipo|grupo)/.test(w)).map(w => w.replace(/(es|s)$/, ""));
            return key.length ? meds.filter(m => { const g = fold(m.generalidades).replace(/-/g, " "); return key.every(w => g.includes(w)); }) : [];
          })();
    } else {
      hits = meds.filter(m => m._n.includes(f) || words.every(w => m._n.includes(w)));
      hits.sort((a, b) => (b._n.startsWith(f) - a._n.startsWith(f)) || (a._n.split(/[ /]/).length - b._n.split(/[ /]/).length) || a._n.localeCompare(b._n));
    }
    const byName = new Map();
    for (const m of hits) { const k = m._n; if (!byName.has(k)) byName.set(k, []); byName.get(k).push(m); }
    return [...byName.values()].sort((a, b) => a.every(x => x.excluido) - b.every(x => x.excluido)).slice(0, 60); // excluidos al final
  }
  // Búsqueda automática: nombre; si no hay, tipo de medicamento; si tampoco, mecanismo.
  async function searchAuto(q) {
    const named = classOf(q).length ? [] : await search(q, "auto"); // si escribió un tipo conocido («ARA II»), va primero el tipo
    if (named.length) return { groups: named, how: "nombre" };
    const byClass = await search(q, "clase"); if (byClass.length) return { groups: byClass, how: classOf(q).map(c => c[0]).join(", ") || "mecanismo (Generalidades)" };
    return { groups: [], how: "" };
  }
  return { load, search, searchAuto, meta: () => META };
}
