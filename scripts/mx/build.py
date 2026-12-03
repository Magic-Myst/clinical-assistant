#!/usr/bin/env python3
"""Arma (y mantiene al día) el Vademécum mexicano de la página a partir del Compendio Nacional de Insumos
para la Salud (Consejo de Salubridad General), publicado en el Diario Oficial de la Federación.

- La versión base (PDF del DOF) se convierte una sola vez y se guarda en data/cnis-base.json.
- Cada semana se revisa el índice del DOF desde la última revisión; cada actualización (HTML en sidof.segob.gob.mx)
  agrega, modifica o da de baja medicamentos. Si el Consejo emite una versión nueva completa, esa pasa a ser la base.
- Resultado: data/cnis.json (medicamentos) y data/cnis-meta.json (fuentes, fechas y cambios).
- Si algo sale mal (descarga fallida, muy pocos medicamentos), no se escribe nada: la página sigue con la última versión buena.
"""
import datetime, json, os, re, sys, time, unicodedata
import requests
sys.path.insert(0, os.path.dirname(__file__))
from dof import scan, UA
from cnis import parse as parse_pdf
from cnis_html import parse_update

ROOT = os.path.join(os.path.dirname(__file__), "..", "..")
DATA = os.path.join(ROOT, "data")
BASE_JSON, OUT, META = (os.path.join(DATA, f) for f in ("cnis-base.json", "cnis.json", "cnis-meta.json"))
BASE_DEFAULT = {"fecha": "2025-04-26", "codigo": "5755957", "pdf": "https://dof.gob.mx/2025/SALUD/SALUD_260425.pdf",
                "titulo": "Acuerdo por el que se emite el Compendio Nacional de Insumos para la Salud versión 2025"}
MIN_MEDS = 600  # la versión 2025 tiene más de mil; menos que esto indica un error de lectura
SIDOF = "https://sidof.segob.gob.mx/notas/docFuente/{}"
DOF_NOTA = "https://www.dof.gob.mx/nota_detalle.php?codigo={}&fecha={}"

norm = lambda s: re.sub(r"\s+", " ", unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().upper().replace(" /", "/").replace("/ ", "/")).strip()


def dof_url(codigo, fecha):
    y, m, d = fecha.split("-"); return DOF_NOTA.format(codigo, f"{d}/{m}/{y}")


def get(url, s, tries=3):
    for k in range(tries):
        try:
            r = s.get(url, headers=UA, timeout=300)
            if r.status_code == 200 and r.content:
                return r
        except Exception as e:
            print("reintento", url, e)
        time.sleep(5 * (k + 1))
    raise RuntimeError(f"No se pudo descargar {url}")


