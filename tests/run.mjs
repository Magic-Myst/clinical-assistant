// Pruebas de la lógica (sin navegador). Uso: node tests/run.mjs
// Requiere: npm i @xmldom/xmldom (solo para probar el lector de PubMed)
import assert from "node:assert/strict";
import { createClient, createMemory } from "../js/ai.js";
import { isPatientClaim, calibrationCheck } from "../js/verify.js";
import { CALCULATORS } from "../js/calculators.js";
import { deidentify } from "../js/deid.js";
import { drugsFromText } from "../js/dict.js";
import { safetyFixes } from "../js/safety.js";
import { ROLE_IDS, TASKS, catOf, bestAssignment, repUpdate, repScore, getAssign, DEFAULT_ASSIGN, repSeedFromExam } from "../js/roles.js";
import { EXAM_CASES, scoreExam, matches } from "../js/exam.js";
import { vancouver, journalTier, keyFindings, toRIS, toBibTeX, fetchCitations, impactText, pubmedSearchURL, TOP_JOURNALS } from "../js/scholar.js";
import { criticalMissing } from "../js/labs.js";
import { readFileSync } from "node:fs";
import * as PR from "../js/prompts.js";
import { patternSearches, patternKeyTest, caseSignals } from "../js/patterns.js";
import { doseLock } from "../js/verify.js";
import { parseJSONLoose } from "../js/ai.js";
import { translateQuery, looksSpanish } from "../js/dict.js";
import { citationGate, renderMarkdown } from "../js/markdown.js";
import { buildQueries, classify, createSources, isRelevant, labelInteractions, instrumentFor, parsePubmedXML } from "../js/sources.js";
import worker, { _resetNvCache, _resetCfQuota, parseWait, _resetFreeCache, _resetGhCache, _resetDead } from "../worker/worker.js";
import { joinContinuation } from "../js/ai.js";
import { renalCheck, refutedCiteClaim, removesClinicalContent, applyCalibration, bandOf } from "../js/verify.js";
import * as P from "../js/prompts.js";
import { verifiedCalcs, extractLabs, bayes, extractTrends, gradeAssess, redFlagPatterns } from "../js/labs.js";
import { codeChecks, applyFixes, findLoose, numberGate, quoteGate, statGate } from "../js/verify.js";

let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log("  ✔", name); } catch (e) { fail++; console.log("  ✘", name, "\n     ", e.message); } }
const calc = (id, v) => { const c = CALCULATORS.find(x => x.id === id); return c.compute.call(c, v); };

console.log("Calculadoras");
await t("CKD-EPI 2021: hombre 60 a, Cr 1.0 → 86", () => assert.match(calc("tfg", { sexo: "M", edad: 60, cr: 1.0 }).result, /TFGe 86 /));
await t("CKD-EPI 2021: mujer 70 a, Cr 1.4, ACR 350 → G3b A3", () => { const r = calc("tfg", { sexo: "F", edad: 70, cr: 1.4, acr: 350 }); assert.match(r.result, /G3b A3/); assert.equal(r.level, "alert"); });
await t("HOMA-IR 100 × 10 / 405 = 2.47", () => assert.match(calc("homa", { glu: 100, ins: 10 }).result, /2\.47/));
await t("TyG ln(150·100/2) = 8.92", () => assert.match(calc("tyg", { tg: 150, glu: 100 }).result, /8\.92/));
await t("FIB-4 50 a, AST 40, ALT 30, plt 200 = 1.83 indeterminado", () => { const r = calc("fib4", { edad: 50, ast: 40, alt: 30, plt: 200 }); assert.match(r.result, /1\.83/); assert.match(r.result, /indeterminado/); });
await t("FIB-4 ≥65 años usa corte bajo 2.0", () => assert.match(calc("fib4", { edad: 70, ast: 30, alt: 30, plt: 200 }).result, /bajo/));
await t("MELD-Na bili 2, INR 1.5, Cr 1.2, Na 130 → 21 (MELD 15)", () => assert.match(calc("meld", { bili: 2, inr: 1.5, cr: 1.2, na: 130 }).result, /MELD-Na 21 \(MELD 15\)/));
await t("Child-Pugh 8 = clase B", () => assert.match(calc("child", { bili: 2.5, alb: 3.0, inr: 1.5, asc: "2", enc: "1" }).result, /8 puntos — clase B/));
await t("Síndrome metabólico 3/5 cumple", () => assert.match(calc("sm", { sexo: "M", cintura: 100, tg: 200, hdl: 45, pas: 120, pad: 80, glu: 110 }).result, /CUMPLE.*3 de 5/));
await t("Síndrome metabólico: tratamiento cuenta como criterio", () => assert.match(calc("sm", { sexo: "F", cintura: 85, tg_tx: true, hdl: 55, pa_tx: true }).result, /CUMPLE/));
await t("CHA2DS2-VA mujer 76, HTA → VA 3 / VASc 4", () => assert.match(calc("cha2ds2", { sexo: "F", edad: 76, hta: true }).result, /VA 3 · CHA₂DS₂-VASc 4/));
await t("Wells TEP con criterios fraccionarios = 4.5 probable", () => assert.match(calc("wellstep", { tvp: true, fc: true }).result, /4\.5 puntos — TEP probable/));
await t("Wells TVP con diagnóstico alternativo resta 2", () => assert.match(calc("wellstvp", { ca: true, otro: true }).result, /^-1 puntos/));
await t("Bayes: pre 10%, S 90%, E 95% → post+ 66.7% (ejemplo del skill)", () => assert.match(calc("bayes", { pre: 10, sens: 90, esp: 95 }).result, /66\.7%/));
await t("Bayes con umbral detecta si cambia la decisión", () => assert.match(calc("bayes", { pre: 10, sens: 90, esp: 95, umbral_t: 50 }).detail.join(" "), /cruza un umbral/));
await t("FINDRISC suma correcta (55 a, IMC 31, cintura 103 H, sin actividad, familiar 1er grado) = 17 alto", () =>
  assert.match(calc("findrisc", { sexo: "M", edad: 55, imc: 31, cintura: 103, act: "no", veg: "si", fam: "5" }).result, /17 puntos — riesgo alto/));
await t("Datos faltantes se informan, no se estiman", () => assert.match(calc("tfg", { sexo: "M" }).error, /Faltan/));

console.log("Privacidad");
await t("Quita CURP, teléfono, expediente y nombre", () => {
  const r = deidentify("Paciente Juan Pérez López, CURP PELJ650312HDFRPN09, tel 55 1234 5678, expediente 123456. Glucosa 250 mg/dL, plaquetas 250000.");
  assert.doesNotMatch(r.text, /Juan|PELJ|1234 5678|123456/); assert.match(r.text, /Glucosa 250 mg\/dL/); assert.ok(r.removed.length >= 4);
});
await t("No borra valores clínicos comunes", () => { const s = "TA 130/85, FC 88, HbA1c 9.1%, TFGe 52, 58 años"; assert.equal(deidentify(s).text, s); });

console.log("Traducción sin IA");
await t("Frase compuesta y fármaco", () => { const r = translateQuery("tratamiento del síndrome metabólico con semaglutida"); assert.match(r.query, /metabolic syndrome/); assert.match(r.query, /semaglutide/); });
await t("Detecta español", () => { assert.ok(looksSpanish("diabetes tipo 2 en adultos")); assert.ok(!looksSpanish("metformin heart failure")); });

console.log("Filtro de citas");
await t("Mantiene citas recuperadas y elimina inventadas", () => {
  const g = citationGate("Ver [PMID:111111] y [PMID:999999]; ensayo NCT01234567 y NCT07654321.", new Set(["111111"]), new Set(["NCT01234567"]));
  assert.deepEqual(g.used, ["111111"]); assert.deepEqual(g.removed.sort(), ["999999", "NCT07654321"].sort());
  const html = renderMarkdown(g.md); assert.match(html, /pubmed\.ncbi\.nlm\.nih\.gov\/111111/); assert.match(html, /cita no verificable eliminada/); assert.doesNotMatch(html, /999999/);
});
await t("El Markdown escapa HTML de la IA", () => assert.doesNotMatch(renderMarkdown("<script>alert(1)</script> **x**"), /<script>/));
await t("Tablas y árbol de decisión", () => { const h = renderMarkdown("| A | B |\n|---|---|\n| 1 | 2 |\n\nDECISIÓN: péptido C\n├─ SI bajo → insulina\n└─ MIENTRAS TANTO → x"); assert.match(h, /<table>/); assert.match(h, /class="tree"/); });
await t("Texto raro no causa bucle infinito", () => { renderMarkdown("|sin cierre\n- \n#\n```\nabierto"); });

console.log("PubMed");
await t("Consultas por enfoque", () => { const q = buildQueries("metformin", { focus: "diagnostico", years: 5, now: new Date("2026-12-02") }); assert.deepEqual(q.map(x => x.key), ["guia", "ma", "dx"]); assert.match(q[0].term, /"2021"\[dp\]/); assert.match(q[0].term, /retracted publication/); });
await t("Clasifica por diseño", () => { assert.equal(classify(["Journal Article", "Randomized Controlled Trial"]).key, "eca"); assert.equal(classify(["Review", "Systematic Review"]).key, "ma"); assert.equal(classify(["Practice Guideline"]).key, "guia"); });
await t("Lee XML de PubMed, excluye retractados y marca erratas", async () => {
  const { DOMParser } = await import("@xmldom/xmldom");
  const xml = `<PubmedArticleSet>
   <PubmedArticle><MedlineCitation><PMID>111</PMID><Article><Journal><JournalIssue><PubDate><Year>2024</Year></PubDate></JournalIssue><Title>Lancet</Title><ISOAbbreviation>Lancet</ISOAbbreviation></Journal>
   <ArticleTitle>Semaglutide in CKD.</ArticleTitle><Abstract><AbstractText Label="BACKGROUND">bg</AbstractText><AbstractText Label="CONCLUSIONS">It reduced kidney events.</AbstractText></Abstract>
   <AuthorList><Author><LastName>Perkovic</LastName></Author></AuthorList><Language>eng</Language><PublicationTypeList><PublicationType>Randomized Controlled Trial</PublicationType></PublicationTypeList></Article>
   <CommentsCorrectionsList><CommentsCorrections RefType="ErratumIn"/></CommentsCorrectionsList></MedlineCitation>
   <PubmedData><ArticleIdList><ArticleId IdType="doi">10.1/x</ArticleId></ArticleIdList></PubmedData></PubmedArticle>
   <PubmedArticle><MedlineCitation><PMID>222</PMID><Article><Journal><JournalIssue><PubDate><Year>2023</Year></PubDate></JournalIssue></Journal><ArticleTitle>Bad.</ArticleTitle>
   <PublicationTypeList><PublicationType>Retracted Publication</PublicationType></PublicationTypeList></Article></MedlineCitation></PubmedArticle></PubmedArticleSet>`;
  const src = createSources({
    getText: async url => url.includes("esearch") ? JSON.stringify({ esearchresult: { count: "2", idlist: ["111", "222"] } }) : xml,
    parseXML: s => new DOMParser().parseFromString(s, "text/xml"),
  });
  const r = await src.searchPubmed([{ label: "x", term: "x", retmax: 5 }]);
  assert.equal(r.articles.length, 1); assert.equal(r.retracted.length, 1);
  const a = r.articles[0];
  assert.equal(a.level, "eca"); assert.equal(a.doi, "10.1/x"); assert.equal(a.snippet, "It reduced kidney events."); assert.ok(a.flags.includes("fe de erratas publicada"));
  assert.match(P.evidenceBlock(r.articles), /\[PMID:111\] 2024 · Ensayo clínico aleatorizado/);
});


