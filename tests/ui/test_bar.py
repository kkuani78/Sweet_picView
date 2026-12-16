import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
async def run():
    srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'LAUNCH':''}); time.sleep(1)
    async with async_playwright() as p:
        b=await p.chromium.launch()
        for w in (895,1100,1300,1600):
            pg=await b.new_page(viewport={'width':w,'height':300})
            await pg.add_init_script(path='shim.js')
            await pg.goto('http://127.0.0.1:8765/index.html'); await pg.wait_for_timeout(1500)
            await pg.screenshot(path=f'/home/claude/out/bar_{w}.png', clip={'x':0,'y':0,'width':w,'height':130})
            await pg.close()
        await b.close()
    srv.kill()
asyncio.run(run())
