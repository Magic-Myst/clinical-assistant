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


def page_lines(page):
    """Renglones de la página a partir de las palabras (con su posición), en orden vertical."""
    words = page.extract_words(keep_blank_chars=False, use_text_flow=False, x_tolerance=1.5, y_tolerance=2)
    lines = []
    for w in sorted(words, key=lambda w: (round(w["top"]), w["x0"])):
        if lines and abs(lines[-1]["top"] - w["top"]) <= 2.5:
            lines[-1]["words"].append(w)
        else:
            lines.append({"top": w["top"], "words": [w]})
    for l in lines:
        l["words"].sort(key=lambda w: w["x0"])
        l["text"] = " ".join(w["text"] for w in l["words"]).strip()
        l["x0"] = l["words"][0]["x0"]
    return lines


def parse(pdf_path, fuente, pages=None):
    meds, cur, section, group, pending_name = [], None, None, "", None
    bounds = None  # inicio x de Descripción, Indicaciones y Vía de administración (del encabezado de la tabla)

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
        for i in rng:
            page = pdf.pages[i]
            # Columnas de cada tabla Clave/Descripción/Indicaciones/Dosis a partir de los bordes de sus celdas.
            colsets = []
            for tb in page.find_tables():
                cl = []  # los bordes dobles dan x casi iguales: se agrupan (8 pt) y se toma el primero
                for x in sorted(c[0] for c in tb.cells):
                    if not cl or x - cl[-1][-1] > 8: cl.append([x])
                    else: cl[-1].append(x)
                xs = [g[0] for g in cl]
                if len(xs) >= 4:
                    colsets.append((tb.bbox[1] - 2, tb.bbox[3] + 2, (xs[1] - 1, xs[2] - 1, xs[3] - 1)))
                elif len(xs) == 3 and xs[0] > 110:  # tabla que sigue de la página anterior, sin columna de clave
                    colsets.append((tb.bbox[1] - 2, tb.bbox[3] + 2, (xs[0] - 1, xs[1] - 1, xs[2] - 1)))
            for ln in page_lines(page):
                for top, bottom, b in colsets:
                    if top <= ln["top"] <= bottom:
                        bounds = b; break
                t = ln["text"]
                if not t or PAGE_HEAD.search(t):
                    continue
                g = GROUP.match(t)
                if g:
                    group = f"Grupo {int(g.group(1))}: {g.group(2).strip()}"
                    continue
                if re.match(r"^GRUPO\s+\d+[.:]", t):  # grupos de herbolarios
                    group = t.title(); continue
                if HEADER.match(t):
                    if pending_name:
                        close()
                        cur = {"nombre": pending_name, "grupo": group, "claves": [], "_descripcion": [], "_indicaciones": [], "_dosis": [],
                               "generalidades": [], "embarazo": [], "adversos": [], "contraindicaciones": [], "interacciones": [],
                               "fuente": fuente, "pagina": i + 1}
                        pending_name = None
                    section = "tabla"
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
                    section, pending_name = hit, None
                    continue
                if NAME.match(t) and not CLAVE.search(t) and re.search(r"[A-ZÁÉÍÓÚÑ]{4}", t) and not re.search(r"[a-záéíóúñ]", t):
                    if section == "tabla" and cur and bounds and ln["x0"] > bounds[0]:
                        pass  # palabra en mayúsculas dentro de la tabla (TABLETA, SOLUCIÓN INYECTABLE): es descripción
                    elif not re.match(r"^GRUPO\b", t):
                        pending_name = t.strip(" .")
                        continue
                if not cur:
                    continue
                if section == "tabla" and bounds:
                    parts = [[], [], [], []]
                    for w in ln["words"]:
                        c = 0 if w["x0"] < bounds[0] else 1 if w["x0"] < bounds[1] else 2 if w["x0"] < bounds[2] else 3
                        parts[c].append(w["text"])
                    clave_txt = " ".join(parts[0])
                    cur["claves"] += CLAVE.findall(clave_txt)
                    rest0 = CLAVE.sub("", clave_txt).strip()
                    if rest0: parts[1].insert(0, rest0)
                    for k, c in (("_descripcion", 1), ("_indicaciones", 2), ("_dosis", 3)):
                        if parts[c]: cur[k].append(" ".join(parts[c]))
                elif section in ("generalidades", "embarazo", "adversos", "contraindicaciones", "interacciones"):
                    cur[section].append(t)
        close()
    return meds


if __name__ == "__main__":
    a = sys.argv[1:]
    fuente = {"doc": a[a.index("--fuente") + 1] if "--fuente" in a else "CNIS 2025 (DOF 26/04/2025)"}
    pages = tuple(int(x) for x in a[a.index("--paginas") + 1].split("-")) if "--paginas" in a else None
    meds = parse(a[0], fuente, pages)
    json.dump(meds, open(a[1], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"{len(meds)} medicamentos")