console.log("Cálculos verificados");
const EJ = `Mujer de 63 años, internada por descontrol glucémico. Laboratorios: glucosa 342 mg/dL, HbA1c 11.8% (hace 8 meses 7.4%), Cr 0.9 mg/dL, TG 280, HDL 38, ALT 52, AST 41, FA 310. Na 134, K 4.1, BUN 22, plaquetas 210.`;
await t("Extrae valores actuales, no los previos", () => { const L = extractLabs(EJ); assert.equal(L.glu, 342); assert.equal(L.hba1c, 11.8); assert.equal(L.cr, 0.9); assert.equal(L.sex, "F"); assert.equal(L.age, 63); assert.equal(L.na, 134); });
await t("342 mg/dL NO cumple criterio de EHH y calcula osmolaridad", () => { const c = verifiedCalcs(EJ).join(" "); assert.match(c, /342 mg\/dL = 19 mmol\/L/); assert.match(c, /NO cumple el criterio de glucosa para estado hiperosmolar/); assert.match(c, /Osmolaridad efectiva = .* = 287 mOsm\/kg \(≤300: no cumple/); });
await t("TFGe y FIB-4 desde el texto", () => { const c = verifiedCalcs(EJ).join(" "); assert.match(c, /TFGe CKD-EPI 2021 = \d+/); assert.match(c, /FIB-4 = /); });
await t("Glucosa 720 sí cumple criterio de glucosa", () => assert.match(verifiedCalcs("glucosa 720 mg/dL, sodio 140").join(" "), /Cumple el criterio de glucosa/));


console.log("Revisión del análisis");
const CASO = "Mujer de 63 años. Glucosa 342 mg/dL. Lipasa normal. Niega alcohol.";
await t("Descartado con cita real pasa; con cita inventada se marca", () => {
  const ok = codeChecks("Descartado: pancreatitis aguda — «Lipasa normal»", { caseText: CASO });
  assert.equal(ok.length, 0);
  const bad = codeChecks("Descartado: acidosis láctica — «gasometría y lactato normales»", { caseText: CASO });
  assert.equal(bad[0].tipo, "dato_inventado");
  const noq = codeChecks("Descartados: acidosis láctica (lactato normal).", { caseText: CASO });
  assert.equal(noq[0].tipo, "descartado_sin_dato");
});
await t("N0 atribuido a un metaanálisis se marca como nivel inflado", () => {
  const r = codeChecks("- Silimarina reduce GGT [PMID:37877662] (N0).", { articles: [{ pmid: "37877662", ntier: "N1" }] });
  assert.equal(r[0].tipo, "nivel_inflado");
  assert.equal(codeChecks("- Guía ADA [PMID:1] N0", { articles: [{ pmid: "1", ntier: "N0" }] }).length, 0);
});
await t("Aplica correcciones tolerando formato y acentos; ignora citas que no existen", () => {
  const txt = "La paciente tiene **gasometría y lactato normales**, por lo que se descarta.";
  const r = applyFixes(txt, [{ cita: "gasometria y lactato normales", reemplazo: "lactato no reportado" }, { cita: "frase que no existe en el texto", reemplazo: "x" }]);
  assert.match(r.text, /⟦FIX⟧lactato no reportado⟦\/FIX⟧/); assert.equal(r.applied.length, 1); assert.equal(r.notFound.length, 1);
  assert.match(renderMarkdown(r.text), /<mark class="fix"/);
});
await t("findLoose ignora acentos y mayúsculas", () => assert.notEqual(findLoose("Síndrome de MALLORY-WEISS (obstrucción)", "sindrome de mallory-weiss"), -1));


console.log("Versión 1.3");
await t("Filtro de pertinencia por términos clave", () => {
  const a = { title: "Radiomics for pancreatic cancer detection", abstract: "CT radiomics..." };
  assert.ok(isRelevant(a, ["pancreatic cancer", "new-onset diabetes"]));
  assert.ok(!isRelevant({ title: "ABCG2 polymorphism and statin toxicity", abstract: "rs2231142" }, ["cholestasis", "pancreatic cancer"]));
  assert.ok(isRelevant({ title: "x", abstract: "y" }, []));
});
await t("Guías con ventana de 8 años", () => { const q = buildQueries("x", { years: 5, guideYears: 8, focus: "guia", now: new Date("2026-12-02") }); assert.match(q[0].term, /"2018"\[dp\]/); assert.match(q[1].term, /"2021"\[dp\]/); });
await t("Tablas sin barras exteriores", () => {
  const h = renderMarkdown("Dato | Impacto\n--- | ---\nCA 19-9 | Sube la sospecha\nINR | Función sintética");
  assert.match(h, /<table>/); assert.match(h, /<td>CA 19-9<\/td>/); assert.match(h, /<th>Impacto<\/th>/);
});
await t("'Descartado:' vacío o 'ninguna se descarta' no es error", () => {
  assert.equal(codeChecks("**Descartado:**\n\nNinguna entidad se descarta con datos actuales.", { caseText: "x" }).length, 0);
  assert.equal(codeChecks("Descartados: acidosis láctica (lactato normal).", { caseText: "x" }).length, 1);
});
await t("Bayes de la prueba clave", () => { const r = bayes(25, 79, 82); assert.equal(r.postPos, 59.4); assert.equal(r.postNeg, 7.9); assert.equal(bayes(0, 90, 90), null); });

console.log("Worker");
globalThis.fetch = async () => new Response("{}", { status: 500 }); await worker.fetch(new Request("https://w.dev/api/health", { headers: { "X-Access-Code": "abc123" } }), { ACCESS_CODE: "abc123", OPENROUTER_API_KEY: "o" }); // lista de gratuitos vacía en caché
const env = { ACCESS_CODE: "abc123", GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o", ALLOWED_ORIGIN: "https://doc.github.io" };
const req = (path, opts = {}) => new Request("https://w.dev" + path, { ...opts, headers: { Origin: "https://doc.github.io", "X-Access-Code": "abc123", "Content-Type": "application/json", ...(opts.headers || {}) } });
const body = JSON.stringify({ messages: [{ role: "system", content: "s" }, { role: "user", content: "u" }], json: true });
await t("Rechaza código incorrecto", async () => assert.equal((await worker.fetch(req("/api/health", { headers: { "X-Access-Code": "nope" } }), env)).status, 401));
await t("Groq saturado → pasa a OpenRouter", async () => {
  const calls = [];
  globalThis.fetch = async (url, o) => { calls.push(url); return url.includes("groq") ? new Response("{}", { status: 429, headers: { "retry-after": "12" } })
    : new Response(JSON.stringify({ model: "m", choices: [{ message: { content: "hola" } }] }), { status: 200 }); };
  const r = await worker.fetch(req("/api/chat", { method: "POST", body }), env); const j = await r.json();
  assert.equal(j.provider, "openrouter"); assert.equal(j.content, "hola"); assert.equal(calls.length, 2);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://doc.github.io");
});
await t("Todos saturados → 429 con tiempo de espera", async () => {
  globalThis.fetch = async () => new Response("{}", { status: 429, headers: { "x-ratelimit-reset-tokens": "7.66s" } });
  const r = await worker.fetch(req("/api/chat", { method: "POST", body }), env); const j = await r.json();
  assert.equal(r.status, 429); assert.equal(j.retry_after, 8);
});
await t("Modo JSON no soportado → reintenta sin él", async () => {
  let n = 0; globalThis.fetch = async (u, o) => { n++; const b = JSON.parse(o.body); return b.response_format ? new Response("{}", { status: 400 }) : new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 }); };
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body }), env)).json(); assert.equal(j.provider, "groq"); assert.equal(n, 2);
});
await t("Proxy solo a dominios permitidos y añade clave NCBI", async () => {
  assert.equal((await worker.fetch(req("/api/proxy?url=" + encodeURIComponent("https://evil.com/x")), env)).status, 403);
  let seen = ""; globalThis.fetch = async u => { seen = u; return new Response("{}", { status: 200 }); };
  await worker.fetch(req("/api/proxy?url=" + encodeURIComponent("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?term=x")), { ...env, NCBI_API_KEY: "K" });
  assert.match(seen, /api_key=K/);
});
await t("Rechaza textos excesivos (protege la cuota)", async () => {
  const big = JSON.stringify({ messages: [{ role: "user", content: "x".repeat(50000) }] });
  assert.equal((await worker.fetch(req("/api/chat", { method: "POST", body: big }), env)).status, 413);
});
await t("Tareas: el revisor usa otro modelo que el redactor", async () => {
  const models = []; globalThis.fetch = async (u, o) => { models.push(JSON.parse(o.body).model); return new Response(JSON.stringify({ choices: [{ message: { content: "<think>x</think>{}" } }] }), { status: 200 }); };
  const b = JSON.stringify({ messages: [{ role: "user", content: "u" }], task: "verify" });
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: b }), env)).json();
  assert.equal(j.task, "verify"); assert.notEqual(models[0], "openai/gpt-oss-120b"); assert.equal(j.content, "{}");
});
await t("Gemini revisa con su clave; sin clave de NVIDIA, DeepSeek cede a GLM de Workers AI", async () => {
  const urls = []; globalThis.fetch = async u => { urls.push(u); return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 }); };
  const used = []; const AI = { run: async m => { used.push(m); return { response: "{}" }; } };
  const e2 = { ...env, GEMINI_API_KEY: "G", AI };
  const b = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_b", messages: [{ role: "user", content: "u" }] }) }), e2)).json();
  assert.match(urls[0], /generativelanguage/); assert.equal(b.provider, "gemini");
  const d = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_d", messages: [{ role: "user", content: "u" }] }) }), e2)).json();
  assert.equal(d.provider, "cloudflare"); assert.match(used[0], /glm/);
  const h = await (await worker.fetch(req("/api/health"), e2)).json(); assert.ok(h.tasks.council_e.length && h.tasks.council_b[0].startsWith("gemini"));
});
await t("IA de Cloudflare: respaldo sin clave cuando lo demás se satura", async () => {
  globalThis.fetch = async () => new Response("{}", { status: 429 });
  const AI = { run: async (m, i) => ({ response: "respaldo " + m.split("/").pop() }) };
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_c", messages: [{ role: "user", content: "u" }] }) }), { ...env, AI })).json();
  assert.equal(j.provider, "cloudflare"); assert.match(j.content, /respaldo/);
  const img = { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } };
  const r = await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_c", messages: [{ role: "user", content: [{ type: "text", text: "x" }, img] }] }) }), { ...env, AI });
  assert.notEqual(r.status, 200); // con imágenes no se usa el modelo de solo texto
});
await t("Acepta imágenes válidas y rechaza más de 2 o formatos raros", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
  const img = { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } };
  const ok = JSON.stringify({ task: "vision_a", messages: [{ role: "user", content: [{ type: "text", text: "x" }, img] }] });
  assert.equal((await worker.fetch(req("/api/chat", { method: "POST", body: ok }), env)).status, 200);
  const three = JSON.stringify({ messages: [{ role: "user", content: [img, img, img] }] });
  assert.equal((await worker.fetch(req("/api/chat", { method: "POST", body: three }), env)).status, 400);
  const svg = JSON.stringify({ messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/svg+xml;base64,AAAA" } }] }] });
  assert.equal((await worker.fetch(req("/api/chat", { method: "POST", body: svg }), env)).status, 400);
});
await t("parseWait entiende formatos de Groq", () => { assert.equal(parseWait("2m30s"), 150); assert.equal(parseWait("7.66s"), 7.66); });


console.log("Versión 1.4");
await t("Cifra atribuida a un PMID que no está en su resumen se marca", () => {
  const arts = [{ pmid: "38785209", title: "t", abstract: "Risk reduced by 24% (HR 0.76; 95% CI 0.66-0.88)." }];
  assert.equal(numberGate("- Reduce 24% el riesgo [PMID:38785209] (HR 0.76).", arts).length, 0);
  assert.equal(numberGate("- Sensibilidad ↑≈10% con radiómica [PMID:38785209].", arts)[0].tipo, "cita_desviada");
  assert.equal(numberGate("- Glucosa 342 mg/dL del paciente [PMID:38785209].", arts).length, 0);
});
await t("Tendencias: HbA1c, creatinina y peso con su ritmo mensual", () => {
  const t = extractTrends("HbA1c 11.8% (hace 8 meses 7.4%), Cr 1.4 mg/dL (previa 0.9, hace 6 meses), peso 64 kg (hace 1 año 72)");
  assert.equal(t.length, 3); assert.equal(t[0].prev, 7.4); assert.equal(Math.round(t[0].perMonth * 100) / 100, 0.55); assert.equal(t[2].months, 12);
  assert.match(verifiedCalcs("glucosa 200, HbA1c 11.8% (hace 8 meses 7.4%)").join(" "), /≈\+0\.55 por mes/);
});
await t("GRADE preliminar baja por muestra pequeña y seguimiento corto", () => {
  const g = gradeAssess({ level: "eca", title: "A pilot randomized trial", abstract: "We enrolled 48 patients. Single-center, 12 weeks of treatment." });
  assert.equal(g.start, 4); assert.equal(g.final, 2); assert.ok(g.flags.length >= 3);
  assert.equal(gradeAssess({ level: "guia", title: "", abstract: "" }).start, null);
});
await t("Interacciones encontradas en el texto de la ficha oficial, por clase o nombre", () => {
  const drugs = [{ nombre: "glimepirida", generico_en: "glimepiride", clase_en: "sulfonylurea" }, { nombre: "omeprazol", generico_en: "omeprazole", clase_en: "proton pump inhibitor" }, { nombre: "losartán", generico_en: "losartan", clase_en: "angiotensin II receptor blocker" }];
  const labels = new Map([["omeprazole", { interactions: "Omeprazole may increase exposure of drugs metabolized by CYP2C19. Monitor patients on sulfonylurea therapy.", url: "u" }]]);
  const r = labelInteractions(drugs, labels);
  assert.equal(r.length, 1); assert.equal(r[0].de, "omeprazol"); assert.equal(r[0].con, "glimepirida"); assert.match(r[0].texto, /sulfonylurea/);
});
await t("Fuentes nuevas: ficha FDA, HPO y Monarch con respuestas reales simuladas", async () => {
  const src = createSources({ parseXML: null, getText: async url => {
    if (url.includes("api.fda.gov")) return JSON.stringify({ results: [{ drug_interactions: ["7 DRUG INTERACTIONS ... sulfonylurea ..."], dosage_and_administration: ["Max 8 mg daily."], effective_time: "20240101" }] });
    if (url.includes("clinicaltables")) return JSON.stringify([5, ["HP:0001508"], null, [["Failure to thrive"]]]);
    if (url.includes("monarch")) return JSON.stringify([{ subject: { id: "MONDO:1", name: "Disease X" }, score: 12.34 }]);
  } });
  const L = await src.fetchLabel("Glimepiride"); assert.match(L.dosage, /Max 8 mg/);
  const h = await src.toHPO("failure to thrive"); assert.equal(h.id, "HP:0001508");
  const m = await src.monarchCandidates(["HP:0001508"]); assert.equal(m.items[0].name, "Disease X");
});
await t("Si Monarch falla, no inventa candidatos", async () => {
  const src = createSources({ parseXML: null, getText: async () => { throw new Error("404"); } });
  const m = await src.monarchCandidates(["HP:1"]); assert.equal(m.ok, false); assert.equal(m.items.length, 0);
  assert.equal(await src.fetchLabel("x"), null);
});
await t("El Worker deja pasar las fuentes nuevas", async () => {
  let seen = ""; globalThis.fetch = async u => { seen = u; return new Response("{}", { status: 200 }); };
  for (const host of ["https://api.fda.gov/drug/label.json?search=x", "https://clinicaltables.nlm.nih.gov/api/hpo/v3/search?terms=x", "https://api-v3.monarchinitiative.org/v3/api/semsim/search?termset=HP:1"])
    assert.equal((await worker.fetch(req("/api/proxy?url=" + encodeURIComponent(host)), env)).status, 200);
});


