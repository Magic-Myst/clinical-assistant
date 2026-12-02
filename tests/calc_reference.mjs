// Validación independiente de las calculadoras: cada fórmula se reescribe aquí desde la publicación
// original, sin copiar el código de la página, y se compara en valores publicados, en los límites
// de cada categoría y en 20,000 combinaciones al azar por calculadora.
import assert from "node:assert/strict";
import { CALCULATORS, runCalculator } from "../js/calculators.js";
import { verifiedCalcs, bayes } from "../js/labs.js";

const C = Object.fromEntries(CALCULATORS.map(c => [c.id, c]));
const run = (id, v) => runCalculator(C[id], v);
const num = s => +String(s).match(/-?\d+(?:\.\d+)?/)[0];
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; } catch (e) { fail++; console.log("  ✘ " + name + "\n    " + e.message.split("\n").slice(0, 4).join("\n    ")); } };
const rnd = (a, b, d = 0) => { const x = a + Math.random() * (b - a); return d ? Math.round(x * 10 ** d) / 10 ** d : Math.round(x); };
const pick = a => a[Math.floor(Math.random() * a.length)];
const N = 20000;

// ---------- Implementaciones de referencia ----------
const ref = {
  // IMC exacto con enteros: p y talla con 1 decimal → P=10p, H=10h; IMC = P·10⁵/H², redondeo a 1 decimal
  imc: (p, tcm) => { const P = Math.round(p * 10), H = Math.round(tcm * 10); return Math.floor((2 * 10 * P * 1e5 + H * H) / (2 * H * H)) / 10; },
  imcCat: b => b < 18.5 ? "bajo peso" : b < 25 ? "normal" : b < 30 ? "sobrepeso" : b < 35 ? "obesidad grado I" : b < 40 ? "obesidad grado II" : "obesidad grado III",
  ckd: (sex, age, scr) => { // Inker 2021, NEJM 385:1737
    const kappa = sex === "F" ? 0.7 : 0.9, alpha = sex === "F" ? -0.241 : -0.302;
    return Math.round(142 * Math.pow(Math.min(scr / kappa, 1), alpha) * Math.pow(Math.max(scr / kappa, 1), -1.2) * Math.pow(0.9938, age) * (sex === "F" ? 1.012 : 1));
  },
  kdigo: g => g >= 90 ? "G1" : g >= 60 ? "G2" : g >= 45 ? "G3a" : g >= 30 ? "G3b" : g >= 15 ? "G4" : "G5",
  fib4: (age, ast, alt, plt) => { const k = Math.sqrt(alt);
    if (Number.isInteger(k)) { const nu = age * ast, de = plt * k; return Math.floor((200 * nu + de) / (2 * de)) / 100; } // fracción exacta
    return Math.round(age * ast / (plt * k) * 100) / 100; }, // irracional: no hay mitades exactas
  meldna: (bili, inr, cr, na, dial) => { // OPTN/UNOS 2016
    const B = Math.max(bili, 1), I = Math.max(inr, 1), Cr = dial ? 4 : Math.min(Math.max(cr, 1), 4), Na = Math.min(Math.max(na, 125), 137);
    const mi = Math.round((0.957 * Math.log(Cr) + 0.378 * Math.log(B) + 1.12 * Math.log(I) + 0.643) * 10) / 10 * 10;
    const m = mi > 11 ? mi + 1.32 * (137 - Na) - 0.033 * mi * (137 - Na) : mi;
    return Math.min(40, Math.round(m));
  },
  child: (bili, alb, inr, asc, enc) => {
    const pb = bili < 2 ? 1 : bili <= 3 ? 2 : 3, pa = alb > 3.5 ? 1 : alb >= 2.8 ? 2 : 3, pi = inr < 1.7 ? 1 : inr <= 2.3 ? 2 : 3;
    return pb + pa + pi + asc + enc;
  },
  findrisc: (sex, age, bmi, waist, act, veg, htn, glu, fam) => {
    let s = age < 45 ? 0 : age <= 54 ? 2 : age <= 64 ? 3 : 4;
    s += bmi < 25 ? 0 : bmi <= 30 ? 1 : 3;
    s += sex === "M" ? (waist < 94 ? 0 : waist <= 102 ? 3 : 4) : (waist < 80 ? 0 : waist <= 88 ? 3 : 4);
    return s + (act ? 0 : 2) + (veg ? 0 : 1) + (htn ? 2 : 0) + (glu ? 5 : 0) + fam;
  },
  cha: (sex, age, chf, htn, dm, stroke, vasc) => {
    const va = chf + htn + (age >= 75 ? 2 : age >= 65 ? 1 : 0) + dm + 2 * stroke + vasc;
    return [va, va + (sex === "F" ? 1 : 0)];
  },
  homa: (g, i) => { const I = Math.round(i * 10); return Math.floor((2 * 100 * g * I + 4050) / (2 * 4050)) / 100; }, // g·i/405 exacto
  tyg: (tg, g) => Math.round(Math.log(tg * g / 2) * 100) / 100,
  // Bayes con aritmética entera exacta (entradas en % enteros), redondeo a 1 decimal, mitades hacia arriba
  post: (P, SE, SP, pos) => { const a = pos ? P * SE : P * (100 - SE), b = pos ? (100 - P) * (100 - SP) : (100 - P) * SP; return Math.floor((2000 * a + (a + b)) / (2 * (a + b))) / 10; },
};

