#!/usr/bin/env python3
"""Busca en el Diario Oficial de la Federación las publicaciones del Compendio Nacional de Insumos para la Salud.

python3 dof.py DESDE HASTA salida.json   (fechas AAAA-MM-DD)
Recorre el índice diario del DOF (edición matutina y vespertina) y guarda [{codigo, fecha, titulo}].
"""
import json, re, sys, time, datetime, html
import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36", "Accept-Language": "es-MX,es"}
PAT = re.compile(r"Compendio Nacional de Insumos", re.I)


def notes_of_day(d, s):
    """Notas del CNIS publicadas ese día; None si el DOF no respondió (para reintentar después)."""
    out, ok = [], False
    for edicion in ("MAT", "VES"):
        url = f"https://dof.gob.mx/index_111.php?year={d.year}&month={d.month:02d}&day={d.day:02d}&edicion={edicion}"
        r = None
        for k in range(3):
            try:
                r = s.get(url, headers=UA, timeout=60)
                if r.status_code == 200 and len(r.content) > 2000: break
            except Exception as e:
                print("reintento", url, e)
            r = None; time.sleep(3 * (k + 1))
        if r is None:
            continue
        ok = True
        t = r.content.decode("utf-8", "ignore") if b"utf-8" in r.content[:3000].lower() else r.content.decode("latin-1", "ignore")
        for m in re.finditer(r'nota_detalle\.php\?codigo=(\d+)[^"]*"[^>]*>(.*?)</a>', t, re.S):
            title = html.unescape(re.sub(r"<[^>]+>|\s+", " ", m.group(2))).strip()
            if PAT.search(title):
                out.append({"codigo": m.group(1), "fecha": d.isoformat(), "titulo": title})
    return out if ok else None


def scan(desde, hasta):
    s = requests.Session(); d = desde; found = {}; failed = []
    while d <= hasta:
        if d.weekday() < 6:  # el DOF no se publica en domingo (salvo extraordinarias)
            notes = notes_of_day(d, s)
            if notes is None: failed.append(d.isoformat())
            for n in notes or []:
                found[n["codigo"]] = n
            time.sleep(0.3)
        d += datetime.timedelta(days=1)
    return sorted(found.values(), key=lambda n: (n["fecha"], n["codigo"])), failed


if __name__ == "__main__":
    a, b, out = sys.argv[1:4]
    res, failed = scan(datetime.date.fromisoformat(a), datetime.date.fromisoformat(b))
    if failed: print("sin respuesta:", failed)
    json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    for n in res: print(n["fecha"], n["codigo"], n["titulo"][:140])
    print(len(res), "publicaciones")
