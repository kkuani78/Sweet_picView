import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
imgs='|'.join(f'/home/claude/testimgs/photo_{i:02d}.{["jpg","png","webp"][i%3]}' for i in range(1,5))
async def run():
    srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'BOARD_PATHS':imgs}); time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1100,'height':760})
        pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/board.html'); await pg.wait_for_timeout(2000)
        bb=await pg.locator('.item').nth(1).bounding_box()
        await pg.mouse.click(bb['x']+20,bb['y']+20); await pg.mouse.click(bb['x']+20,bb['y']+20,button='right'); await pg.wait_for_timeout(200)
        m=await pg.locator('#menu').bounding_box(); print('menu height', round(m['height']), 'fits', m['y']+m['height']<=760)
        await pg.hover('#menu .mi.sub >> nth=0'); await pg.wait_for_timeout(200)
        print('submenu open:', await pg.locator('.menu.child').count())
        await pg.screenshot(path='/home/claude/out2/b6_submenu.png')
        await pg.click('.menu.child .mi >> text=오른쪽으로 회전'); await pg.wait_for_timeout(200)
        print('rotated via submenu:', await pg.evaluate("__board.selItems()[0].rot"), '| menus left', await pg.locator('.menu').count())
        print('errors', errs); await b.close()
    srv.kill()
asyncio.run(run())
