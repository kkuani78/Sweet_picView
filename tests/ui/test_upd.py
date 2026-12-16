import asyncio, subprocess, time
from playwright.async_api import async_playwright
async def run():
    srv=subprocess.Popen(['python3','server.py']); time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1400,'height':900})
        pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/index.html'); await pg.wait_for_timeout(4000)
        print('version label:', await pg.inner_text('#stVer'))
        print('update button:', await pg.is_visible('#btnUpdate'), await pg.inner_text('#btnUpdate'))
        print('toast:', (await pg.inner_text('#toasts'))[:80].replace('\n',' | '))
        await pg.screenshot(path='/home/claude/out2/upd.png')
        await pg.click('#btnUpdate'); await pg.wait_for_timeout(1000)
        print('after click:', (await pg.inner_text('#toasts'))[-40:].replace('\n',' | '))
        print('errors', errs)
        await b.close()
    srv.kill()
asyncio.run(run())
