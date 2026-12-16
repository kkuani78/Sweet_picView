import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
OUT='/home/claude/out2'
async def run():
    srv=subprocess.Popen(['python3','server.py'])
    time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1400,'height':900})
        pg.on('pageerror',lambda e: errs.append(str(e))); pg.on('console',lambda m: m.type=='error' and errs.append(m.text))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/index.html'); await pg.wait_for_timeout(800)
        await pg.evaluate("__pv.openFolder('/home/claude/rtest')"); await pg.wait_for_timeout(1500)
        tiles=pg.locator('.tile')
        await tiles.nth(0).click(); await tiles.nth(3).click(modifiers=['Shift'])
        await pg.keyboard.press('F2'); await pg.wait_for_timeout(400)
        await pg.click('input[name=rnBase][value=new]'); await pg.fill('#rnNew','shot')
        await pg.fill('#rnPre','2026_'); await pg.fill('#rnPost','_v2'); await pg.check('#rnNum'); await pg.select_option('#rnExt','lower')
        await pg.wait_for_timeout(300)
        print('rename msg:', await pg.inner_text('#toolMsg'), '| sample', await pg.inner_text('#rnSample'))
        await pg.screenshot(path=f'{OUT}/r1_rename.png')
        # 충돌 확인: 기존 파일 이름과 겹치게
        await pg.click('input[name=rnBase][value=keep]'); await pg.uncheck('#rnNum'); await pg.fill('#rnPre',''); await pg.fill('#rnPost','')
        await pg.wait_for_timeout(200); print('no-change msg:', await pg.inner_text('#toolMsg'), 'ok disabled', await pg.is_disabled('#toolOk'))
        await pg.click('input[name=rnBase][value=new]'); await pg.fill('#rnNew','photo_05'); await pg.wait_for_timeout(200)
        print('conflict msg:', await pg.inner_text('#toolMsg'))
        await pg.fill('#rnNew','shot'); await pg.fill('#rnPre','2026_'); await pg.fill('#rnPost','_v2'); await pg.check('#rnNum')
        await pg.click('#toolOk'); await pg.wait_for_timeout(1200)
        print('files:', sorted(os.listdir('/home/claude/rtest'))[:6])
        print('selected after rename:', await pg.evaluate("[...__pv.state.selected].map(p=>p.split('/').pop())"))
        await pg.click('.toast .btn:has-text("되돌리기")'); await pg.wait_for_timeout(1200)
        print('after undo:', sorted(os.listdir('/home/claude/rtest'))[:5])
        # 리사이즈
        await pg.click('#btnResize'); await pg.wait_for_timeout(600)
        await pg.click('input[name=rmode][value=long]'); await pg.fill('#rzLongV','400'); await pg.wait_for_timeout(300)
        print('resize preview:', (await pg.inner_text('#rzPreview')).split('\n')[0])
        await pg.screenshot(path=f'{OUT}/r2_resize.png')
        await pg.click('#toolOk'); await pg.wait_for_timeout(1500)
        print('resized:', sorted(os.listdir('/home/claude/rtest/resized')))
        print('errors', errs)
        await b.close()
    srv.kill()
asyncio.run(run())
