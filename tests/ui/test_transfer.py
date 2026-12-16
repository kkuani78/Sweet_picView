import asyncio, subprocess, os, time, json
from playwright.async_api import async_playwright
async def run():
    srv=subprocess.Popen(['python3','server.py']); time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1400,'height':900})
        pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.add_init_script(path='shim.js')
        await pg.add_init_script("localStorage.setItem('pv.transferOpt', JSON.stringify({dest:'/home/claude/rdest'}))")
        await pg.goto('http://127.0.0.1:8765/index.html'); await pg.wait_for_timeout(800)
        await pg.evaluate("__pv.openFolder('/home/claude/rtest')"); await pg.wait_for_timeout(1200)
        t=pg.locator('.tile'); await t.nth(0).click(); await t.nth(2).click(modifiers=['Shift'])
        # 보드로
        await pg.keyboard.press('b'); await pg.wait_for_timeout(300)
        print('send to board:', json.load(open('/home/claude/out2/open_board.json'))['paths'])
        # 복사 → 기존 폴더 (photo_02 겹침 → 번호)
        await pg.keyboard.press('F7'); await pg.wait_for_timeout(300)
        print('dialog dest:', await pg.inner_text('#tfDest'), '| ok:', await pg.inner_text('#toolOk'))
        await pg.screenshot(path='/home/claude/out2/t_transfer.png')
        await pg.click('#toolOk'); await pg.wait_for_timeout(800)
        print('copied:', sorted(os.listdir('/home/claude/rdest')), '| src kept', len(os.listdir('/home/claude/rtest')))
        # 이동 → 새 폴더
        await t.nth(4).click(); await t.nth(5).click(modifiers=['Control'])
        await pg.keyboard.press('F7'); await pg.wait_for_timeout(300)
        await pg.click('input[name=tfMode][value=move]'); await pg.fill('#tfNew','선별'); await pg.wait_for_timeout(200)
        print('final:', await pg.inner_text('#tfFinal'), '| ok:', await pg.inner_text('#toolOk'))
        await pg.fill('#tfNew','a/b?'); await pg.wait_for_timeout(100); print('bad name msg:', await pg.inner_text('#toolMsg'), 'disabled', await pg.is_disabled('#toolOk'))
        await pg.fill('#tfNew','선별'); await pg.click('#toolOk'); await pg.wait_for_timeout(1000)
        print('moved into new folder:', sorted(os.listdir('/home/claude/rtest/선별')), '| grid now', await pg.evaluate("__pv.state.view.length"))
        await pg.click('.toast .btn:has-text("되돌리기")'); await pg.wait_for_timeout(1000)
        print('after undo move:', sorted(os.listdir('/home/claude/rtest/선별')), '| grid', await pg.evaluate("__pv.state.view.length"))
        print('recent:', await pg.evaluate("localStorage.getItem('pv.recentDest')"))
        print('errors', errs); await b.close()
    srv.kill()
asyncio.run(run())