def build_base(base, s):
    pdf = os.path.join("/tmp", "cnis-base.pdf")
    open(pdf, "wb").write(get(base["pdf"], s).content)
    fuente = {"fecha": base["fecha"], "doc": f"CNIS (DOF {base['fecha']})", "url": dof_url(base["codigo"], base["fecha"])}
    meds = parse_pdf(pdf, fuente)
    if len(meds) < MIN_MEDS:
        raise RuntimeError(f"La versión base dio solo {len(meds)} medicamentos")
    json.dump({"base": base, "meds": meds}, open(BASE_JSON, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    return meds


def apply(meds, upd, fuente):
    idx = {norm(m["nombre"]): i for i, m in enumerate(meds)}
    log = {"altas": [], "cambios": [], "bajas": 0}
    for kind in ("altas", "cambios"):
        for m in upd[kind]:
            m = dict(m, fuente=fuente)
            k = norm(m["nombre"])
            i = idx.get(k)
            if i is None and m["claves"]:  # mismo medicamento con otro nombre escrito: por claves
                i = next((j for j, x in enumerate(meds) if set(x["claves"]) & set(m["claves"])), None)
            if i is None:
                meds.append(m); idx[k] = len(meds) - 1
            else:
                meds[i] = m
            log[kind].append(m["nombre"])
    if upd["bajas"]:
        # Las bajas no borran el medicamento: se anotan (fecha, claves y enlace) y, si se excluyeron todas sus claves
        # conocidas, se marca como excluido. Así nada desaparece por un error de lectura y el médico ve el aviso oficial.
        gone = set(upd["bajas"])
        for m in meds:
            hit = [c for c in m["claves"] if c in gone]
            if not hit:
                continue
            m["claves"] = [c for c in m["claves"] if c not in gone]
            m.setdefault("excluidas", []).append({"fecha": fuente["fecha"], "claves": hit, "url": fuente["url"]})
            log["bajas"] += len(hit)
            if not m["claves"]:
                m["excluido"] = {"fecha": fuente["fecha"], "url": fuente["url"]}
    return log


def main():
    os.makedirs(DATA, exist_ok=True)
    s = requests.Session()
    meta = json.load(open(META, encoding="utf-8")) if os.path.exists(META) else {}
    today = datetime.date.today()
    base = meta.get("base") or BASE_DEFAULT
    # Se vuelve a revisar una ventana de 60 días: si un día el DOF no respondió, la siguiente corrida lo recupera.
    since = min(datetime.date.fromisoformat(meta.get("revisado_hasta", base["fecha"])), today - datetime.timedelta(days=60))
    if "revisado_hasta" not in meta: since = datetime.date.fromisoformat(base["fecha"])
    pubs, failed = scan(since, today)
    if failed: print("Días del DOF que no respondieron (se revisarán de nuevo):", ", ".join(failed))
    known = {u["codigo"] for u in meta.get("actualizaciones", [])} | {base["codigo"]}
    nuevas = [p for p in pubs if p["codigo"] not in known]
    # ¿Versión completa nueva? Pasa a ser la base y las actualizaciones anteriores dejan de aplicar.
    for p in nuevas:
        if re.search(r"se emite", p["titulo"], re.I):
            html = get(SIDOF.format(p["codigo"]), s).text
            m = re.search(r'href="(https?://[^"]+\.pdf)"', html)
            if m:
                base = {"fecha": p["fecha"], "codigo": p["codigo"], "pdf": m.group(1), "titulo": p["titulo"]}
                meta["actualizaciones"] = []; known = {base["codigo"]}
                if os.path.exists(BASE_JSON): os.remove(BASE_JSON)
                nuevas = [x for x in nuevas if x["fecha"] > p["fecha"] or (x["fecha"] == p["fecha"] and x["codigo"] != p["codigo"])]
    if os.path.exists(BASE_JSON) and json.load(open(BASE_JSON, encoding="utf-8"))["base"]["codigo"] == base["codigo"]:
        meds = json.load(open(BASE_JSON, encoding="utf-8"))["meds"]
    else:
        print("Convirtiendo la versión base (PDF)…"); meds = build_base(base, s)
    print(len(meds), "medicamentos en la versión base")
    updates = [u for u in meta.get("actualizaciones", []) if u["codigo"] != base["codigo"]] + \
              [{"codigo": p["codigo"], "fecha": p["fecha"], "titulo": p["titulo"]} for p in nuevas if not re.search(r"se emite", p["titulo"], re.I)]
    updates.sort(key=lambda u: (u["fecha"], u["codigo"]))
    for u in updates:  # se vuelven a aplicar todas en orden (el resultado no depende de corridas anteriores)
        html = get(SIDOF.format(u["codigo"]), s).text
        fuente = {"fecha": u["fecha"], "doc": f"Actualización del CNIS (DOF {u['fecha']})", "url": dof_url(u["codigo"], u["fecha"])}
        log = apply(meds, parse_update(html, fuente), fuente)
        u.update(url=fuente["url"], altas=log["altas"], cambios=log["cambios"], bajas=log["bajas"])
        print(u["fecha"], u["codigo"], "altas", len(log["altas"]), "cambios", len(log["cambios"]), "bajas", log["bajas"])
        time.sleep(1)
    if len(meds) < MIN_MEDS:
        raise RuntimeError(f"Resultado con solo {len(meds)} medicamentos: no se publica")
    meds.sort(key=lambda m: norm(m["nombre"]))
    json.dump(meds, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    meta = {"base": base, "base_url": dof_url(base["codigo"], base["fecha"]), "actualizaciones": updates,
            "revisado_hasta": (min(datetime.date.fromisoformat(d) for d in failed) - datetime.timedelta(days=1)).isoformat() if failed else today.isoformat(), "generado": datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%MZ"), "total": len(meds)}
    json.dump(meta, open(META, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(len(meds), "medicamentos;", len(updates), "actualizaciones aplicadas")


if __name__ == "__main__":
    main()
