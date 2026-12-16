import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
async def run():
    srv=subprocess.Popen(['python3','server.py']); time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1100,'height':760})
        pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/board.html'); await pg.wait_for_timeout(1000)
        E=pg.evaluate
        await pg.mouse.move(400,300); await pg.keyboard.press('Control+t'); await pg.keyboard.type('메모'); await pg.keyboard.press('Escape')
        await E("window.__log=[]; ['pointerdown','pointerup','click','dblclick','focusout'].forEach(t=>document.addEventListener(t,e=>__log.push(t+':'+(e.target.className||e.target.tagName)),true))")
        bb=await pg.locator('.item.text').bounding_box()
        await pg.mouse.dblclick(bb['x']+bb['width']/2, bb['y']+bb['height']/2); await pg.wait_for_timeout(100)
        print('events:', await E("__log"))
        print('editable:', await E("document.querySelector('.tx').getAttribute('contenteditable')"), '| active:', await E("document.activeElement.className"))
        print('errors', errs); await b.close()
    srv.kill()
asyncio.run(run())