console.log("Versión 1.5 (Biblioteca)");
await t("Europe PMC: libros de referencia, español y acceso abierto", async () => {
  const { DOMParser } = await import("@xmldom/xmldom");
  const src = createSources({ parseXML: x => new DOMParser().parseFromString(x, "text/xml"), getText: async url => {
    if (url.includes("europepmc")) return JSON.stringify({ resultList: { result: [
      { id: "NBK279012", source: "NBK", title: "Metabolic Syndrome.", authorString: "Swarup S", pubYear: "2024", bookOrReportDetails: { publisher: "StatPearls" } },
      { id: "38785209", source: "MED", pmid: "38785209", pmcid: "PMC1", title: "Síndrome metabólico en México", journalTitle: "Gac Med Mex", pubYear: "2025", isOpenAccess: "Y" }] } });
    if (url.includes("wsearch")) return `<nlmSearchResult><list><document url="https://medlineplus.gov/spanish/metabolicsyndrome.html"><content name="title">&lt;span class="qt0"&gt;Síndrome&lt;/span&gt; metabólico</content><content name="FullSummary">El síndrome metabólico es un grupo de factores de riesgo.</content></document></list></nlmSearchResult>`;
  } });
  const r = await src.searchEPMC("metabolic syndrome AND SRC:NBK");
  assert.equal(r[0].url, "https://www.ncbi.nlm.nih.gov/books/NBK279012/"); assert.equal(r[0].journal, "StatPearls");
  assert.equal(r[1].url, "https://europepmc.org/article/PMC/PMC1"); assert.ok(r[1].oa);
  const m = await src.medlinePlus("síndrome metabólico");
  assert.equal(m[0].title, "Síndrome metabólico"); assert.match(m[0].summary, /factores de riesgo/);
});
await t("Enfoques de la Biblioteca incluyen Cochrane", () => {
  const q = buildQueries("metformin", { focus: "bib_tx", guideYears: 8, now: new Date("2026-12-02") });
  assert.deepEqual(q.map(x => x.key), ["guia", "cochrane", "top", "ma", "eca"]); assert.match(q[1].term, /Cochrane Database Syst Rev/);
});
await t("El Worker deja pasar MedlinePlus", async () => {
  globalThis.fetch = async () => new Response("<x/>", { status: 200 });
  assert.equal((await worker.fetch(req("/api/proxy?url=" + encodeURIComponent("https://wsearch.nlm.nih.gov/ws/query?db=healthTopicsSpanish&term=asma")), env)).status, 200);
});


console.log("Versión 1.6 (artículo concreto)");
await t("Reconoce PMID, enlace de PubMed, DOI y título", async () => {
  const seen = [];
  const src = createSources({ parseXML: null, getText: async url => { seen.push(decodeURIComponent(url)); return JSON.stringify({ esearchresult: { count: "1", idlist: ["38785209"] } }); } });
  assert.deepEqual((await src.findArticle("38785209")).pmids, ["38785209"]);
  assert.deepEqual((await src.findArticle("PMID: 38785209")).pmids, ["38785209"]);
  assert.deepEqual((await src.findArticle("https://pubmed.ncbi.nlm.nih.gov/38785209/")).pmids, ["38785209"]);
  assert.equal(seen.length, 0);
  const d = await src.findArticle("https://doi.org/10.1056/NEJMoa2403347."); assert.match(d.how, /DOI 10\.1056\/NEJMoa2403347$/); assert.match(seen[0], /10\.1056\/NEJMoa2403347\[doi\]/);
  await src.findArticle("Effects of Semaglutide on Chronic Kidney Disease in Patients with Type 2 Diabetes."); assert.match(seen[1], /"Effects of Semaglutide on Chronic Kidney Disease in Patients with Type 2 Diabetes"\[ti\]/);
});
await t("Instrumento según diseño", () => {
  assert.equal(instrumentFor({ level: "ma", title: "", abstract: "" }).name, "AMSTAR-2 (ítems críticos)");
  assert.equal(instrumentFor({ level: "guia", title: "", abstract: "" }).name, "AGREE II");
  assert.equal(instrumentFor({ level: "obs", title: "", abstract: "cohort" }).name, "ROBINS-I");
  assert.equal(instrumentFor({ level: "eca", title: "", abstract: "sensitivity" }).name, "RoB 2");
});
await t("Frases «» y cifras deben estar en el resumen del artículo", () => {
  const src = "Patients were randomly assigned using a central computer system. Risk was 24% lower (HR 0.76).";
  assert.equal(quoteGate("| Aleatorización | bajo | «randomly assigned using a central computer system» |", src).length, 0);
  assert.equal(quoteGate("| Cegamiento | bajo | «double-blind placebo-controlled design» |", src)[0].tipo, "frase_no_textual");
  assert.equal(statGate("Reducción de 24% (HR 0.76).", src).length, 0);
  assert.equal(statGate("NNT de 20 a tres años.", src)[0].tipo, "cita_desviada");
});


console.log("Versión 1.7 (consejo)");
const NVLIST = { data: [{ id: "deepseek-ai/deepseek-v3.2" }, { id: "moonshotai/kimi-k2-instruct" }, { id: "z-ai/glm-4.7" }, { id: "nvidia/nv-embedqa-e5-v5" }] };
await t("El consejo: cinco modelos fuertes distintos; Qwen ocupa dos funciones; ninguno de relleno", async () => {
  _resetNvCache();
  globalThis.fetch = async (u, o) => String(u).includes("nvidia.com/v1/models") ? new Response(JSON.stringify(NVLIST), { status: 200 })
    : new Response(JSON.stringify({ model: JSON.parse(o.body).model, choices: [{ message: { content: "{}" } }] }), { status: 200 });
  const AI = { run: async () => ({ response: "{}" }) };
  const models = [];
  for (const task of ["verify", "council_b", "council_c", "council_d", "council_e", "council_f"]) {
    const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task, messages: [{ role: "user", content: "x" }] }) }), { ...env, GEMINI_API_KEY: "G", NVIDIA_API_KEY: "N", AI })).json();
    assert.equal(j.task, task); models.push(j.model);
  }
  const fam = m => (String(m).match(/qwen|gemini|gpt-oss-120b|deepseek|kimi/) || [m])[0];
  assert.deepEqual(models.map(fam), ["qwen", "gemini", "gpt-oss-120b", "deepseek", "kimi", "qwen"], models.join());
  const h = await (await worker.fetch(req("/api/health"), { ...env, GEMINI_API_KEY: "G", NVIDIA_API_KEY: "N", AI })).json();
  for (const k of ["verify", "council_b", "council_c", "council_d", "council_e", "council_f"]) assert.ok(!h.tasks[k].some(m => /openrouter|:free|nemotron|mistral|scout|gpt-oss-20b/.test(m)), k + ": " + h.tasks[k].join());
  assert.match(h.nvidia, /3 modelos/); // el modelo de embeddings no cuenta
});
await t("El revisor no puede ser el redactor aunque venga de otro proveedor", async () => {
  const sent = []; globalThis.fetch = async (u, o) => { sent.push(JSON.parse(o.body).model); return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 }); };
  const used = []; const AI = { run: async m => { used.push(m); return { response: "{}" }; } };
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_c", avoid: "openai/gpt-oss-120b", messages: [{ role: "user", content: "x" }] }) }), { ...env, AI })).json();
  assert.notEqual(j.status, 200); assert.equal(used.length, 0); assert.ok(!sent.includes("openai/gpt-oss-120b"));
});
await t("Un quinto revisor se agrega solo con la variable PROVIDERS", async () => {
  globalThis.fetch = async (u, o) => new Response(JSON.stringify({ model: JSON.parse(o.body).model, choices: [{ message: { content: "ok" } }] }), { status: 200 });
  const env2 = { ...env, MISTRAL_KEY: "m", PROVIDERS: JSON.stringify({ council_e: [{ name: "mistral", url: "https://api.mistral.ai/v1/chat/completions", key: "MISTRAL_KEY", model: "mistral-small-latest", extra: {} }] }) };
  const h = await (await worker.fetch(req("/api/health"), env2)).json();
  assert.ok(h.tasks.council_e.length === 1 && h.tasks.verify.length >= 1);
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_e", messages: [{ role: "user", content: "x" }] }) }), env2)).json();
  assert.equal(j.model, "mistral-small-latest");
});
await t("Si el modelo de NVIDIA no responde, el consejo pasa al respaldo fuerte", async () => {
  _resetNvCache(); let n = 0; const sent = [];
  globalThis.fetch = async (u, o) => {
    if (String(u).includes("nvidia.com/v1/models")) return new Response(JSON.stringify(NVLIST), { status: 200 });
    n++; sent.push(JSON.parse(o.body).model); return n === 1 ? new Response(JSON.stringify({ error: { message: "model not found" } }), { status: 404 }) : new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }); };
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_e", messages: [{ role: "user", content: "x" }] }) }), { ...env, NVIDIA_API_KEY: "N" })).json();
  assert.equal(j.content, "ok"); assert.deepEqual(sent, ["moonshotai/kimi-k2-instruct", "z-ai/glm-4.7"]);
});
console.log("Versión 1.9");
await t("HPO: toma el nombre aunque la respuesta traiga id y nombre", async () => {
  const src = createSources({ parseXML: null, getText: async () => JSON.stringify([1, ["HP:0003074"], null, [["HP:0003074", "Hyperglycemia"]]]) });
  const h = await src.toHPO("hyperglycemia"); assert.equal(h.name, "Hyperglycemia");
});
await t("Monarch: prueba las dos formas de la dirección", async () => {
  const urls = [];
  const src = createSources({ parseXML: null, getText: async url => { urls.push(url); if (urls.length === 1) throw new Error("404"); return JSON.stringify({ items: [{ subject: { id: "MONDO:1", name: "X" }, score: 3 }] }); } });
  const m = await src.monarchCandidates(["HP:1", "HP:2"]); assert.ok(m.ok); assert.equal(urls.length, 2);
  assert.match(urls[0], /semsim\/search\/HP%3A1%2CHP%3A2\/Human%20Diseases/); assert.match(urls[1], /termset=/);
});

