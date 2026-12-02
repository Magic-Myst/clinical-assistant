// Filtro de privacidad: se ejecuta en el navegador ANTES de enviar texto a la IA.
// Quita identificadores comunes en México. No es infalible: por eso la página también
// pide confirmar que no se escribió nombre ni expediente.

const RULES = [
  { name: "CURP", re: /\b[A-Z][AEIOUX][A-Z]{2}\d{6}[HM][A-Z]{5}[A-Z0-9]\d\b/gi, tag: "[CURP]" },
  { name: "RFC", re: /\b[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}\b/gi, tag: "[RFC]" },
  { name: "correo", re: /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, tag: "[correo]" },
  { name: "teléfono", re: /(?:\+?52[\s-]?)?\(?\b\d{2,3}\)?[\s-]?\d{3,4}[\s-]?\d{4}\b/g, tag: "[teléfono]" },
  { name: "NSS/expediente", re: /\b(?:NSS|afiliaci[oó]n|expediente|exp\.?|registro|folio|cama)\s*(?:n[uú]m(?:ero)?\.?|no\.?|#)?\s*:?\s*[A-Z0-9-]{3,}/gi, tag: "[identificador]" },
  { name: "número largo", re: /\b\d{10,}\b/g, tag: "[número]" },
  { name: "nombre", re: /\b(?:[Ss]r|[Ss]ra|[Ss]rta|[Dd]on|[Dd]oña|[Dd]r|[Dd]ra|[Pp]aciente|PACIENTE|[Nn]ombre|NOMBRE)\.?\s*:?\s+(?:[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){1,3}/g,
    tag: m => m.split(/\s+/)[0] + " [nombre]" },
  { name: "fecha de nacimiento", re: /\b(?:naci[oó]|nacimiento|f\.?\s?n\.?)\s*:?\s*(?:el\s+)?\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}/gi, tag: "[fecha de nacimiento]" },
  { name: "domicilio", re: /\b(?:calle|av\.?|avenida|col\.?|colonia|domicilio)\s+[^\n,.;]{3,40}/gi, tag: "[domicilio]" },
];

export function deidentify(text) {
  let out = text; const found = [];
  for (const r of RULES) {
    out = out.replace(r.re, m => {
      found.push(r.name);
      return typeof r.tag === "function" ? r.tag(m) : r.tag;
    });
  }
  return { text: out, removed: [...new Set(found)] };
}
