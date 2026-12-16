import asyncio, subprocess, os, time, json
from playwright.async_api import async_playwright
OUT='/home/claude/out2/drag.json'
async def run():
    srv=subprocess.Popen(['python3','server.py']); time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1400,'height':900})
        pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/index.html'); await pg.wait_for_timeout(600)
        await pg.evaluate("__pv.openFolder('/home/claude/testimgs')"); await pg.wait_for_timeout(1000)
        t=pg.locator('.tile')
        async def drag_tile(k, dx=60):
            if os.path.exists(OUT): os.remove(OUT)
            bb=await t.nth(k).bounding_box(); x,y=bb['x']+bb['width']/2,bb['y']+bb['height']/3
            await pg.mouse.move(x,y); await pg.mouse.down(); await pg.mouse.move(x+dx,y+20,steps=5); await pg.mouse.up(); await pg.wait_for_timeout(300)
            return [os.path.basename(p) for p in json.load(open(OUT))['paths']] if os.path.exists(OUT) else None
        # 선택 없이 한 장 끌기
        print('drag unselected tile:', await drag_tile(2), '| now selected', await pg.evaluate("__pv.state.selected.size"))
        # 여러 장 선택 후 선택된 것 끌기
        await t.nth(0).click(); await t.nth(3).click(modifiers=['Shift'])
        print('drag selected (4):', await drag_tile(1))
        # 짧게 움직이면 끌기 아님 (그냥 클릭)
        print('tiny move is click:', await drag_tile(5, dx=3), '| selected', await pg.evaluate("__pv.state.selected.size"))
        # 빈 곳 영역 선택은 그대로
        box=await pg.locator('#gridWrap').bounding_box()
        await pg.mouse.move(box['x']+box['width']-40, box['y']+box['height']-40); await pg.mouse.down(); await pg.mouse.move(box['x']+300, box['y']+200, steps=6); await pg.mouse.up()
        print('rubber select still works:', await pg.evaluate("__pv.state.selected.size"))
        print('errors', errs); await b.close()
    srv.kill()
asyncio.run(run())