console.log("Calculadoras: valores publicados");
t("CKD-EPI 2021: mujer 63 a, Cr 0.9 → 72", () => assert.equal(num(run("tfg", { sexo: "F", edad: 63, cr: 0.9 }).result), 72));
t("CKD-EPI 2021: hombre 50 a, Cr 1.0 → 92", () => assert.equal(num(run("tfg", { sexo: "M", edad: 50, cr: 1.0 }).result), 92));
t("CKD-EPI 2021: hombre 70 a, Cr 2.0 → 35 (G3b)", () => { const r = run("tfg", { sexo: "M", edad: 70, cr: 2.0 }); assert.equal(num(r.result), 35); assert.match(r.result, /G3b/); });
t("FIB-4: 55 a, AST 40, ALT 30, plaquetas 200 → 2.01 indeterminado", () => { const r = run("fib4", { edad: 55, ast: 40, alt: 30, plt: 200 }); assert.equal(num(r.result.replace("FIB-4", "")), 2.01); assert.match(r.result, /indeterminado/); });
t("FIB-4: 70 a usa corte 2.0 → 1.9 es bajo", () => assert.match(run("fib4", { edad: 70, ast: 25, alt: 25, plt: 184 }).result, /bajo/));
t("MELD-Na: bili 2, INR 1.5, Cr 1.2, Na 130 → 21 (MELD 15)", () => { const r = run("meld", { bili: 2, inr: 1.5, cr: 1.2, na: 130 }); assert.match(r.result, /MELD-Na 21 \(MELD 15\)/); });
t("MELD-Na: diálisis fija creatinina en 4", () => assert.equal(num(run("meld", { bili: 1, inr: 1, cr: 0.8, na: 137, dial: true }).result), ref.meldna(1, 1, 0.8, 137, true)));
t("MELD-Na: tope 40", () => assert.equal(num(run("meld", { bili: 40, inr: 8, cr: 6, na: 118 }).result), 40));
t("Child-Pugh: bili 2.5, alb 3.0, INR 1.8, ascitis leve, sin encefalopatía → 9, B", () => assert.match(run("child", { bili: 2.5, alb: 3.0, inr: 1.8, asc: "2", enc: "1" }).result, /^9 puntos — clase B/));
t("Child-Pugh: mínimo 5 = A, máximo 15 = C", () => { assert.match(run("child", { bili: 1, alb: 4, inr: 1, asc: "1", enc: "1" }).result, /^5 .*A/); assert.match(run("child", { bili: 5, alb: 2, inr: 3, asc: "3", enc: "3" }).result, /^15 .*C/); });
t("IMC: 70 kg, 170 cm → 24.2 normal; ICT 0.5 con cintura 85", () => { const r = run("imc", { peso: 70, talla: 170, cintura: 85 }); assert.match(r.result, /24\.2 .*normal/); assert.match(r.detail[0], /0\.5 — ≥0\.5/); });
t("HOMA-IR: glucosa 100, insulina 10 → 2.47", () => assert.match(run("homa", { glu: 100, ins: 10 }).result, /2\.47/));
t("TyG: TG 150, glucosa 100 → 8.92", () => assert.match(run("tyg", { tg: 150, glu: 100 }).result, /8\.92/));
t("Wells TEP: TVP + FC>100 → 4.5 probable", () => assert.match(run("wellstep", { tvp: true, fc: true }).result, /^4\.5 puntos — TEP probable/));
t("Wells TEP: exactamente 4 → poco probable", () => assert.match(run("wellstep", { tvp: true, hemo: true }).result, /poco probable/));
t("Wells TVP: alternativo resta 2", () => assert.match(run("wellstvp", { ca: true, otro: true }).result, /^-1 puntos — TVP poco probable/));
t("CURB-65: 3 criterios → alto", () => assert.match(run("curb", { c: true, u: true, e: true }).result, /^3 puntos — riesgo alto/));
t("qSOFA 2 de 3 → alerta", () => assert.equal(run("qsofa", { fr: true, pas: true }).level, "alert"));
t("HAS-BLED 3 → riesgo alto", () => assert.match(run("hasbled", { h: true, e: true, d: true }).result, /3 puntos — riesgo alto/));
t("CHA2DS2-VA / VASc: mujer 76, HTA, DM → 4 / 5", () => assert.match(run("cha2ds2", { sexo: "F", edad: 76, hta: true, dm: true }).result, /VA 4 · CHA₂DS₂-VASc 5/));
t("Bayes: pre 25%, S 79%, E 82% → 59.4% / 7.9%", () => assert.match(run("bayes", { pre: 25, sens: 79, esp: 82 }).result, /59\.4% si positiva · 7\.9% si negativa/));
t("FINDRISC: hombre 58, IMC 31, cintura 105, sin actividad, padres DM → 3+3+4+2+5 = 17 alto", () => assert.match(run("findrisc", { sexo: "M", edad: 58, imc: 31, cintura: 105, act: "no", veg: "si", fam: "5" }).result, /^17 puntos — riesgo alto/));
t("Síndrome metabólico: 3 criterios → cumple", () => assert.match(run("sm", { sexo: "F", cintura: 92, tg: 180, hdl: 45, pas: 120, pad: 75, glu: 95 }).result, /CUMPLE criterios \(3 de 5\)/));
t("Síndrome metabólico: PA sistólica alta sin diastólica cuenta", () => assert.match(run("sm", { sexo: "M", cintura: 95, tg: 160, pas: 140, glu: 90, hdl: 50 }).result, /CUMPLE criterios \(3 de 5\)/));
t("Síndrome metabólico: PA normal con un dato faltante queda pendiente", () => assert.match(run("sm", { sexo: "M", cintura: 95, tg: 160, pas: 120, glu: 90, hdl: 50 }).result, /incompleto: faltan pad/));

