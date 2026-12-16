import asyncio, os, sys
from playwright.async_api import async_playwright
BUILD='/home/claude/build'
async def main():
    async with async_playwright() as p:
        import subprocess
        proc = subprocess.Popen([f'{BUILD}/node_modules/electron/dist/electron', BUILD, '--no-sandbox', '--remote-debugging-port=9333'],
            env={**os.environ,'PICVIEW_TEST_OUT':'/home/claude/out'}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        await asyncio.sleep(4)
        br = await p.chromium.connect_over_cdp('http://127.0.0.1:9333')
        win = [pg for c in br.contexts for pg in c.pages if 'index.html' in pg.url][0]
        class A:
            async def close(self): proc.kill()
        app=A()
        errs=[]
        win.on('pageerror', lambda e: errs.append(str(e)))
        win.on('console', lambda m: m.type=='error' and errs.append(m.text))
        await win.set_viewport_size({'width':1400,'height':900}) if False else None
        await win.wait_for_timeout(800)
        await win.evaluate("window.__pv.openFolder('/home/claude/testimgs')")
        await win.wait_for_timeout(2500)
        n = await win.evaluate("window.__pv.state.view.length")
        print('images', n)
        # 클릭 / ctrl / shift 선택
        tiles = win.locator('.tile')
        await tiles.nth(0).click()
        await tiles.nth(2).click(modifiers=['Control'])
        await tiles.nth(5).click(modifiers=['Shift'])
        print('selected after clicks', await win.evaluate("window.__pv.state.selected.size"))
        await win.screenshot(path='/home/claude/out/s1_grid.png')
        # 뷰어
        await tiles.nth(1).dblclick()
        await win.wait_for_timeout(700)
        await win.keyboard.press('r')
        await win.wait_for_timeout(300)
        await win.screenshot(path='/home/claude/out/s2_viewer.png')
        await win.keyboard.press('Escape')
        await win.wait_for_timeout(300)
        # 전체 선택 → PPT 대화상자
        await win.keyboard.press('Control+a')
        print('selected all', await win.evaluate("window.__pv.state.selected.size"))
        await win.click('#btnPpt')
        await win.wait_for_timeout(800)
        await win.click('#perBtns .chip:has-text("6장")')
        await win.check('#caption')
        await win.wait_for_timeout(500)
        print('ppt pv:', await win.inner_text('#pvPages'))
        await win.screenshot(path='/home/claude/out/s3_pptdlg.png')
        await win.click('#dlgOk')
        for _ in range(120):
            if await win.evaluate("!!window.__lastSaved"): break
            await win.wait_for_timeout(500)
        print('saved', await win.evaluate("window.__lastSaved"))
        await win.wait_for_timeout(500)
        await win.evaluate("window.__lastSaved=null")
        # 인쇄 대화상자 → PDF
        await win.click('#btnPrint')
        await win.wait_for_timeout(600)
        await win.click('#perBtns .chip:has-text("4장")')
        await win.select_option('#orient','landscape')
        await win.wait_for_timeout(400)
        print('print pv:', await win.inner_text('#pvPages'))
        await win.screenshot(path='/home/claude/out/s4_printdlg.png')
        await win.click('#dlgPdf')
        for _ in range(120):
            if await win.evaluate("!!window.__lastSaved"): break
            await win.wait_for_timeout(500)
        print('pdf', await win.evaluate("window.__lastSaved"))
        # 영역 드래그 선택
        await win.keyboard.press('Escape')
        box = await win.locator('#gridWrap').bounding_box()
        await win.mouse.move(box['x']+650, box['y']+box['height']-30)
        print('modal hidden', await win.evaluate("document.getElementById('modal').classList.contains('hidden')"))
        print('elAt', await win.evaluate(f"(()=>{{const e=document.elementFromPoint({box['x']+650},{box['y']+box['height']-30});return e.id||e.className}})()"))
        await win.mouse.down()
        await win.mouse.move(box['x']+300, box['y']+200, steps=8)
        await win.mouse.up()
        await win.wait_for_timeout(300); await win.screenshot(path='/home/claude/out/s5_rubber.png')
        print('rubber selected', await win.evaluate("window.__pv.state.selected.size"))
        print('errors', errs)
        await app.close()
asyncio.run(main())
