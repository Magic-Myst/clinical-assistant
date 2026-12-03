#!/usr/bin/env python3
"""Convierte el Compendio Nacional de Insumos para la Salud (CNIS, Consejo de Salubridad General, DOF)
de PDF a JSON para el Vademécum de la página.

Uso: python3 cnis.py ENTRADA.pdf SALIDA.json [--fuente "DOF 26/04/2025"] [--paginas 100-130]

Cada medicamento queda así:
  {"nombre", "grupo", "claves", "descripcion", "indicaciones", "dosis", "generalidades",
   "embarazo", "adversos", "contraindicaciones", "interacciones", "fuente", "pagina"}

El texto se copia tal cual del documento oficial (solo se unen los renglones cortados por el PDF);
no se resume ni se reescribe nada.
"""
import json, re, sys
import pdfplumber

SECTIONS = [
    ("generalidades", re.compile(r"^Generalidades\s*$", re.I)),
    ("embarazo", re.compile(r"^Riesgo en el Embarazo\s*(.*)$", re.I)),
    ("adversos", re.compile(r"^(Efectos adversos|Reacciones adversas)\s*$", re.I)),
    ("contraindicaciones", re.compile(r"^Contraindicaciones y Precauciones\s*$", re.I)),
    ("interacciones", re.compile(r"^Interacciones\s*$", re.I)),
]
HEADER = re.compile(r"^Clave\s+Descripci[oó]n\s+Indicaciones", re.I)
PAGE_HEAD = re.compile(r"^(\(?\w+ Secci[oó]n\)?\s+)?(\d+\s+)?DIARIO OFICIAL\s|^\w+ \d+ de \w+ de \d{4}\s+DIARIO OFICIAL", re.I)
GROUP = re.compile(r"^Grupo\s+N\s*[°º.o]*\s*(\d+)\s*[:.]?\s*(.+)$", re.I)
CLAVE = re.compile(r"\b\d{3}\.\d{3}\.\d{4}\.\d{2}\b")
# Nombre del medicamento: renglón en mayúsculas (puede llevar números, comas, paréntesis, guiones y "/").
NAME = re.compile(r"^[A-ZÁÉÍÓÚÑÜ0-9][A-ZÁÉÍÓÚÑÜ0-9 ,.;/()\-+'’]{2,}$")


def clean(txt):
    """Une los renglones partidos por el PDF sin cambiar palabras."""
    lines = [l.strip() for l in str(txt or "").split("\n")]
    out = []
    for l in lines:
        if not l:
            continue
        if out and not re.search(r"[.:;]$", out[-1]) and (l[:1].islower() or l[:1].isdigit() and not re.match(r"^\d+\s*(a|-)\s*\d+\s*años|^\d+\.", l)):
            out[-1] += " " + l
        else:
            out.append(l)
    return "\n".join(out).replace(" ,", ",").strip()


def page_events(page, pno):
    """Renglones y tablas de una página, en orden vertical."""
    tables = page.find_tables()
    boxes = [t.bbox for t in tables]
    inside = lambda top, x0: any(b[1] - 1 <= top <= b[3] + 1 and b[0] - 1 <= x0 <= b[2] + 1 for b in boxes)
    ev = []
    for ln in page.extract_text_lines(layout=False, strip=True):
        if not inside(ln["top"], ln["x0"]):
            ev.append((ln["top"], "line", ln["text"].strip()))
    for t in tables:
        rows = t.extract()
        ncol = max((len(r) for r in rows), default=0)
        ev.append((t.bbox[1], "table", (ncol, rows)))
    ev.sort(key=lambda e: e[0])
    return ev


def parse(pdf_path, fuente, pages=None):
    meds, cur, section, group = [], None, None, ""
    cols = None

    def close():
        nonlocal cur
        if cur:
            for k in ("descripcion", "indicaciones", "dosis"):
                cur[k] = clean("\n".join(cur.pop("_" + k)))
            cur["claves"] = sorted(set(cur["claves"]))
            for k in ("generalidades", "adversos", "contraindicaciones", "interacciones"):
                cur[k] = clean("\n".join(cur[k]))
            cur["embarazo"] = clean(" ".join(cur["embarazo"]))
            if cur["claves"] or cur["indicaciones"] or cur["generalidades"]:
                meds.append(cur)
        cur = None

    with pdfplumber.open(pdf_path) as pdf:
        rng = range(len(pdf.pages)) if not pages else range(pages[0] - 1, min(pages[1], len(pdf.pages)))
        pending_name = None
        for i in rng:
            for top, kind, val in page_events(pdf.pages[i], i + 1):
                if kind == "line":
                    t = val
                    if PAGE_HEAD.search(t):
                        continue
                    g = GROUP.match(t)
                    if g:
                        group = f"Grupo {int(g.group(1))}: {g.group(2).strip()}"
                        continue
                    if HEADER.match(t):
                        if pending_name:
                            close()
                            cur = {"nombre": pending_name, "grupo": group, "claves": [], "_descripcion": [], "_indicaciones": [], "_dosis": [],
                                   "generalidades": [], "embarazo": [], "adversos": [], "contraindicaciones": [], "interacciones": [],
                                   "fuente": fuente, "pagina": i + 1}
                            section, pending_name = "tabla", None
                        continue
                    hit = None
                    for key, rx in SECTIONS:
                        m = rx.match(t)
                        if m:
                            hit = key
                            if key == "embarazo" and m.group(1).strip() and cur:
                                cur["embarazo"].append(m.group(1).strip())
                            break
                    if hit:
                        section = hit
                        continue
                    if NAME.match(t) and not CLAVE.search(t) and re.search(r"[A-ZÁÉÍÓÚÑ]{4}", t):
                        pending_name = t.strip(" .")  # se confirma si el siguiente renglón es el encabezado de la tabla
                        continue
                    if cur and section in ("generalidades", "embarazo", "adversos", "contraindicaciones", "interacciones"):
                        cur[section].append(t)
                    elif cur and section == "tabla":  # renglón de la tabla que el PDF no marcó como tabla
                        cur["claves"] += CLAVE.findall(t)
                else:
                    ncol, rows = val
                    if not cur:
                        continue
                    if ncol >= 4 and section in ("tabla", None):
                        for r in rows:
                            r = [(c or "") for c in r] + [""] * (4 - len(r))
                            if HEADER.match(" ".join(r[:3])) or r[0].strip().lower() == "clave":
                                continue
                            cur["claves"] += CLAVE.findall(r[0]) + CLAVE.findall(r[1])
                            d = CLAVE.sub("", r[1]).strip()
                            if d: cur["_descripcion"].append(d)
                            if r[2].strip(): cur["_indicaciones"].append(r[2].strip())
                            if r[3].strip(): cur["_dosis"].append(r[3].strip())
                    else:
                        txt = "\n".join(" ".join(c for c in r if c) for r in rows if any(r))
                        if section in ("generalidades", "embarazo", "adversos", "contraindicaciones", "interacciones"):
                            cur[section].append(txt)
        close()
    return meds


if __name__ == "__main__":
    a = sys.argv[1:]
    fuente = a[a.index("--fuente") + 1] if "--fuente" in a else "CNIS 2025 (DOF 26/04/2025)"
    pages = tuple(int(x) for x in a[a.index("--paginas") + 1].split("-")) if "--paginas" in a else None
    meds = parse(a[0], fuente, pages)
    json.dump(meds, open(a[1], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"{len(meds)} medicamentos")
