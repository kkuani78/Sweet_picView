import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
async def run():
    srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'LAUNCH':'/home/claude/testimgs/photo_05.webp'})
    time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1400,'height':900})
        pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/index.html'); await pg.wait_for_timeout(3000)
        E=pg.evaluate
        async def drag(ctrl=False, dx=80):
            if ctrl: await pg.keyboard.down('Control')
            await pg.mouse.move(700,450); await pg.mouse.down(); await pg.mouse.move(700+dx,470,steps=6); await pg.wait_for_timeout(150); await pg.mouse.up()
            if ctrl: await pg.keyboard.up('Control')
            await pg.wait_for_timeout(150)
            return await E("[window.__winDrag||0, Math.round(__pv.V.panes[0].tx)]")
        print('맞춤 끌기 → [창이동횟수, 이미지x]', await drag())
        await pg.mouse.move(700,450); await pg.mouse.down(); await pg.mouse.up()
        print('클릭만 → ', await E("window.__winDrag||0"))
        for _ in range(6): await pg.keyboard.press('=')
        print('확대 후 끌기 →', await drag())
        print('확대 + Ctrl 끌기 →', await drag(ctrl=True))
        await pg.keyboard.press('0'); await E("window.__maxed=true")
        print('최대화 + 맞춤 끌기 →', await drag())
        print('최대화 + Ctrl 끌기 →', await drag(ctrl=True))
        await pg.keyboard.press('Z'); await pg.wait_for_timeout(100); await E("window.__maxed=false")
        print('1:1 zoom', await pg.inner_text('#vZoom'), '끌기 →', await drag())
        print('errors', errs)
        await b.close()
    srv.kill()
asyncio.run(run())