console.log("Calculadoras: límites de categoría (el texto debe coincidir con el número mostrado)");
t("IMC 24.96 se muestra 25 y se clasifica sobrepeso", () => { const r = run("imc", { peso: 62.4, talla: 158.1 }); assert.equal(ref.imcCat(num(r.result)), r.result.split("— ")[1]); });
t("TFGe que redondea a 60 es G2, no G3a", () => {
  for (let cr = 0.9; cr < 1.4; cr += 0.0005) { const r = run("tfg", { sexo: "M", edad: 70, cr }); assert.equal(r.result.match(/G\d\w?/)[0], ref.kdigo(num(r.result)), `Cr ${cr}: ${r.result}`); }
});
t("FIB-4 que redondea a 1.3 no se llama bajo", () => {
  for (let ast = 20; ast < 60; ast += 0.01) { const r = run("fib4", { edad: 50, ast, alt: 36, plt: 200 }); const f = num(r.result.replace("FIB-4", "")); assert.equal(/bajo/.test(r.result), f < 1.3, r.result); }
});

console.log("Calculadoras: datos imposibles se rechazan");
for (const [id, v, why] of [["imc", { peso: 70, talla: 1.7 }, "talla en metros"], ["fib4", { edad: 60, ast: 40, alt: 30, plt: 250000 }, "plaquetas en unidades"],
  ["tfg", { sexo: "F", edad: 60, cr: 80 }, "creatinina en µmol/L"], ["homa", { glu: 5.5, ins: 10 }, "glucosa en mmol/L"], ["meld", { bili: 2, inr: 1.5, cr: 1, na: 13 }, "sodio mal capturado"],
  ["bayes", { pre: 25, sens: 790, esp: 82 }, "porcentaje mayor a 100"], ["imc", { peso: -70, talla: 170 }, "número negativo"]])
  t(`Rechaza ${why}`, () => assert.ok(run(id, v).error, JSON.stringify(run(id, v))));

