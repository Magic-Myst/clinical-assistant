// 1) Filtro de citas (regla 3.1 del skill: una cita inventada es el peor error posible).
//    Toda cita [PMID:n] que la IA escriba y que NO esté en la evidencia recuperada se elimina
//    y se marca. Lo mismo con identificadores NCT de ensayos.
// 2) Conversión segura de Markdown a HTML (escapa todo el HTML que venga de la IA).

export function citationGate(md, pmids, ncts = new Set()) {
  const used = new Set(), removed = new Set();
  let out = md.replace(/\[?\bPMID\s*:?\s*(\d{5,9})\]?/gi, (_, id) => {
    if (pmids.has(id)) { used.add(id); return `⟦P:${id}⟧`; }
    removed.add(id); return "⟦X⟧";
  });
  out = out.replace(/\b(NCT\d{8})\b/g, (_, id) => {
    if (ncts.has(id)) return `⟦N:${id}⟧`;
    removed.add(id); return "⟦X⟧";
  });
  return { md: out, used: [...used], removed: [...removed] };
}

const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inline(s) {
  let h = esc(s);
  h = h.replace(/`([^`]+)`/g, "<code>$1</code>");
  h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  h = h.replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  h = h.replace(/⟦P:(\d+)⟧/g, '<a class="cite" href="https://pubmed.ncbi.nlm.nih.gov/$1/" target="_blank" rel="noopener">PMID $1</a>');
  h = h.replace(/⟦N:(NCT\d+)⟧/g, '<a class="cite" href="https://clinicaltrials.gov/study/$1" target="_blank" rel="noopener">$1</a>');
  h = h.replace(/⟦FIX⟧([\s\S]*?)⟦\/FIX⟧/g, '<mark class="fix" title="Corregido por la revisión automática">$1</mark>');
  h = h.replace(/⟦DEL⟧/g, '<mark class="fix del" title="Frase retirada por la revisión automática; el detalle está en la auditoría">[frase retirada; ver auditoría]</mark>');
  h = h.replace(/⟦X⟧/g, '<span class="cite-bad" title="La IA citó una referencia que no estaba en la búsqueda; se eliminó">⚠ cita no verificable eliminada</span>');
  return h;
}

export function renderMarkdown(md) {
  const lines = md.replace(/\r/g, "").replace(/\ba\s+ños\b/g, "años").replace(/\ba\s+ño\b/g, "año").split("\n");
  const html = []; let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) {
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; html.push(`<pre>${inline(buf.join("\n"))}</pre>`); continue;
    }
    const hm = l.match(/^(#{1,4})\s+(.*)/);
    if (hm) { const lv = Math.min(4, hm[1].length + 1); html.push(`<h${lv}>${inline(hm[2])}</h${lv}>`); i++; continue; }
    const SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;
    const piped = x => /^\s*\|.*\|\s*$/.test(x);
    if (piped(l) || (l.includes("|") && SEP.test(lines[i + 1] || ""))) {
      const rows = [];
      while (i < lines.length && lines[i].trim() && (piped(lines[i]) || lines[i].includes("|"))) rows.push(lines[i++]);
      const cells = r => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
      const body = rows.filter(r => !SEP.test(r) && !/^\s*\|[\s:|-]+\|\s*$/.test(r));
      const [head, ...rest] = body;
      html.push('<div class="table-wrap"><table><thead><tr>' + cells(head).map(c => `<th>${inline(c)}</th>`).join("") + "</tr></thead><tbody>" +
        rest.map(r => "<tr>" + cells(r).map(c => `<td>${inline(c)}</td>`).join("") + "</tr>").join("") + "</tbody></table></div>");
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d+[.)]/.test(l); const items = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) {
        const ind = lines[i].match(/^\s*/)[0].length;
        items.push(`<li${ind >= 2 ? ' class="sub"' : ""}>${inline(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ""))}</li>`); i++;
      }
      html.push(`<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`); continue;
    }
    if (/^\s*[├└│]/.test(l) || /^\s*(DECISIÓN|DECISION)\b/.test(l)) {
      const buf = [];
      while (i < lines.length && lines[i].trim() && (/^\s*[├└│]/.test(lines[i]) || /^\s*(DECISIÓN|DECISION)\b/.test(lines[i]) || /^\s{2,}/.test(lines[i]))) buf.push(lines[i++]);
      html.push(`<pre class="tree">${inline(buf.join("\n"))}</pre>`); continue;
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(l)) { html.push("<hr>"); i++; continue; }
    if (!l.trim()) { i++; continue; }
    const buf = [lines[i++]];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*\||\s*([-*•]|\d+[.)])\s+|\s*[├└│])/.test(lines[i])) buf.push(lines[i++]);
    html.push(`<p>${buf.map(inline).join("<br>")}</p>`);
  }
  return html.join("\n");
}
