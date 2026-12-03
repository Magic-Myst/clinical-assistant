# Exploración: qué pide el Visor de COFEPRIS al buscar (con un navegador real).
import asyncio, json, re
from playwright.async_api import async_playwright
B = "https://tramiteselectronicos02.cofepris.gob.mx/BRSDM/"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page()
        reqs = []
        pg.on("request", lambda r: reqs.append((r.method, r.url, (r.post_data or "")[:3000], dict(r.headers))) if r.method == "POST" else None)
        await pg.goto(B, timeout=90000)
        await pg.select_option("#ContentPlaceHolder1_DropDownList1", "4")
        await pg.wait_for_timeout(5000)
        html = await pg.content()
        print("INPUTS:", re.findall(r'<(?:input|button)[^>]*(?:type="(?:text|submit|button)"|<button)[^>]*>', html)[:10])
        for m in re.findall(r'<input[^>]+>', html):
            if 'hidden' not in m: print("  ", m[:300])
        for m in re.findall(r'<button[^>]*>[\s\S]{0,80}?</button>', html): print("  BTN", m[:200])
        txt = [i for i in await pg.query_selector_all("input[type=text]")]
        if txt:
            await txt[0].fill("JARDIANCE")
            sub = await pg.query_selector("input[type=submit], button[id*=Buscar], input[value*=uscar]")
            if sub: await sub.click()
            else: await txt[0].press("Enter")
            await pg.wait_for_timeout(9000)
            body = await pg.inner_text("form")
            print("RESULTADO:", re.sub(r"\s+", " ", body)[:3000])
            for t in await pg.query_selector_all("table"):
                rows = await t.query_selector_all("tr")
                for r in rows[:6]: print("  FILA", re.sub(r"\s+", " ", await r.inner_text())[:300])
            # detalle del primer resultado, si hay enlace o botón
            links = await pg.query_selector_all("table a, table input[type=image], table input[type=submit]")
            print("ENLACES EN TABLA:", len(links))
            if links:
                await links[0].click(); await pg.wait_for_timeout(8000)
                print("DETALLE:", re.sub(r"\s+", " ", await pg.inner_text("body"))[:3000])
                fr = await pg.query_selector("iframe"); 
                if fr: print("IFRAME src:", await fr.get_attribute("src"))
        for m, u, d, h in reqs[:6]:
            print("\nPOST", u, "\nHEADERS", {k: v for k, v in h.items() if k.lower() in ("x-microsoftajax", "content-type", "x-requested-with")}, "\nDATA", re.sub(r"__VIEWSTATE=[^&]+", "__VIEWSTATE=…", re.sub(r"__EVENTVALIDATION=[^&]+", "__EVENTVALIDATION=…", d))[:1500])
        await b.close()
asyncio.run(main())