console.log(`Calculadoras: ${N.toLocaleString("es")} casos al azar por calculadora contra la referencia`);
t("IMC", () => { for (let i = 0; i < N; i++) { const p = rnd(35, 200, 1), h = rnd(140, 205, 1); const r = run("imc", { peso: p, talla: h }); const b = ref.imc(p, h); assert.equal(num(r.result), b); assert.equal(r.result.split("— ")[1], ref.imcCat(b)); } });
t("CKD-EPI 2021 y KDIGO", () => { for (let i = 0; i < N; i++) { const s = pick(["F", "M"]), a = rnd(18, 100), c = rnd(0.3, 12, 2); const r = run("tfg", { sexo: s, edad: a, cr: c }); const g = ref.ckd(s, a, c); assert.equal(num(r.result), g); assert.equal(r.result.match(/G\d\w?/)[0], ref.kdigo(g)); } });
t("FIB-4", () => { for (let i = 0; i < N; i++) { const a = rnd(18, 95), ast = rnd(8, 900), alt = rnd(5, 900), p = rnd(20, 600); assert.equal(num(run("fib4", { edad: a, ast, alt, plt: p }).result.replace("FIB-4", "")), ref.fib4(a, ast, alt, p)); } });
t("MELD-Na", () => { for (let i = 0; i < N; i++) { const b = rnd(0.2, 40, 1), inr = rnd(0.8, 6, 2), c = rnd(0.3, 8, 2), na = rnd(110, 150), d = Math.random() < 0.1; assert.equal(num(run("meld", { bili: b, inr, cr: c, na, dial: d }).result), ref.meldna(b, inr, c, na, d), `${b} ${inr} ${c} ${na} ${d}`); } });
t("Child-Pugh", () => { for (let i = 0; i < N; i++) { const b = rnd(0.3, 10, 1), al = rnd(1.5, 5, 1), inr = rnd(0.8, 4, 1), as = rnd(1, 3), en = rnd(1, 3); assert.equal(num(run("child", { bili: b, alb: al, inr, asc: String(as), enc: String(en) }).result), ref.child(b, al, inr, as, en)); } });
t("FINDRISC", () => { for (let i = 0; i < N; i++) { const s = pick(["F", "M"]), a = rnd(18, 90), b = rnd(17, 50, 1), w = rnd(60, 150), act = Math.random() < .5, veg = Math.random() < .5, h = Math.random() < .5, g = Math.random() < .5, f = pick([0, 3, 5]);
  assert.equal(num(run("findrisc", { sexo: s, edad: a, imc: b, cintura: w, act: act ? "si" : "no", veg: veg ? "si" : "no", antihta: h, gluhist: g, fam: String(f) }).result), ref.findrisc(s, a, b, w, act, veg, h, g, f)); } });
