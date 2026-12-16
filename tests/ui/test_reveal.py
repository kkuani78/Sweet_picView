import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
async def run():
    srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'LAUNCH':'/home/claude/rtree/aa/bb/cc/photo_05.webp'})
    time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1400,'height':900})
        pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/index.html'); await pg.wait_for_timeout(3000)
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(500)
        act=await pg.evaluate("[...document.querySelectorAll('.node.active')].map(n=>n.dataset.path)")
        print('active',act)
        await pg.screenshot(path='/home/claude/out/reveal.png')
        # 경로창으로 다른 폴더
        await pg.fill('#pathBar','/home/claude/testimgs'); await pg.press('#pathBar','Enter'); await pg.wait_for_timeout(800)
        print('active2',await pg.evaluate("[...document.querySelectorAll('.node.active')].map(n=>n.dataset.path)"))
        print('errors',errs)
        await b.close()
    srv.kill()
asyncio.run(run())
