import sys, asyncio
from playwright.async_api import async_playwright
async def main():
    url, w = sys.argv[1], int(sys.argv[2])
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox","--proxy-bypass-list=localhost"])
        pg = await b.new_page(viewport={"width": w, "height": 900})
        await pg.goto(url, wait_until="load"); await pg.wait_for_timeout(800)
        r = await pg.evaluate("""() => { const W = document.documentElement.clientWidth; const out=[];
          for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (r.right > W + 1 && r.width < 3000) out.push(el.tagName + '.' + (el.className.baseVal ?? el.className).toString().slice(0,80) + ' right=' + Math.round(r.right) + ' w=' + Math.round(r.width)); }
          return out.slice(0, 8); }""")
        print("\n".join(r)); await b.close()
asyncio.run(main())