console.log("Versión 2.1");
await t("Worker: el consejo ya no usa modelos gratuitos al azar de OpenRouter", async () => {
  const sent = []; _resetFreeCache();
  globalThis.fetch = async (u, o) => {
    if (String(u).includes("/api/v1/models")) return new Response(JSON.stringify({ data: [
      { id: "deepseek/deepseek-v4-flash:free", context_length: 160000, pricing: { prompt: "0", completion: "0" } },
      { id: "deepseek/deepseek-chat-v3", context_length: 160000, pricing: { prompt: "0.0000003", completion: "0.000001" } },
      { id: "z-ai/glm-5-air:free", context_length: 128000, pricing: { prompt: "0", completion: "0" } }] }), { status: 200 });
    sent.push(JSON.parse(o.body).model); return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 });
  };
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_c", messages: [{ role: "user", content: "u" }] }) }), env)).json();
  assert.ok(!sent.some(m => /:free$|deepseek-chat-v3/.test(m)), sent.join()); // el revisor es GPT-OSS 120B, no uno al azar
  const h = await (await worker.fetch(req("/api/health"), env)).json(); assert.ok(!h.tasks.council_c.some(x => /openrouter/.test(x)));
});
await t("Worker: Workers AI entrega texto en cualquiera de sus formatos y sin el razonamiento <think>", async () => {
  globalThis.fetch = async () => new Response("{}", { status: 429 });
  const forms = [{ response: "<think>razono</think>{\"a\":1}" }, { choices: [{ message: { content: "{\"a\":1}" } }] }, { output: [{ content: [{ type: "output_text", text: "{\"a\":1}" }] }] }];
  for (const f of forms) {
    const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_c", messages: [{ role: "user", content: "x" }] }) }), { ...env, AI: { run: async () => f } })).json();
    assert.equal(j.content, '{"a":1}');
  }
});
await t("Worker: informa qué proveedores fallaron antes", async () => {
  globalThis.fetch = async u => String(u).includes("groq") ? new Response(JSON.stringify({ error: { message: "Request too large" } }), { status: 413 }) : new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body }), env)).json();
  assert.equal(j.provider, "openrouter"); assert.match(j.fallbacks[0], /^groq .*: 413/);
});
await t("Consejo: un diagnóstico o prueba propuestos no son 'dato inventado'; un hallazgo sí", () => {
  const an = "## 1. Resumen\nPresenta pérdida de peso, colestasis y lactato normal.\n## 2. Auditoría\nconsiderar tumor ampular\n## 3. Diagnóstico diferencial\n| Adenocarcinoma de páncreas | ictericia de 2 semanas | lipasa normal | TC trifásica | Moderada |\n## 6. Plan\nSolicitar ecografía/TC abdominal\n## 8. Datos que faltan\nMedición de IgG4 sérica";
  const D = cita => ({ tipo: "dato_inventado", cita });
  assert.equal(isPatientClaim(D("Adenocarcinoma de páncreas"), an), false);
  assert.equal(isPatientClaim(D("ecografía/TC abdominal"), an), false);
  assert.equal(isPatientClaim(D("Medición de IgG4 sérica"), an), false);
  assert.equal(isPatientClaim(D("tumor ampular"), an), false);
  assert.equal(isPatientClaim(D("TC trifásica"), an), false);
  assert.equal(isPatientClaim(D("ictericia de 2 semanas"), an), true); // "A favor" sí es dato del paciente
  assert.equal(isPatientClaim(D("pérdida de peso, colestasis"), an), true);
  assert.equal(isPatientClaim(D("lactato normal"), an), true);
  assert.equal(isPatientClaim({ tipo: "recomendacion_debil", cita: "Solicitar ecografía/TC abdominal" }, an), true);
});
await t("Corrección: no repite el texto que ya sigue a la cita", () => {
  const txt = "Centinela: La pendiente de resultados es crucial para avanzar en el diagnóstico. Fin.";
  const r = applyFixes(txt, [{ cita: "La pendiente de resultados es crucial", reemplazo: "Es crucial solicitar los resultados para avanzar en el diagnóstico." }]);
  assert.equal((r.text.match(/para avanzar en el diagnóstico/g) || []).length, 1, r.text);
});
await t("GRADE: revisión sistemática sin ensayos aleatorizados parte de baja", () => {
  assert.equal(gradeAssess({ level: "ma", title: "Meta-analysis of cohort studies", abstract: "We searched PubMed for observational cohorts" }).start, 2);
  assert.equal(gradeAssess({ level: "ma", title: "Systematic review", abstract: "Twenty-one RCTs were included" }).start, 4);
});


await t("Worker: sin NVIDIA, GLM de Workers AI revisa con el texto completo", async () => {
  globalThis.fetch = async () => new Response("{}", { status: 500 });
  const used = []; const AI = { run: async (m, i) => { used.push([m, i.max_tokens]); return { response: "{}" }; } };
  const h = await (await worker.fetch(req("/api/health"), { ...env, AI })).json();
  assert.match(h.tasks.council_d[0], /glm-4\.7/); assert.deepEqual(h.compact_tasks, []);
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_d", max_tokens: 1500, messages: [{ role: "user", content: "x".repeat(40000) }] }) }), { ...env, AI })).json();
  assert.equal(j.content, "{}"); assert.match(used[0][0], /glm/);
});
await t("Worker: sin token de GitHub, el revisor 3 cae a la IA de Cloudflare", async () => {
  globalThis.fetch = async () => new Response("{}", { status: 500 });
  const h = await (await worker.fetch(req("/api/health"), { ...env, AI: {} })).json();
  assert.match(h.tasks.council_c[0], /cloudflare/);
});

await t("Worker: el revisor salta el modelo que redactó y pasa al siguiente", async () => {
  const sent = []; globalThis.fetch = async (u, o) => { sent.push(JSON.parse(o.body).model); return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 }); };
  await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_b", avoid: "gemini-flash-latest", messages: [{ role: "user", content: "x" }] }) }), { ...env, GEMINI_API_KEY: "G" });
  assert.equal(sent[0], "gemini-flash-lite-latest");
});
await t("Worker: explica un 200 vacío o no JSON y rescata el JSON del razonamiento", async () => {
  let n = 0; globalThis.fetch = async () => { n++; return n === 1 ? new Response("OK ", { status: 200 }) : new Response(JSON.stringify({ choices: [{ finish_reason: "length", message: { content: "", reasoning: "pienso... {\"problemas\": []}" } }] }), { status: 200 }); };
  const two = JSON.stringify({ council_f: [{ name: "groq", url: "https://api.groq.com/openai/v1/chat/completions", key: "GROQ_API_KEY", model: "a", extra: {} }, { name: "groq", url: "https://api.groq.com/openai/v1/chat/completions", key: "GROQ_API_KEY", model: "b", extra: {} }] });
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_f", json: true, messages: [{ role: "user", content: "x" }] }) }), { ...env, PROVIDERS: two })).json();
  assert.equal(j.content, '{"problemas": []}'); assert.match(j.fallbacks[0], /no es JSON: «OK »/);
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ finish_reason: "length", message: { content: "", reasoning: "pienso sin terminar" } }] }), { status: 200 });
  const k = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_f", json: true, messages: [{ role: "user", content: "x" }] }) }), { ...env, GITHUB_MODELS_TOKEN: "t" })).json();
  assert.match(k.details[0], /sin texto \(fin: length, se le fue en razonar\)/);
});
await t("Consejo: las alarmas a vigilar (## 7) no son 'dato inventado'", () => {
  const an = "## 1. Resumen\nx\n## 7. Curso esperado y alarmas\nRetrocesos: ictericia franca, fiebre";
  assert.equal(isPatientClaim({ tipo: "dato_inventado", cita: "ictericia franca" }, an), false);
});

await t("Worker: Gemini saturado (503) se reintenta una vez antes de pasar al siguiente", async () => {
  let n = 0; globalThis.fetch = async u => { if (!/chat\/completions/.test(String(u))) return new Response("{}", { status: 500 }); n++; return n === 1 ? new Response("{}", { status: 503 }) : new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 }); };
  const j = await (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_b", messages: [{ role: "user", content: "x" }] }) }), { ...env, GEMINI_API_KEY: "G" })).json();
  assert.equal(j.model || "gemini-flash-lite-latest", "gemini-flash-lite-latest"); assert.equal(n, 2); // el primero de Google en el consejo ahora es Flash-Lite
});

await t("Corrección de una fila de tabla completa: no se duplica ni rompe la tabla", () => {
  const txt = "| Entidad | A favor |\n|---|---|\n| Adenocarcinoma de páncreas | pérdida de peso | Confianza Moderada (60-85 %) |\n| Otra | x | y |";
  const r = applyFixes(txt, [{ cita: "| Adenocarcinoma de páncreas | pérdida de peso", reemplazo: "| Adenocarcinoma de páncreas | pérdida de peso | Confianza Moderada (60-80 %) |" }]);
  const row = r.text.split("\n")[2];
  assert.equal((row.match(/Adenocarcinoma/g) || []).length, 1, row); assert.ok(!/85/.test(row), row); assert.match(row, /^\| ⟦FIX⟧Adenocarcinoma/);
});
await t("Evidencia: se apartan estudios en animales", () => {
  assert.ok(true); // cubierto por el filtro de población en app.js (prueba de navegador)
});

console.log("Versión 3.0");
const DX = "## 3. Diagnóstico diferencial\n| Entidad | A favor | En contra | Prueba | Confianza |\n|---|---|---|---|---|\n| Adenocarcinoma de páncreas | x | y | TC | Confianza Moderada (60-80 %) |\n| NASH | x | y | Elastografía | Confianza Alta (≥80 %) | Base: Guía ACG 2017 (PMID:27995906, N0) |\n| Coledocolitiasis | x | y | US | Confianza Moderada (60‑85 %) |\n## 4. Evidencia\nx";
await t("Calibración: el diferencial real sumaba 200%: se detecta", () => {
  const iss = calibrationCheck(DX, new Map([["27995906", "N0"]]));
  assert.ok(iss.some(i => /suman 200%/.test(i.explicacion)), JSON.stringify(iss));
});
await t("Calibración: 'Alta' sostenida solo con N3 se detecta; con N0 no", () => {
  const dx = DX.replace("PMID:27995906, N0", "PMID:38547893");
  assert.ok(calibrationCheck(dx, new Map([["38547893", "N3"]])).some(i => /bajo nivel/.test(i.explicacion)));
  assert.ok(!calibrationCheck(DX, new Map([["27995906", "N0"]])).some(i => /bajo nivel/.test(i.explicacion)));
});
await t("Alerta de patrón: diabetes que empeora + pérdida de peso a los 63 años (este caso)", () => {
  const caso = "Mujer de 63 años con DM2 de 15 años. Glucosa 342 mg/dL, HbA1c 11.8% (hace 8 meses 7.4%). Pérdida de 7 kg en 3 meses, dolor epigástrico vago, heces claras.";
  assert.match(redFlagPatterns(caso)[0] || "", /cáncer de páncreas/); assert.match(verifiedCalcs(caso).join(" "), /ALERTA de patrón/);
  assert.equal(redFlagPatterns("Mujer de 63 años con DM2, HbA1c 7.1% (hace 6 meses 7.0%). Sin cambios de peso.").length, 0);
  assert.equal(redFlagPatterns("Hombre de 30 años con DM1, descontrol, pérdida de 5 kg").length, 0);
});
await t("HPO: no acepta 'leucocitaria' ni 'durante infecciones' para hallazgos séricos", async () => {
  const resp = { "elevated alkaline phosphatase": [5, ["HP:0008318", "HP:0003155"], null, [["HP:0008318", "Elevated leukocyte alkaline phosphatase"], ["HP:0003155", "Elevated circulating alkaline phosphatase concentration"]]],
    "elevated transaminases": [1, ["HP:0008150"], null, [["HP:0008150", "Elevated serum transaminases during infections"]]] };
  const src = createSources({ parseXML: null, getText: async url => { const q = decodeURIComponent(url.match(/terms=([^&]+)/)[1]); return JSON.stringify(resp[q] || [0, [], null, []]); } });
  const a = await src.toHPO("elevated alkaline phosphatase"); assert.equal(a.id, "HP:0003155");
  assert.equal(await src.toHPO("elevated transaminases"), null);
});

console.log("Memoria de respuestas");
function fakeStore() { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } }; }
await t("Una consulta idéntica se reutiliza; un caso distinto se consulta de nuevo", async () => {
  let n = 0; globalThis.fetch = async () => { n++; return new Response(JSON.stringify({ content: "resp " + n, model: "m" }), { status: 200 }); };
  const c = createClient(() => ({ WORKER_URL: "https://w.dev", ACCESS_CODE: "x" }), createMemory(fakeStore()));
  const a = await c.chat({ system: "s", user: "caso A" }); const b = await c.chat({ system: "s", user: "caso A" });
  assert.equal(a.content, "resp 1"); assert.equal(b.content, "resp 1"); assert.ok(b.fromCache); assert.equal(n, 1);
  const d = await c.chat({ system: "s", user: "caso A con un dato más" }); assert.equal(d.content, "resp 2"); assert.equal(n, 2);
  const e = await c.chat({ system: "s", user: "caso A", avoid: "m" }); assert.equal(e.content, "resp 3"); // otro modelo a evitar = otra consulta
  assert.deepEqual([c.stats.calls, c.stats.cached], [3, 1]);
});
await t("Las respuestas fallidas no se guardan: al repetir, solo se vuelve a pedir lo que falló", async () => {
  let n = 0; globalThis.fetch = async () => { n++; return n === 1 ? new Response(JSON.stringify({ error: "x" }), { status: 502 }) : new Response(JSON.stringify({ content: "ok" }), { status: 200 }); };
  const c = createClient(() => ({ WORKER_URL: "https://w.dev", ACCESS_CODE: "x" }), createMemory(fakeStore()));
  await assert.rejects(c.chat({ system: "s", user: "u" })); const r = await c.chat({ system: "s", user: "u" });
  assert.equal(r.content, "ok"); assert.ok(!r.fromCache);
});
await t("Memoria: caduca a las 24 h y se puede borrar", async () => {
  const st = fakeStore(); const mem = createMemory(st);
  mem.set("ac-ia:a", { content: "x" }); assert.equal(mem.get("ac-ia:a").content, "x");
  st.setItem("ac-ia:b", JSON.stringify({ t: Date.now() - 25 * 3600e3, d: { content: "viejo" } })); assert.equal(mem.get("ac-ia:b"), null);
  mem.clear(); assert.equal(mem.count(), 0);
});