t("CHA₂DS₂-VA / VASc", () => { for (let i = 0; i < N; i++) { const s = pick(["F", "M"]), a = rnd(18, 100), f = () => Math.random() < .5 ? 1 : 0, [c, h, d, st, v] = [f(), f(), f(), f(), f()];
  const r = run("cha2ds2", { sexo: s, edad: a, icc: !!c, hta: !!h, dm: !!d, evc: !!st, vasc: !!v }); const [va, vasc] = ref.cha(s, a, c, h, d, st, v); assert.match(r.result, new RegExp(`VA ${va} · CHA₂DS₂-VASc ${vasc}$`)); } });
t("HOMA-IR y TyG", () => { for (let i = 0; i < N; i++) { const g = rnd(50, 400), ins = rnd(1, 80, 1), tg = rnd(30, 1500); assert.equal(num(run("homa", { glu: g, ins }).result.replace("HOMA-IR", "")), ref.homa(g, ins)); assert.equal(num(run("tyg", { tg, glu: g }).result.replace("TyG", "")), ref.tyg(tg, g)); } });
t("Bayes", () => { for (let i = 0; i < N; i++) { const p = rnd(1, 99), se = rnd(1, 99), sp = rnd(1, 99); const r = run("bayes", { pre: p, sens: se, esp: sp });
  const pp = ref.post(p, se, sp, true), pn = ref.post(p, se, sp, false);
  assert.match(r.result, new RegExp(`${pp}% si positiva · ${pn}% si negativa`), `${p} ${se} ${sp}`); const b = bayes(p, se, sp); assert.equal(b.postPos, pp); assert.equal(b.postNeg, pn); } });

console.log("Cálculos automáticos del caso");
const L = verifiedCalcs("Mujer de 63 años. Glucosa 342 mg/dL, sodio 136, BUN 17, creatinina 0.9, AST 38, ALT 35, plaquetas 210, HbA1c 11.8% (hace 8 meses 7.4%).").join("\n");
t("Glucosa 342 → 19 mmol/L, no cumple ≥600", () => { assert.match(L, /= 19 mmol\/L/); assert.match(L, /NO cumple el criterio de glucosa/); });
t("Osmolaridad efectiva 291 con el criterio 2024 (>300)", () => assert.match(L, /= 291 mOsm\/kg \(≤300: no cumple/));
t("Sodio corregido 139.9", () => assert.match(L, /= 139\.9 mEq\/L/));
t("TFGe 72 y FIB-4 1.48", () => { assert.match(L, /CKD-EPI 2021 = 72/); assert.match(L, new RegExp(`FIB-4 = ${ref.fib4(63, 38, 35, 210)} `)); });
t("Glucosa promedio estimada de HbA1c 11.8 = 292 (28.7×A1c − 46.7)", () => assert.match(L, /estimada 292 mg\/dL/));
t("Tendencia HbA1c +4.4 en 8 meses", () => assert.match(L, /cambio \+4\.4 \(\+59%\), ≈\+0\.55 por mes\./));
t("Hiperosmolar 2024: glucosa 700 y Na 145 → efectiva 328.9 cumple", () => { const x = verifiedCalcs("Hombre 70 años, glucosa 700, sodio 145").join("\n"); assert.match(x, /Cumple el criterio de glucosa/); assert.match(x, /= 328\.9 mOsm\/kg \(>300: cumple/); });

console.log(`\n${pass} correctas, ${fail} fallidas`);
if (fail) process.exit(1);
