#!/usr/bin/env python3
"""Lee una actualización del Compendio Nacional de Insumos publicada en el DOF (HTML de sidof.segob.gob.mx)
y devuelve las altas, modificaciones y bajas de la categoría de Medicamentos.

Solo se procesa la categoría de Medicamentos; material de curación, equipo, etc. se ignoran.
El texto se copia tal cual del documento oficial.
"""
import re
from bs4 import BeautifulSoup

CLAVE = re.compile(r"\b\d{3}\.\d{3}\.\d{4}\.\d{2}\b")
SECTION_KEYS = [("generalidades", r"^Generalidades"), ("embarazo", r"^Riesgo en el Embarazo"),
                ("adversos", r"^(Efectos adversos|Reacciones adversas)"), ("contraindicaciones", r"^Contraindicaciones y Precauciones"),
                ("interacciones", r"^Interacciones")]
GROUP = re.compile(r"^Grupo\s+N\s*[°º.o]*\s*(\d+)\s*[:.]?\s*(.+)$", re.I)
NAME = re.compile(r"^[A-ZÁÉÍÓÚÑÜ0-9][A-ZÁÉÍÓÚÑÜ0-9 ,.;/()\-+'’]{2,}$")


def txt(el):
    """Texto del elemento con saltos de renglón donde el documento los tiene."""
    for br in el.find_all("br"):
        br.replace_with("\n")
    parts = []
    for d in el.find_all(["div", "p"]) or [el]:
        if d.find(["div", "p"]):
            continue
        t = re.sub(r"[ \t\xa0]+", " ", d.get_text("")).strip()
        if t:
            parts.append(t)
    out = "\n".join(parts) if parts else re.sub(r"\s+", " ", el.get_text(" ")).strip()
    return re.sub(r"\n{2,}", "\n", out).strip()


def parse_update(html, fuente):
    soup = BeautifulSoup(html, "html.parser")
    body = soup.body or soup
    altas, cambios, bajas = [], [], []
    mode, group, pending, cur = None, "", None, None

    def close():
        nonlocal cur
        if cur and (cur["claves"] or cur["indicaciones"]):
            cur["claves"] = sorted(set(cur["claves"]))
            (altas if cur.pop("_modo") == "alta" else cambios).append(cur)
        cur = None

    for el in body.find_all(["table", "div", "p"]):
        if el.find_parent("table"):
            continue
        if el.name != "table" and el.find("table"):
            continue
        if el.name != "table" and el.find_parent(["div", "p"]) and el.find_parent(["div", "p"]).find("table") is None and el.find(["div", "p"]):
            continue
        t = re.sub(r"\s+", " ", el.get_text(" ")).strip()
        if not t:
            continue
        if el.name != "table":
            if re.match(r"^Art[íi]culo\s+\w+\.", t):
                close(); pending = None
                med = re.search(r"Categor[íi]a de Medicamentos", t, re.I)
                if re.search(r"Se (excluye|elimina)", t, re.I):
                    mode = "baja" if med else None
                    if med: bajas += CLAVE.findall(t)
                elif re.search(r"Se adiciona", t, re.I):
                    mode = "alta" if med else None
                elif re.search(r"Se modifica", t, re.I):
                    mode = "cambio" if med else None
                else:
                    mode = None
                continue
            if re.match(r"^(TRANSITORIO|Dado en la Ciudad)", t):
                close(); mode = None; continue
            if not mode:
                continue
            if mode == "baja":
                bajas += CLAVE.findall(t); continue
            g = GROUP.match(t)
            if g:
                close(); group = f"Grupo {int(g.group(1))}: {g.group(2).strip()}"; continue
            if NAME.match(t) and not CLAVE.search(t) and not re.search(r"[a-záéíóúñ]", t):
                close(); pending = t.strip(" ."); continue
            continue
        # tablas
        if not mode:
            continue
        if mode == "baja":
            bajas += CLAVE.findall(t); continue
        rows = el.find_all("tr")
        ncol = max((len(r.find_all(["td", "th"])) for r in rows), default=0)
        head = t[:80]
        if ncol >= 4 and re.match(r"^Clave\b", head, re.I):
            if pending:
                close()
                cur = {"nombre": pending, "grupo": group, "claves": [], "descripcion": "", "indicaciones": "", "dosis": "", "generalidades": "",
                       "embarazo": "", "adversos": "", "contraindicaciones": "", "interacciones": "", "fuente": fuente, "_modo": mode}
                pending = None
            if not cur:
                continue
            cols = {"descripcion": [], "indicaciones": [], "dosis": []}
            for r in rows[1:]:
                cells = r.find_all(["td", "th"])
                for c in cells:
                    cur["claves"] += CLAVE.findall(c.get_text(" "))
                # Celdas combinadas (rowspan): una fila puede traer solo clave y descripción (2 celdas) o faltar la clave (3).
                if len(cells) >= 4: m = {"descripcion": cells[1], "indicaciones": cells[2], "dosis": cells[3]}
                elif len(cells) == 3: m = {"descripcion": cells[0], "indicaciones": cells[1], "dosis": cells[2]} if not CLAVE.search(cells[0].get_text(" ")) else {"descripcion": cells[1], "indicaciones": cells[2]}
                elif len(cells) == 2: m = {"descripcion": cells[1]}
                else: m = {}
                for k, c in m.items():
                    v = CLAVE.sub("", txt(c)).strip()
                    if v and v not in cols[k]:
                        cols[k].append(v)
            for k in cols:
                cur[k] = "\n".join(x for x in [cur[k]] + cols[k] if x).strip()
            continue
        if cur:
            for key, rx in SECTION_KEYS:
                if re.match(rx, t, re.I):
                    cells = [txt(c) for c in el.find_all("td")]
                    cells = [c for c in cells if c and c.strip("\xa0 ") and not re.match(rx + r"\s*$", c.strip(), re.I)]
                    v = "\n".join(cells).strip()
                    v = re.sub(rx + r"\s*", "", v, count=1, flags=re.I).strip(" :\n\xa0") if re.match(rx, v, re.I) else v
                    cur[key] = (cur[key] + "\n" + v).strip() if cur[key] else v
                    break
    close()
    return {"altas": altas, "cambios": cambios, "bajas": sorted(set(bajas))}