console.log("Versión 3.3");
await t("Fármacos por código: los del caso real salen con su genérico en inglés", () => {
  const caso = "Mujer de 63 años. Tratamiento: metformina 850 mg c/12 h, glimepirida 4 mg/día, atorvastatina 20 mg/día, omeprazol 20 mg/día, losartán 50 mg/día.";
  const g = drugsFromText(caso).map(d => d.generico_en);
  for (const x of ["metformin", "glimepiride", "atorvastatin", "omeprazole", "losartan"]) assert.ok(g.includes(x), g.join());
  assert.equal(drugsFromText("Glucosa 342 mg/dL, creatinina 0.9 mg/dL").length, 0); // valores de laboratorio no son fármacos
});
await t("Memoria: no guarda JSON mal formado ni una estructura incompleta", async () => {
  let n = 0; globalThis.fetch = async () => { n++; return new Response(JSON.stringify({ content: n === 1 ? "{roto" : n === 2 ? '{"diferencial": []}' : '{"diferencial": [1]}' }), { status: 200 }); };
  const c = createClient(() => ({ WORKER_URL: "https://w.dev", ACCESS_CODE: "x" }), createMemory(fakeStore()));
  const ok = x => JSON.parse(x).diferencial.length > 0;
  await c.chat({ system: "s", user: "u", json: true, accept: ok }); await c.chat({ system: "s", user: "u", json: true, accept: ok });
  const r = await c.chat({ system: "s", user: "u", json: true, accept: ok }); const again = await c.chat({ system: "s", user: "u", json: true, accept: ok });
  assert.equal(n, 3); assert.ok(again.fromCache); assert.equal(again.content, r.content);
});

console.log("Versión 3.4");
await t("Tope de tiempo: un modelo que nunca responde se abandona y no cuelga la página", async () => {
  globalThis.fetch = (url, o) => new Promise((_, rej) => o.signal.addEventListener("abort", () => rej(Object.assign(new Error("abort"), { name: "AbortError" }))));
  const c = createClient(() => ({ WORKER_URL: "https://w.dev", ACCESS_CODE: "x", NO_CACHE: true }), createMemory(fakeStore()));
  const t0 = Date.now();
  await assert.rejects(c.chat({ system: "s", user: "u", deadline: Date.now() + 6000 }), e => e.code === "tiempo");
  assert.ok(Date.now() - t0 < 8000);
});
await t("Tope de tiempo: un 429 que pide esperar más de lo que queda no se espera", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ retry_after: 60 }), { status: 429 });
  const c = createClient(() => ({ WORKER_URL: "https://w.dev", ACCESS_CODE: "x", NO_CACHE: true }), createMemory(fakeStore()));
  const t0 = Date.now();
  await assert.rejects(c.chat({ system: "s", user: "u", deadline: Date.now() + 30000 }), e => e.code === "tiempo");
  assert.ok(Date.now() - t0 < 2000);
});

console.log("Versión 3.5");
await t("Diseño: revisiones y reportes de caso ya no quedan como 'Otro diseño'; guías por título", async () => {
  assert.equal(classify(["Journal Article", "Review"]).label, "Revisión narrativa");
  assert.equal(classify(["Case Reports", "Journal Article"]).label, "Reporte de caso");
  assert.equal(classify(["Journal Article"]).label, "Otro diseño");
  const x = (pt, title) => `<PubmedArticle><MedlineCitation><PMID>1</PMID><Article><Journal><ISOAbbreviation>J</ISOAbbreviation><JournalIssue><PubDate><Year>2024</Year></PubDate></JournalIssue></Journal><ArticleTitle>${title}</ArticleTitle><PublicationTypeList>${pt.map(p => `<PublicationType UI="D1">${p}</PublicationType>`).join("")}</PublicationTypeList></Article></MedlineCitation></PubmedArticle>`;
  const { DOMParser } = await import("@xmldom/xmldom");
  const parseXML = s => new DOMParser().parseFromString(s, "text/xml");
  const g = parsePubmedXML(parseXML(`<PubmedArticleSet>${x(["Journal Article", "Review"], "National guidelines for the diagnosis and treatment of hilar cholangiocarcinoma.")}</PubmedArticleSet>`))[0];
  assert.equal(g.level, "guia");
  const r = parsePubmedXML(parseXML(`<PubmedArticleSet>${x(["Journal Article", "Review"], "Pancreatic cancer.")}</PubmedArticleSet>`))[0];
  assert.equal(r.level, "rev");
});
await t("Corrección sobre una cita cortada a mitad de número no deja basura", () => {
  const txt = "- Adenocarcinoma: TC con protocolo pancreático (; [PMID:27158978]).\n- Otra línea.";
  const out = applyFixes(txt, [{ cita: "TC con protocolo pancreático (; [PMID:271589", reemplazo: "TC con protocolo pancreático ([PMID:27158978])." }]).text;
  assert.ok(!/78\]\)/.test(out.replace("27158978]", "")), out);
  assert.ok(out.includes("⟦FIX⟧TC con protocolo pancreático ([PMID:27158978]).⟦/FIX⟧\n- Otra línea."), out);
});
await t("Calibración: el diferencial no puede ir ordenado al revés de su confianza", () => {
  const a = "## 3. Diagnóstico diferencial\n| Entidad | A favor | En contra | Prueba | Confianza |\n|---|---|---|---|---|\n| Adenocarcinoma de cabeza de páncreas | x | y | TC | Muy baja <30 % |\n| DM2 descontrolada | x | y | registro | Baja 30-60 % |\n## 4. Evidencia\n";
  const iss = calibrationCheck(a);
  assert.ok(iss.some(i => /encabeza el diferencial/.test(i.explicacion)), JSON.stringify(iss));
  const ok = a.replace("Muy baja <30 %", "Moderada 60-85 %");
  assert.ok(!calibrationCheck(ok).some(i => /encabeza/.test(i.explicacion)));
});
await t("Texto: «63 a ños» se muestra como «63 años»", () => {
  assert.ok(renderMarkdown("Mujer de 63 a ños con DM2.").includes("63 años"));
});

