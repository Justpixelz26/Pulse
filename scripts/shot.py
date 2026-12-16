import sys, asyncio
from playwright.async_api import async_playwright
# usage: shot.py url out.png width [height] [full] [scrollY]
async def main():
    url, out, w = sys.argv[1], sys.argv[2], int(sys.argv[3])
    h = int(sys.argv[4]) if len(sys.argv) > 4 else 900
    full = len(sys.argv) > 5 and sys.argv[5] == "full"
    sy = int(sys.argv[6]) if len(sys.argv) > 6 else 0
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox","--proxy-bypass-list=localhost,127.0.0.1","--disable-background-networking","--disable-sync"])
        pg = await b.new_page(viewport={"width": w, "height": h})
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto(url, wait_until="load")
        if sy: await pg.evaluate(f"window.scrollTo(0,{sy})")
        await pg.wait_for_timeout(int(__import__("os").environ.get("WAIT","700")))
        ov = await pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        await pg.screenshot(path=out, full_page=full)
        print(f"{out} overflowX={ov} errors={errs[:5]}")
        await b.close()
asyncio.run(main())
