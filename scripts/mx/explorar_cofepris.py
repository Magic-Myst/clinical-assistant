# Exploración: qué pide el Visor de COFEPRIS al buscar (con un navegador real) y qué devuelve.
import asyncio, re, json
from playwright.async_api import async_playwright
B = "https://tramiteselectronicos02.cofepris.gob.mx/BRSDM/"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36")
        posts = []
        async def on_resp(r):
            if r.request.method == "POST":
                try: body = await r.text()
                except Exception: body = ""
                posts.append({"url": r.url, "req": r.request.post_data or "", "headers": {k: v for k, v in r.request.headers.items() if k.lower() in ("x-microsoftajax", "content-type", "x-requested-with")}, "status": r.status, "resp": body})
        pg.on("response", lambda r: asyncio.ensure_future(on_resp(r)))
        await pg.goto(B, timeout=120000, wait_until="networkidle")
        await pg.evaluate("""() => { const s = document.getElementById('ContentPlaceHolder1_DropDownList1'); s.value = '4'; s.dispatchEvent(new Event('change', {bubbles: true})); }""")
        await pg.wait_for_timeout(8000)
        up = await pg.inner_html("#ContentPlaceHolder1_UpdatePanel1")
        open("muestras/cofepris-opcion4.html", "w").write(up)
        print("CAMPOS:", re.findall(r'<(?:input|button|select)[^>]*>', up)[:12])
        tb = await pg.query_selector("#ContentPlaceHolder1_UpdatePanel1 input[type=text]")
        if tb:
            await tb.fill("JARDIANCE")
            btn = await pg.query_selector("#ContentPlaceHolder1_UpdatePanel1 input[type=submit], #ContentPlaceHolder1_UpdatePanel1 button, #ContentPlaceHolder1_UpdatePanel1 a[href*=doPostBack]")
            if btn: await btn.click()
            else: await tb.press("Enter")
            await pg.wait_for_timeout(12000)
            res = await pg.inner_html("#ContentPlaceHolder1_UpdatePanel1")
            open("muestras/cofepris-resultado.html", "w").write(res)
            print("RESULTADO:", re.sub(r"\s+", " ", await pg.inner_text("#ContentPlaceHolder1_UpdatePanel1"))[:3000])
            await pg.screenshot(path="muestras/cofepris-resultado.png", full_page=True)
            det = await pg.query_selector("#ContentPlaceHolder1_UpdatePanel1 table a, #ContentPlaceHolder1_UpdatePanel1 table input[type=image], #ContentPlaceHolder1_UpdatePanel1 table input[type=submit], #ContentPlaceHolder1_UpdatePanel1 table button")
            if det:
                await det.click(); await pg.wait_for_timeout(10000)
                fr = pg.frame_locator("#ContentPlaceHolder1_idiframe1")
                src = await pg.get_attribute("#ContentPlaceHolder1_idiframe1", "src")
                print("IFRAME:", src)
                try: print("DETALLE:", re.sub(r"\s+", " ", await fr.locator("body").inner_text())[:3000])
                except Exception as e: print("sin detalle", e)
                await pg.screenshot(path="muestras/cofepris-detalle.png", full_page=True)
        json.dump(posts, open("muestras/cofepris-posts.json", "w"), ensure_ascii=False, indent=1)
        for x in posts: print("POST", x["url"], x["status"], x["headers"], len(x["req"]), len(x["resp"]))
        await b.close()
asyncio.run(main())