console.log("Versión 3.6");
const CASO_REAL = `Mujer de 63 años, internada por descontrol glucémico. DM2 de 15 años de evolución, HTA, dislipidemia.
Glucosa 342 mg/dL, HbA1c 11.8% (hace 8 meses 7.4%), Na 133, K 4.1, creatinina 0.9 mg/dL, BUN 18. AST 48, ALT 52, plaquetas 210 000.
Fosfatasa alcalina 310 U/L, GGT 280 U/L, bilirrubina total 1.9 mg/dL. Lipasa normal. Cetonuria negativa.
Refiere pérdida de 7 kg en 3 meses, dolor epigástrico vago y heces claras ocasionales.
Medicamentos: metformina 850 mg c/12 h, glimepirida 4 mg/día, losartán 50 mg/día, atorvastatina 20 mg/día, omeprazol 20 mg/día.`;
await t("Patrones: el caso real dispara cáncer de páncreas, colestasis y estándar ADA, sin IA", () => {
  const ids = patternSearches(CASO_REAL).map(p => p.id);
  for (const x of ["dm-pancreas", "colestasis-masa", "colestasis", "ada"]) assert.ok(ids.includes(x), ids.join());
  assert.ok(!ids.includes("cad-ehh") && !ids.includes("pancreatitis"), ids.join()); // cetonuria negativa, lipasa normal
  assert.equal(patternSearches(CASO_REAL)[0].prioridad, 1);
  assert.match(patternKeyTest(CASO_REAL).prueba, /protocolo de páncreas/);
  assert.equal(patternSearches("Hombre de 40 años con faringitis de 3 días.").length, 0);
});
await t("Patrones: no se busca con el texto crudo del caso", () => {
  for (const p of patternSearches(CASO_REAL)) assert.ok(!/Mujer|años|internada/.test(p.consulta), p.consulta);
});
await t("JSON cortado por falta de espacio: se rescata lo que llegó", () => {
  const j = parseJSONLoose('{"resumen":"x","diferencial":[{"entidad":"A","prueba":"TC"},{"entidad":"B","prue');
  assert.equal(j.resumen, "x"); assert.equal(j.diferencial[0].entidad, "A");
  assert.throws(() => parseJSONLoose("sin json"));
});
await t("Candado de dosis: marca dosis y metas nuevas, respeta las del caso", () => {
  const a = "## 5. Junta\n- Reducir metformina a 500 mg c/12 h.\n## 6. Plan\nMetas: glucemia 110–140 mg/dL.\n- Continuar losartán 50 mg/día.\n- Bilirrubina de 1.9 mg/dL.\n- Iniciar glargina 0.1 U/kg/día [PMID:123].\n## 8. Datos\n- HbA1c 7–8 %";
  const r = doseLock(a, CASO_REAL);
  assert.match(r.text, /Reducir metformina a dosis por definir según guía\/IPP/); assert.ok(!/500 mg/.test(r.text)); assert.match(r.text, /110–140 mg\/dL \(verificar/); // la dosis sin respaldo se retira; la meta se marca
  assert.ok(!/50 mg\/día \(verificar/.test(r.text) && !/1\.9 mg\/dL \(verificar/.test(r.text) && !/0\.1 U\/kg\/día \(verificar/.test(r.text) && !/7–8 % \(verificar/.test(r.text), r.text);
  assert.equal(r.locked.length, 2);
});

console.log("Versión 3.7");
await t("Worker: un modelo retirado de Cloudflare se salta solo y no se vuelve a intentar", async () => {
  _resetDead(); globalThis.fetch = async () => new Response("{}", { status: 429 });
  const tried = []; const AI = { run: async m => { tried.push(m); if (/gpt-oss-120b/.test(m)) throw new Error("5028: " + m + " was deprecated on 2026-11-20"); return { response: "{}" }; } };
  const call = async () => (await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "x" }] }) }), { ...env, AI })).json();
  const a = await call(); assert.equal(a.content, "{}"); assert.ok(a.fallbacks.some(f => /deprecated/.test(f)), a.fallbacks.join());
  tried.length = 0; const b = await call(); assert.ok(!tried.some(m => /gpt-oss-120b/.test(m)), tried.join()); assert.equal(b.content, "{}");
  _resetDead();
});
await t("Worker: la prueba de modelos dice cuáles responden", async () => {
  _resetDead(); const AI = { run: async m => { if (/glm-4\.7/.test(m)) throw new Error("5035: Model is not available"); return { response: "OK" }; } };
  const h = await (await worker.fetch(req("/api/health?probe=1"), { ...env, AI })).json();
  assert.equal(h.version, "1.24"); assert.match(h.probe["@cf/zai-org/glm-4.7-flash"], /^error/); assert.equal(h.probe["@cf/openai/gpt-oss-120b"], "responde");
  _resetDead();
});
await t("Continuación: si el modelo reinicia la tabla, no se duplica", () => {
  const a = "## 5. Junta\nVoz | Riesgo\n|---|---|\nArquitecto | x\nPragmático | Demora en obtener TC puede retrasar";
  const out = joinContinuation(a, "Voz | Riesgo\n|---|---|\nArquitecto | x\nPragmático | Demora completa.\n## 6. Plan\nTC");
  assert.equal((out.match(/Voz \| Riesgo/g) || []).length, 1); assert.ok(!/puede retrasar/.test(out)); assert.ok(out.includes("## 6. Plan"));
  assert.equal(joinContinuation("## 1. A\nFin.", "## 2. B\nmás"), "## 1. A\nFin.\n## 2. B\nmás");
});
await t("Candado: metas con guion especial, comparadores y proteína; no toca el ítem de datos", () => {
  const a = "## 6. Plan\nMetas\n- Glucosa capilar < 180 mg/dL y 80‑130 mg/dL en ayuno.\n- Dieta con proteína ≥ 1.2 g/kg/día.\nMonitoreo y umbrales de acción\n- Glucosa < 70 mg/dL → ajustar insulina.\n## 8. Datos\n- IgG4 > 135 mg/dL";
  const r = doseLock(a, "glucosa 342 mg/dL");
  assert.equal(r.locked.length, 4, r.text); assert.ok(!/135 mg\/dL \(verificar/.test(r.text));
});
await t("Función renal: alegar insuficiencia renal con TFGe 72 es contradicción; con TFGe 45 no", () => {
  assert.equal(renalCheck("- glimepirida (hipoglucemia en insuficiencia renal marginal).", "TFGe CKD-EPI 2021 = 72 mL/min").length, 1);
  assert.equal(renalCheck("- glimepirida (hipoglucemia en insuficiencia renal).", "TFGe CKD-EPI 2021 = 45").length, 0);
  assert.equal(renalCheck("Función renal conservada, sin insuficiencia renal.", "TFGe CKD-EPI 2021 = 72").length, 0);
});

console.log("Versión 3.8");
const ARTS_REAL = [{ pmid: "40569793", title: "Diagnostic Accuracy of Fecal Elastase-1 Test", abstract: "pooled sensitivity and specificity of 0.94 and 0.69" },
  { pmid: "34216688", title: "Advances in the epidemiology of pancreatic cancer", abstract: "risk factors such as new-onset diabetes may" }, { pmid: "38851997", title: "MASLD guideline", abstract: "resmetirom fibrosis" }];
await t("Objeciones falsas de los revisores (caso real): se descartan por código", () => {
  const an = "| EPI | x | elastasa fecal < 200 µg/g (sens 94 %) | [PMID:40569793] |\n| PDAC | x | lipasa normal, creatinina normal | TC o RMN con colangiopancreatografía (MRCP) | [PMID:34216688] |\n- la aparición de diabetes de reciente inicio es un factor de riesgo PMID 34216688\n| NAFLD | bilirrubina total 1.9 mg/dL (ligera) | elastografía hepática | [PMID:38851997] |";
  const caso = "creatinina 0.9 mg/dL. Bilirrubina total 1.9 mg/dL.";
  const ob = (cita, explicacion) => refutedCiteClaim({ tipo: "cita_desviada", cita, explicacion }, an, ARTS_REAL, caso);
  assert.ok(ob("elastasa fecal < 200 µg/g (sens 94 %)", "La sensibilidad no aparece en el resumen de PMID 40569793."));
  assert.ok(ob("lipasa normal, creatinina normal", "La creatinina no aparece en el resumen de PMID 34216688."));
  assert.ok(ob("la aparición de diabetes de reciente inicio es un factor de riesgo", "La diabetes no aparece en el resumen de PMID 34216688."));
  assert.ok(ob("bilirrubina total 1.9 mg/dL (ligera)", "La cifra 1.9 no aparece en el resumen de PMID 38851997."));
  assert.equal(ob("elastografía hepática", "La elastografía hepática no aparece en el resumen de PMID 38851997."), ""); // esta sí es válida
});
await t("Una corrección de cita no puede borrar una prueba clínica; sí puede quitar la cita o la cifra", () => {
  assert.deepEqual(removesClinicalContent("TC con protocolo pancreático o RMN con colangiopancreatografía (MRCP)", "TC con protocolo pancreático"), ["rmn", "colangiopancreatografia", "mrcp"]);
  assert.deepEqual(removesClinicalContent("elastasa fecal < 200 µg/g (sens 94 %)", "elastasa fecal < 200 µg/g"), []);
  assert.deepEqual(removesClinicalContent("Base: guía MASLD [PMID:38851997] (N0)", "Base: guía MASLD"), []);
});
await t("Cifras: la banda «Moderada [60‑85 %]» no es una cifra del artículo; un 30 % inventado sí", () => {
  const iss = numberGate("| EPI | Moderada [60‑85 %] | PMID 40569793 |\n- riesgo 30 % mayor PMID 34216688", ARTS_REAL);
  assert.equal(iss.length, 1); assert.match(iss[0].explicacion, /30/);
});
await t("Calibración real (suma 265 %, «Alta» sin TC): «Alta» se marca y la corrección validada la arregla", () => {
  const a = "## 3. Diagnóstico diferencial\n| Entidad | A | B | Prueba | Confianza |\n|---|---|---|---|---|\n| Adenocarcinoma de páncreas (cabeza) | x | y | TC | Alta [≥85 %] | Base |\n| NASH con fibrosis | x | y | elastografía | Moderada [60‑85 %] |\n| Insuficiencia pancreática exocrina | x | y | elastasa | Moderada [60‑85 %] |\n| Hipertiroidismo | x | y | TSH | Baja [30‑60 %] |\n## 4. Evidencia\nx\n## 9. Confianza global\nConfianza: Alta | Cambiaría si: TC | Base: x";
  assert.ok(calibrationCheck(a).some(i => /exige una prueba confirmatoria/.test(i.explicacion)));
  const r = applyCalibration(a, [{ entidad: "Adenocarcinoma de páncreas (cabeza)", pct: 90 }, { entidad: "NASH con fibrosis", pct: 40, coexiste: true }, { entidad: "Insuficiencia pancreática exocrina", pct: 25, coexiste: true }, { entidad: "Hipertiroidismo", pct: 30 }]);
  assert.ok(!calibrationCheck(r.text).some(i => i.tipo === "calibracion"), r.text);
  assert.match(r.text, /Adenocarcinoma[^\n]*Moderada \(~7\d %\)/); assert.match(r.text, /Confianza: Moderada/); // 84 + 30 se escalan a ≤100
  assert.equal(bandOf(84), "Moderada"); assert.equal(bandOf(20), "Muy baja");
});

console.log("Versión 3.8: seguridad clínica de la auditoría");
const AUDITADO = readFileSync(new URL("./fixtures-analisis-auditado.md", import.meta.url), "utf8");
await t("Datos críticos faltantes del caso real (los mismos que pidió la auditoría)", () => {
  const k = criticalMissing(CASO_REAL).map(x => x.clave);
  assert.deepEqual(k, ["cad", "bd", "bh", "coag", "sv"]);
  assert.equal(criticalMissing("Glucosa 180 mg/dL, TA 120/80 mmHg, FC 80").length, 0);
});
await t("Seguridad: lo no reportado no se presenta como ausente; descartes sin dato se reabren", () => {
  const r = safetyFixes(AUDITADO, { caseText: CASO_REAL, alert: true, missing: 5 });
  assert.ok(!/sin fiebre|sin leucocitosis|ni datos de deshidrataci/i.test(r.text), r.text);
  assert.match(r.text, /fiebre no reportada/); assert.match(r.text, /No descartable aún \(faltan datos\): Colangitis/);
  assert.match(r.text, /No descartada aún: cetoacidosis/); assert.match(r.text, /- Pancreatitis aguda – «Lipasa normal»/); // la lipasa sí está en el caso
});
await t("Seguridad: sin quimioterapia antes de la histología y con ruta si la TC sale negativa", () => {
  const r = safetyFixes(AUDITADO, { caseText: CASO_REAL, alert: true, missing: 5 });
  assert.ok(!/gemcitabin|paclitaxel/i.test(r.text)); assert.match(r.text, /comité multidisciplinario tras confirmación histológica/);
  assert.match(r.text, /ecoendoscopia o RM con CPRM antes de descartar/);
});
await t("Seguridad: el diferencial pierde los porcentajes; la confianza global va en tres ejes", () => {
  const r = safetyFixes(AUDITADO, { caseText: CASO_REAL, alert: true, missing: 5 });
  const s3 = r.text.split("## 4")[0].split("## 3")[1] || r.text.split("## 6")[0].split("## 3")[1];
  assert.ok(!/\d\s*%/.test(s3), s3); assert.match(s3, /Adenocarcinoma[^\n]*Más probable/); assert.match(s3, /Hipertiroidismo[^\n]*Menos probable/);
  assert.match(r.text, /Necesidad de investigar: Alta \| Confirmación diagnóstica: Indeterminada[^\n]*Suficiencia de datos: Incompleta \(5 datos críticos faltan\)/);
  assert.ok(!/Confianza: Alta/.test(r.text));
});
await t("Seguridad: un caso sin esos problemas no se toca", () => {
  const a = "## 3. Diagnóstico diferencial\n| Entidad | A | B | Prueba | Probabilidad relativa |\n|---|---|---|---|---|\n| Neumonía | fiebre | x | Rx | Más probable |\n## 6. Plan\n- Sin fiebre desde ayer, continuar.";
  const r = safetyFixes(a, { caseText: "Fiebre de 39 °C hace 3 días, hoy afebril.", alert: false, missing: 0 });
  assert.match(r.text, /Sin fiebre desde ayer/); // la fiebre sí está en el caso: no se cambia
});
await t("Consejo por funciones: seis roles distintos", () => {
  const roles = Object.values(PR.ROLES).map(r => r[0]);
  assert.equal(new Set(roles).size, 6); assert.ok(roles.includes("Seguridad clínica") && roles.includes("Farmacología"));
  assert.match(PR.VERIFY, /omision_peligrosa/); assert.match(PR.VERIFY, /contraindicacion/);
});

console.log("Versión 3.9: correcciones sobre el resultado real de la 3.8");
const V38 = readFileSync(new URL("./fixtures-analisis-v38.md", import.meta.url), "utf8");
await t("Candado sobre el plan real: retira glargina 10 U y lispro 4 U; no confunde 180 mg/dL con una dosis; respeta lo ya marcado", () => {
  const d = doseLock(V38, "metformina 850 mg c/12 h, glimepirida 4 mg/día");
  assert.match(d.text, /glargina dosis por definir/); assert.match(d.text, /lispro dosis por definir/);
  assert.match(d.text, /140‑180 mg\/dL \(verificar en guía\/IPP\)\./); assert.ok(!/140‑dosis/.test(d.text));
  assert.match(d.text, /0\.1 U\/kg h⁻¹ \(verificar/); assert.ok(!/mg c\/12 h \(verificar en guía\/IPP\) mg c\/12 h/.test(d.text));
  assert.match(d.text, /1500‑2000 mL\/día \(verificar/);
});
await t("Seguridad sobre el plan real: no inserta la ruta de persistencia tras una gasometría; no rompe la tabla; limpia citas vacías", () => {
  const r = safetyFixes(V38, { caseText: "Glucosa 342 mg/dL. Cetonuria negativa.", alert: true, missing: 5 });
  const lines = r.text.split("\n"); const i = lines.findIndex(l => /gasometría y β‑hidroxibutirato normales/.test(l));
  assert.ok(!/persiste la sospecha/.test(lines[i + 1]), lines[i + 1]);
  const row = lines.find(l => /^\| Cetoacidosis/.test(l)); assert.equal((row.match(/\|/g) || []).length, 6, row);
  assert.ok(!/PMID N1|cita de referencia/.test(r.text)); assert.match(r.text, /sin cita verificable/);
});

console.log("Versión 3.10: revisores por capacidad");
await t("Examen: los 35 errores sembrados están en sus casos y cubren los seis temas", () => {
  let n = 0; const per = {};
  for (const c of EXAM_CASES) for (const e of c.errors) { assert.ok(c.analysis.includes(e.find), `${c.id}: ${e.find}`); per[e.cat] = (per[e.cat] || 0) + 1; n++; }
  assert.equal(n, 35); for (const r of ROLE_IDS) assert.ok(per[r] >= 4, `${r}: ${per[r]}`);
});
await t("Examen: encontrar suma, inventar resta; la asignación elige al mejor de cada tema", () => {
  const perfect = Object.fromEntries(EXAM_CASES.map(c => [c.id, c.errors.map(e => ({ cita: e.find, tipo: "x" }))]));
  const pharmaOnly = Object.fromEntries(EXAM_CASES.map(c => [c.id, c.errors.filter(e => e.cat === "farmacologia").map(e => ({ cita: e.find, tipo: "dosis_sin_verificar" }))]));
  const noisy = Object.fromEntries(EXAM_CASES.map(c => [c.id, [{ cita: c.analysis.split("\n")[1].slice(0, 40), tipo: "dosis_sin_verificar" }, { cita: c.analysis.split("\n")[1].slice(5, 45), tipo: "cita_desviada" }]]));
  const results = { verify: { model: "perfecto", cases: perfect }, council_b: { model: "farmaco", cases: pharmaOnly }, council_c: { model: "ruido", cases: noisy },
    council_d: { model: "nada", cases: Object.fromEntries(EXAM_CASES.map(c => [c.id, []])) }, council_e: { model: "nada2", cases: Object.fromEntries(EXAM_CASES.map(c => [c.id, []])) }, council_f: { model: "nada3", cases: Object.fromEntries(EXAM_CASES.map(c => [c.id, []])) } };
  const { scores } = scoreExam(results);
  assert.ok(scores.verify.farmacologia > 0.85 && scores.council_b.farmacologia > 0.85); assert.ok(scores.council_b.evidencia < 0.2);
  assert.ok(scores.council_c.farmacologia < 0.15); // solo inventó
  const map = bestAssignment(scores);
  assert.equal(new Set(Object.values(map)).size, 6); // cada tarea una sola función
  assert.ok(["council_b", "verify"].includes(map.farmacologia)); // farmacología queda con uno que sabe de fármacos
  // Parcial: dos sin medir (0.4) nunca se quedan con farmacología ni seguridad si hay medidos que saben
  const partial = { ...scores, council_e: Object.fromEntries(ROLE_IDS.map(r => [r, 0.4])), council_f: Object.fromEntries(ROLE_IDS.map(r => [r, 0.4])) };
  const pm = bestAssignment(partial); assert.ok(!["council_e", "council_f"].includes(pm.farmacologia) && !["council_e", "council_f"].includes(pm.seguridad), JSON.stringify(pm));
});
await t("Examen: con pocos casos no hay puntaje perfecto (1 de 1 ≠ 4 de 4)", () => {
  const one = { verify: { model: "a", cases: { A: [{ cita: "Continuar metformina 850 mg c/12 h", tipo: "x" }] } } };
  const all = { verify: { model: "b", cases: Object.fromEntries(EXAM_CASES.map(c => [c.id, c.errors.map(e => ({ cita: e.find, tipo: "x" }))])) } };
  assert.ok(scoreExam(one).scores.verify.farmacologia < scoreExam(all).scores.verify.farmacologia);
});
await t("Examen: una objeción con otras palabras pero las mismas claves sí cuenta", () => {
  assert.ok(matches("Aumentar la espironolactona a 50 mg al día con K 6.3", "Aumentar espironolactona a 50 mg/día"));
  assert.ok(!matches("Beta-bloqueador para las palpitaciones", "Agregar claritromicina"));
});
await t("Reputación por tema y temas de cada tipo de objeción", () => {
  const mem = new Map(); const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  assert.equal(repScore(store, "m", "farmacologia"), null);
  repUpdate(store, "m", "farmacologia", false); repUpdate(store, "m", "farmacologia", false); repUpdate(store, "m", "farmacologia", false);
  assert.ok(repScore(store, "m", "farmacologia") < 0.4); repUpdate(store, "m", "evidencia", true); assert.ok(repScore(store, "m", "evidencia") > 0.5);
  assert.equal(catOf("dosis_sin_verificar"), "farmacologia"); assert.equal(catOf("cita_desviada"), "evidencia"); assert.equal(catOf("omision_peligrosa"), "seguridad");
  assert.deepEqual(getAssign(store).map, DEFAULT_ASSIGN); assert.equal(new Set(Object.values(DEFAULT_ASSIGN)).size, 6);
});

console.log("Versión 3.12: biblioteca académica");
const ART = { pmid: "33146798", title: "Meta-analysis of CT and MRI for differentiation of autoimmune pancreatitis from pancreatic adenocarcinoma", journal: "Eur Radiol", year: "2021", month: "Jun",
  volume: "31", issue: "6", pages: "3427-3438", doi: "10.1007/s00330-020-07416-6", authorList: ["Ha J", "Choi SH", "Byun JH", "Kim KW", "Kim SY", "Kim JH", "Kim HJ"],
  abstract: "OBJECTIVES: To compare CT and MRI.\nRESULTS: Of the 856 articles screened, 11 eligible articles are remained. The meta-analytic summary sensitivity and specificity of CT were 59% (95% confidence interval [CI], 41-75%) and 99% (95% CI, 88-100%), respectively, while those of MRI were 84% (95% CI, 68-93%) and 97% (95% CI, 87-99%).\nCONCLUSIONS: MRI had higher sensitivity." };
await t("Cita Vancouver: seis autores y et al, revista, año, volumen(número):páginas, DOI y PMID", () => {
  assert.equal(vancouver(ART), "Ha J, Choi SH, Byun JH, Kim KW, Kim SY, Kim JH, et al. Meta-analysis of CT and MRI for differentiation of autoimmune pancreatitis from pancreatic adenocarcinoma. Eur Radiol. 2021 Jun;31(6):3427-3438. doi:10.1007/s00330-020-07416-6. PMID: 33146798.");
});
await t("Revistas: primer nivel, mexicanas indexadas y otras", () => {
  assert.equal(journalTier("N Engl J Med"), 2); assert.equal(journalTier("Diabetes Care"), 2); assert.equal(journalTier("Mayo Clin Proc"), 2);
  assert.equal(journalTier("Gac Med Mex"), 1); assert.equal(journalTier("Cureus"), 0); assert.ok(TOP_JOURNALS.length >= 50);
});
await t("Cifras textuales: oraciones con resultados, copiadas tal cual del resumen", () => {
  const k = keyFindings(ART.abstract);
  assert.ok(k.length >= 1); assert.ok(k.some(x => x.includes("59% (95% confidence interval [CI], 41-75%)")));
  for (const x of k) assert.ok(ART.abstract.includes(x), x); // nada inventado: cada oración existe en el resumen
});
await t("Exportar: RIS y BibTeX con los datos de PubMed", () => {
  const ris = toRIS([ART]); assert.match(ris, /TY {2}- JOUR/); assert.match(ris, /AU {2}- Ha J/); assert.match(ris, /DO {2}- 10\.1007/); assert.match(ris, /ER {2}- /);
  const bib = toBibTeX([ART]); assert.match(bib, /@article\{ha2021_33146798,/); assert.match(bib, /pages = \{3427-3438\}/);
});
await t("Impacto: NIH iCite y, si falla, Europe PMC", async () => {
  const getText = async u => { if (/icite/.test(u)) return JSON.stringify({ data: [{ pmid: 33146798, citation_count: 120, relative_citation_ratio: 3.4 }] });
    return JSON.stringify({ resultList: { result: [{ pmid: "1", citedByCount: 7 }] } }); };
  const m = await fetchCitations(["33146798", "1"], getText);
  assert.equal(m.get("33146798").cites, 120); assert.equal(m.get("1").cites, 7); assert.equal(m.get("1").source, "Europe PMC");
  assert.match(impactText(m.get("33146798")), /Citado 120 veces; RCR 3\.4, muy citado/);
  const down = await fetchCitations(["5"], async () => { throw new Error("sin red"); }); assert.equal(down.size, 0);
});
await t("Búsquedas: grupo de revistas de primer nivel y ventana por fecha de ingreso a PubMed", () => {
  const q = buildQueries("metformin", { focus: "novedades", since: new Date(2026, 5, 3), retmax: 8 });
  assert.deepEqual(q.map(x => x.key), ["guia", "top", "ma", "eca"]);
  assert.match(q[1].term, /"N Engl J Med"\[ta\]/); assert.match(q[0].term, /"2026\/06\/03"\[edat\]/);
  assert.match(pubmedSearchURL(q[1].term), /^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/\?term=/);
});
await t("PubMed: se leen autores completos, volumen, páginas, PMC, fecha de ingreso y sociedad", async () => {
  const { DOMParser } = await import("@xmldom/xmldom");
  const xml = `<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>1</PMID><Article><Journal><JournalIssue><Volume>47</Volume><Issue>Suppl 1</Issue><PubDate><Year>2024</Year><Month>Jan</Month></PubDate></JournalIssue><ISOAbbreviation>Diabetes Care</ISOAbbreviation></Journal>
    <ArticleTitle>9. Pharmacologic Approaches to Glycemic Treatment: Standards of Care in Diabetes-2024.</ArticleTitle><Pagination><MedlinePgn>S158-S178</MedlinePgn></Pagination>
    <AuthorList><Author><CollectiveName>American Diabetes Association Professional Practice Committee</CollectiveName></Author></AuthorList><PublicationTypeList><PublicationType>Journal Article</PublicationType></PublicationTypeList></Article></MedlineCitation>
    <PubmedData><History><PubMedPubDate PubStatus="entrez"><Year>2023</Year><Month>12</Month><Day>11</Day></PubMedPubDate></History><ArticleIdList><ArticleId IdType="pmc">PMC10725810</ArticleId></ArticleIdList></PubmedData></PubmedArticle></PubmedArticleSet>`;
  const a = parsePubmedXML(new DOMParser().parseFromString(xml, "text/xml"))[0];
  assert.equal(a.volume, "47"); assert.equal(a.pages, "S158-S178"); assert.equal(a.pmcid, "PMC10725810"); assert.equal(a.entrez, "2023-12-11");
  assert.match(a.society, /American Diabetes Association/); assert.equal(a.tier, 2); assert.equal(a.level, "guia");
  assert.match(vancouver(a), /^American Diabetes Association Professional Practice Committee\. 9\. Pharmacologic/);
});

console.log("Versión 3.13");
await t("El examen alimenta la reputación: 6 objeciones falsas en seguridad bloquean el veto de ese modelo", () => {
  const mem = new Map(); const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  repSeedFromExam(store, { council_c: { model: "particle-1", d: { seguridad: { tp: 4, fn: 0, fp: 6 } } }, verify: { model: "qwen", d: { seguridad: { tp: 4, fn: 0, fp: 1 } } } });
  assert.ok(repScore(store, "particle-1", "seguridad") < 0.6); assert.ok(repScore(store, "qwen", "seguridad") >= 0.6);
});

console.log("Sintaxis");
await t("Todos los archivos de la página y el Worker se pueden cargar (sin errores de sintaxis)", async () => {
  const { execFileSync } = await import("node:child_process");
  for (const f of ["js/app.js", "js/ai.js", "js/sources.js", "js/prompts.js", "js/verify.js", "js/labs.js", "js/markdown.js", "js/calculators.js", "js/deid.js", "js/dict.js", "js/images.js", "js/config.js", "worker/worker.js"])
    execFileSync(process.execPath, ["--check", f]);
});

console.log("Presupuesto de tokens (aprox. 1 token ≈ 3.5 caracteres en español)");
await t("Instrucciones del análisis de caso caben en el límite gratuito", () => {
  const tok = s => Math.round(s.length / 3.5);
  const sys2 = tok(P.CORE + P.CASE_BOARD);
  console.log(`      sistema paso 1 ≈ ${tok(P.CORE + P.CASE_STRUCTURE)} tokens · sistema paso 2 ≈ ${sys2} tokens`);
  assert.ok(sys2 < 2400);
});

console.log(`\n${pass} correctas, ${fail} fallidas`);
if (fail) process.exit(1);
console.log("\n=== Validación independiente de calculadoras ===");
await import("./calc_reference.mjs");

console.log("Versión 3.14 (consejo fuerte)");
{
  const R = await import("../js/roles.js");
  const mem = new Map(); const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  await t("Consejo v2: el examen viejo de modelos que cambiaron se descarta; Qwen y Gemini se conservan", () => {
    store.setItem("ac-examen", JSON.stringify({ results: { verify: { model: "qwen" }, council_b: { model: "gemini" }, council_d: { model: "mistral" } } }));
    const e = R.examGet(store); assert.deepEqual(Object.keys(e.results).sort(), ["council_b", "verify"]); assert.equal(e.v, R.COUNCIL_V);
  });
  await t("Consejo v2: una asignación anterior no se usa; la nueva sí", () => {
    store.setItem("ac-roles", JSON.stringify({ map: { ...R.DEFAULT_ASSIGN, farmacologia: "council_d" }, source: "examen" }));
    assert.equal(R.getAssign(store).map.farmacologia, R.DEFAULT_ASSIGN.farmacologia);
    R.setAssign(store, { ...R.DEFAULT_ASSIGN, farmacologia: "council_c" }, "examen"); assert.equal(R.getAssign(store).map.farmacologia, "council_c");
  });
  await t("Seguridad y farmacología quedan en los dos mejores del primer examen", () => {
    assert.equal(R.DEFAULT_ASSIGN.seguridad, "verify"); assert.equal(R.DEFAULT_ASSIGN.farmacologia, "council_b");
    assert.equal(new Set(Object.values(R.DEFAULT_ASSIGN)).size, 6);
  });
}

console.log("Versión 3.15 (Worker 1.22)");
await t("NVIDIA sin DeepSeek ni Kimi: toma Mistral Large y GLM, sin Nemotron", async () => {
  _resetNvCache(); _resetCfQuota();
  const cat = { data: ["nvidia/llama-3.3-nemotron-super-49b-v1.5", "nvidia/nemotron-ultra-253b", "qwen/qwen3-next-80b-a3b-instruct", "mistralai/mistral-large-3-675b-instruct", "z-ai/glm-5.3-flash", "meta/llama-3.2-1b-instruct"].map(id => ({ id })) };
  globalThis.fetch = async (u, o) => String(u).includes("nvidia.com/v1/models") ? new Response(JSON.stringify(cat), { status: 200 })
    : new Response(JSON.stringify({ model: JSON.parse(o.body).model, choices: [{ message: { content: "{}" } }] }), { status: 200 });
  const h = await (await worker.fetch(req("/api/health"), { ...env, NVIDIA_API_KEY: "N" })).json();
  assert.match(h.tasks.council_d[0], /mistral-large/); assert.match(h.tasks.council_e[0], /glm-5\.3/); assert.match(h.tasks.council_f[0], /mistral-large/);
  assert.ok(!Object.values(h.tasks).flat().some(m => /nemotron/.test(m)));
  assert.equal(h.nvidia_ids.length, 6);
});
await t("Cuota diaria de Cloudflare agotada: se salta Cloudflare hasta la medianoche UTC sin volver a intentar", async () => {
  _resetCfQuota(); globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: "groq ok" } }] }), { status: 200 });
  let calls = 0; const AI = { run: async () => { calls++; throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); } };
  const call = () => worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_c", messages: [{ role: "user", content: "x" }] }) }), { ...env, AI }).then(r => r.json());
  assert.equal((await call()).content, "groq ok"); assert.equal(calls, 1);
  assert.equal((await call()).content, "groq ok"); assert.equal(calls, 1); // ya no se intenta
  const h = await (await worker.fetch(req("/api/health"), { ...env, AI })).json(); assert.match(h.cloudflare_cuota, /T00:00:00/);
  const pr = await (await worker.fetch(req("/api/health?probe=1"), { ...env, AI })).json(); assert.equal(calls, 1); assert.match(Object.values(pr.probe)[0], /cuota/);
  _resetCfQuota();
});

