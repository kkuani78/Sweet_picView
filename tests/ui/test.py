import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
OUT='/home/claude/out2'
async def run():
    srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'LAUNCH':'/home/claude/testimgs/photo_05.webp'})
    time.sleep(1)
    errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch()
        pg=await b.new_page(viewport={'width':1400,'height':900})
        pg.on('pageerror',lambda e: errs.append(str(e)))
        pg.on('console',lambda m: m.type=='error' and errs.append(m.text))
        await pg.add_init_script(path='shim.js')
        await pg.add_init_script('window.__noPrintDialog=true')
        await pg.goto('http://127.0.0.1:8765/index.html')
        await pg.wait_for_timeout(1500)
        V=lambda e: pg.evaluate(e)
        print('launch: viewer open', await V("!document.getElementById('viewer').classList.contains('hidden')"),
              '| list', await V("__pv.V.list.length"), '| counter', await pg.inner_text('#vCounter'), '| name', await pg.inner_text('#vName'))
        await pg.screenshot(path=f'{OUT}/t1_launch.png')
        await pg.keyboard.press('i'); await pg.wait_for_timeout(600)
        print('info panel:', (await pg.inner_text('#vInfoPanel'))[:120].replace('\n',' | '))
        await pg.screenshot(path=f'{OUT}/t2_info.png')
        await pg.keyboard.press('2'); await pg.wait_for_timeout(600)
        print('2-up counter', await pg.inner_text('#vCounter'), 'panes', await V("__pv.V.panes.length"))
        await pg.keyboard.press('ArrowRight'); await pg.wait_for_timeout(400)
        print('after next', await pg.inner_text('#vCounter'))
        await pg.keyboard.press('4'); await pg.wait_for_timeout(700)
        print('4-up counter', await pg.inner_text('#vCounter'))
        await pg.screenshot(path=f'{OUT}/t3_four_info.png')
        await pg.keyboard.press('i'); await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
        # 선택 후 선택만 4장
        tiles=pg.locator('.tile')
        await tiles.nth(1).click(); await tiles.nth(4).click(modifiers=['Control']); await tiles.nth(7).click(modifiers=['Control']); await tiles.nth(9).click(modifiers=['Control']); await tiles.nth(12).click(modifiers=['Control'])
        await pg.click('.seg-b[data-view="4"]'); await pg.wait_for_timeout(700)
        print('selOnly 4:', await pg.inner_text('#vCounter'), [await V(f"__pv.V.panes[{k}].item && __pv.V.panes[{k}].item.name") for k in range(4)])
        await pg.screenshot(path=f'{OUT}/t4_sel4.png')
        await pg.keyboard.press('ArrowRight'); await pg.wait_for_timeout(400)
        print('selOnly page2:', await pg.inner_text('#vCounter'), await V("__pv.V.panes[0].item.name"), await V("__pv.V.panes[1].item"))
        await pg.keyboard.press('o'); await pg.wait_for_timeout(300)
        print('toggle selOnly off:', await pg.inner_text('#vCounter'))
        # 1장 모드: 줌/회전
        await pg.keyboard.press('1'); await pg.keyboard.press('z'); await pg.wait_for_timeout(300)
        print('zoom 1:1', await pg.inner_text('#vZoom'))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
        # PPT
        await pg.keyboard.press('Control+a'); await pg.click('#btnPpt'); await pg.wait_for_timeout(500)
        await pg.click('#perBtns .chip:has-text("4장")'); await pg.click('#dlgOk')
        for _ in range(60):
            if await V("!!window.__lastSaved"): break
            await pg.wait_for_timeout(500)
        print('ppt saved', await V("window.__lastSaved"))
        await pg.wait_for_timeout(300)
        await pg.click('#btnPrint'); await pg.wait_for_timeout(400)
        await pg.click('#perBtns .chip:has-text("6장")'); await pg.click('#dlgOk')
        for _ in range(60):
            if await V("!!window.__printedPages"): break
            await pg.wait_for_timeout(300)
        print('print pages', await V("window.__printedPages"), 'imgs in print doc', await V("window.__printDoc.images.length"))
        await pg.screenshot(path=f'{OUT}/t5_grid.png')
        print('errors', errs)
        await b.close()
    srv.kill()
asyncio.run(run())