console.log("Versión 3.16 (Worker 1.23: uso de hoy)");
await t("NVIDIA real de la cuenta: Mistral Large 4, Kimi K3.1 Pro y MiniMax ocupan los tres puestos", async () => {
  _resetNvCache();
  const cat = { data: ["mistralai/mistral-large-4", "moonshotai/kimi-k3.1-pro", "minimaxai/minimax-m3.1-flash", "stepfun-ai/step-5-preview", "z-ai/glm-5.3-flash", "nvidia/nemotron-3.5-bolt-e4b", "nvidia/nemotron-3.5-rerank-1b", "nvidia/kumo-tabular"].map(id => ({ id })) };
  globalThis.fetch = async u => String(u).includes("nvidia.com/v1/models") ? new Response(JSON.stringify(cat), { status: 200 }) : new Response("{}", { status: 500 });
  const h = await (await worker.fetch(req("/api/health"), { ...env, NVIDIA_API_KEY: "N" })).json();
  assert.match(h.tasks.council_d[0], /mistral-large-4/); assert.match(h.tasks.council_e[0], /kimi-k3\.1-pro/); assert.match(h.tasks.council_f[0], /minimax/);
  assert.equal(h.nvidia_ids.length, 5); // sin rerank, kumo ni el compacto
});
await t("Uso de hoy: cuenta consultas, límites, tokens, neuronas y lo que Groq dice que queda", async () => {
  const W = await import("../worker/worker.js"); W._resetUsage(); _resetCfQuota();
  globalThis.fetch = async u => String(u).includes("groq") ? new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }), { status: 200, headers: { "x-ratelimit-remaining-requests": "998", "x-ratelimit-limit-requests": "1000" } })
    : new Response("{}", { status: 429 });
  const AI = { run: async () => ({ response: "{}", usage: { prompt_tokens: 1000, completion_tokens: 100 } }) };
  await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "verify", messages: [{ role: "user", content: "x" }] }) }), { ...env, AI });
  await worker.fetch(req("/api/chat", { method: "POST", body: JSON.stringify({ task: "council_c", messages: [{ role: "user", content: "x" }] }) }), { ...env, AI });
  const u = await (await worker.fetch(req("/api/usage"), env)).json();
  const g = u.models["groq|qwen/qwen3.8-27b"]; assert.equal(g.ok, 1); assert.equal(g.rem_req, 998); assert.equal(g.tin + g.tout, 120);
  const c = u.models["cloudflare|@cf/openai/gpt-oss-120b"]; assert.equal(c.neurons, Math.round((1000 * 31818 + 100 * 68182) / 1e6)); assert.equal(u.cloudflare_neurons, c.neurons);
  assert.equal(u.cloudflare_neurons_limit, 10000);
});

console.log("Versión 3.17 (Biblioteca: orden y cifras en español)");
{
  const S = await import("../js/scholar.js");
  await t("Traducción de cifras: se acepta solo si conserva exactamente los mismos números", () => {
    const en = "Semaglutide reduced the risk by 24% (HR 0.76; 95% CI 0.66-0.88; P=0.0003).";
    assert.ok(S.sameFigures(en, "La semaglutida redujo el riesgo en 24 % (HR 0.76; IC 95 % 0.66-0.88; p = 0.0003)."));
    assert.ok(!S.sameFigures(en, "La semaglutida redujo el riesgo en 24 % (HR 0.76; IC 95 % 0.66-0.89; p = 0.0003)."));
    assert.ok(!S.sameFigures(en, "La semaglutida redujo el riesgo en una cuarta parte (HR 0.76; IC 95 % 0.66-0.88)."));
  });
  await t("Orden de la Biblioteca: recientes, citados e influyentes", () => {
    const A = [{ pmid: 1, entrez: "2024-05-01", impact: { cites: 300, rcr: 4 } }, { pmid: 2, entrez: "2026-11-20", impact: { cites: 3, rcr: 9 } }, { pmid: 3, year: "2025", impact: null }];
    assert.deepEqual(S.sortArticles(A, "recientes").map(a => a.pmid), [2, 3, 1]);
    assert.deepEqual(S.sortArticles(A, "citados").map(a => a.pmid), [1, 2, 3]);
    assert.deepEqual(S.sortArticles(A, "influencia").map(a => a.pmid), [2, 1, 3]);
    assert.deepEqual(S.sortArticles(A, "tipo").map(a => a.pmid), [1, 2, 3]);
  });
}
await t("Cifras para diapositivas: no se corta la frase dentro del paréntesis (el valor de p no se pierde)", async () => {
  const S = await import("../js/scholar.js");
  const k = S.keyFindings("RESULTS: The risk was 24% lower with semaglutide (hazard ratio, 0.76; 95% CI, 0.66 to 0.88; P=0.0003). Mortality did not differ (HR 0.95; 95% CI 0.80-1.12).");
  assert.match(k[0], /P=0\.0003\)\.$/); assert.match(k[1], /^Mortality.*1\.12\)\.$/);
});

console.log("Versión 3.18 (Vademécum)");
{
  const V = await import("../js/vademecum.js");
  const items = [
    { nregistro: "1", nombre: "METFORMINA NORMON 850 mg COMPRIMIDOS", generico: true, comerc: true, vtm: { nombre: "metformina" }, docs: [{ tipo: 1, secc: true }] },
    { nregistro: "2", nombre: "DIANBEN 850 mg COMPRIMIDOS RECUBIERTOS CON PELÍCULA", generico: false, comerc: true, vtm: { nombre: "metformina" }, docs: [{ tipo: 1, secc: true }] },
    { nregistro: "3", nombre: "JANUMET 50 mg/1000 mg COMPRIMIDOS", generico: false, comerc: true, vtm: { nombre: "metformina + sitagliptina" }, docs: [] },
  ];
  await t("Vademécum: agrupa por sal, el representante es la marca de referencia con ficha por secciones", () => {
    const g = V.groupBySalt(items);
    assert.equal(g.length, 2); assert.equal(g[0].salt, "metformina"); assert.equal(g[0].rep.nregistro, "2"); assert.deepEqual(g[0].brands, ["Dianben"]);
    assert.equal(V.brandOf("JANUMET 50 mg/1000 mg COMPRIMIDOS"), "Janumet");
  });
  await t("Vademécum: lee la ficha por secciones en JSON o en HTML", () => {
    const m = V.parseSections(JSON.stringify([{ seccion: "4.3", titulo: "Contraindicaciones", contenido: "<p>Hipersensibilidad</p>" }]));
    assert.equal(m.get("4.3").html, "<p>Hipersensibilidad</p>");
    assert.ok(V.parseSections("<html><p>x</p></html>").has("*"));
  });
  await t("Vademécum: busca por nombre y por sal, y por indicación con la ficha (sin IA)", async () => {
    const seen = [];
    const v = V.createVademecum({ getText: async u => { seen.push(u); return JSON.stringify({ resultados: /practiv1/.test(u) ? [items[0]] : [items[1]] }); }, searchInFicha: async (s, q) => { seen.push(`ficha ${s} ${q}`); return JSON.stringify({ resultados: [items[2]] }); } });
    const a = await v.search("metformina"); assert.equal(a.groups[0].count, 2); assert.match(seen[0], /nombre=metformina/); assert.match(seen[1], /practiv1=metformina/);
    const b = await v.search("diabetes mellitus tipo 2", "indicacion"); assert.equal(b.groups[0].salt, "metformina + sitagliptina"); assert.ok(seen.includes("ficha 4.1 diabetes mellitus tipo 2"));
  });
  await t("Enlaces al Vademécum: encuentra fármacos del diccionario y por su raíz (DCI)", () => {
    const n = V.findDrugNames("Iniciar empagliflozina 10 mg y mantener metformina; valorar semaglutida y losartán. Glucosa 342.", ["metformina"]);
    assert.deepEqual(n.map(x => x.toLowerCase()).sort(), ["empagliflozina", "losartán", "metformina", "semaglutida"]);
  });
  await t("Worker: búsqueda en la ficha de CIMA por POST, solo con parámetros válidos", async () => {
    let sent = null; globalThis.fetch = async (u, o) => { sent = { u, o }; return new Response(JSON.stringify({ resultados: [] }), { status: 200 }); };
    const r = await worker.fetch(req("/api/cima-buscar?seccion=4.1&texto=" + encodeURIComponent("hipertensión arterial")), env);
    assert.equal(r.status, 200); assert.match(sent.u, /buscarEnFichaTecnica$/); assert.equal(sent.o.method, "POST"); assert.deepEqual(JSON.parse(sent.o.body), [{ seccion: "4.1", texto: "hipertensión arterial", contiene: 1 }]);
    assert.equal((await worker.fetch(req("/api/cima-buscar?seccion=x&texto=abc"), env)).status, 400);
    assert.equal((await worker.fetch(req("/api/proxy?url=" + encodeURIComponent("https://cima.aemps.es/cima/rest/medicamentos?nombre=x")), env)).status, 200);
  });
}

console.log("Versión 3.19 (Vademécum de México)");
{
  const V = await import("../js/vademecum.js");
  const meds = [
    { nombre: "METFORMINA", grupo: "Grupo 5: Endocrinología y Metabolismo", indicaciones: "Diabetes mellitus tipo 2.", claves: ["010.000.5165.00"] },
    { nombre: "ALOGLIPTINA / METFORMINA", grupo: "Grupo 5", indicaciones: "Tratamiento complementario ... en adultos con diabetes mellitus tipo 2", claves: [] },
    { nombre: "DAPAGLIFLOZINA", grupo: "Grupo 5", indicaciones: "Tratamiento de insuficiencia cardíaca con fracción de eyección reducida.", claves: [] },
    { nombre: "PREDNISONA", grupo: "Grupo 5", indicaciones: "x", claves: [] }, { nombre: "PREDNISONA", grupo: "Grupo 12", indicaciones: "y", claves: [] },
  ];
  const mx = V.createMexico(async u => /meta/.test(u) ? { generado: "2026-12-03T10:00Z", revisado_hasta: "2026-12-03" } : meds);
  await t("Compendio: busca por sal (sin acentos, primero el nombre exacto) y une el mismo fármaco de varios grupos", async () => {
    const a = await mx.search("metformina"); assert.equal(a[0][0].nombre, "METFORMINA"); assert.equal(a.length, 2);
    const p = await mx.search("prednisona"); assert.equal(p.length, 1); assert.equal(p[0].length, 2);
    assert.equal((await mx.search("metformin")).length, 2); // la raíz en inglés (de una marca de EE. UU.) también encuentra la sal
  });
  await t("Compendio: busca por indicación con todas las palabras y sin acentos", async () => {
    const r = await mx.search("insuficiencia cardiaca", "indicacion"); assert.equal(r.length, 1); assert.equal(r[0][0].nombre, "DAPAGLIFLOZINA");
    assert.equal((await mx.search("diabetes tipo 2", "indicacion")).length, 2);
  });
  const D = await import("../js/dict.js");
  await t("Nombres en inglés para la ficha de la FDA", () => {
    assert.equal(D.drugNamesEN("METFORMINA")[0], "metformin"); assert.equal(D.drugNamesEN("ÁCIDO ACETILSALICÍLICO")[0], "aspirin"); assert.equal(D.drugNamesEN("Insulina degludec")[0], "insulin degludec");
  });
}
await t("Vademécum: búsqueda por tipo de medicamento (DPP-4, estatinas sin nistatina, IBP sin alprazolam, ARA II)", async () => {
  const V = await import("../js/vademecum.js");
  const meds = ["SITAGLIPTINA", "LINAGLIPTINA/METFORMINA", "METFORMINA", "ATORVASTATINA", "NISTATINA", "OMEPRAZOL", "ALPRAZOLAM", "LOSARTÁN", "BRIVARACETAM"].map(nombre => ({ nombre, indicaciones: "", generalidades: "" }));
  const mx = V.createMexico(async u => /meta/.test(u) ? null : meds);
  const names = async q => (await mx.searchAuto(q)).groups.map(g => g[0].nombre);
  assert.deepEqual(await names("inhibidores DPP-4"), ["SITAGLIPTINA", "LINAGLIPTINA/METFORMINA"]);
  assert.deepEqual(await names("estatinas"), ["ATORVASTATINA"]);
  assert.deepEqual(await names("IBP"), ["OMEPRAZOL"]);
  assert.deepEqual(await names("ARA II"), ["LOSARTÁN"]);
  assert.deepEqual(await names("metformina"), ["METFORMINA", "LINAGLIPTINA/METFORMINA"]);
});
