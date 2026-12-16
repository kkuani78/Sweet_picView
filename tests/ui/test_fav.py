import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
async def run():
    srv=subprocess.Popen(['python3','server.py']); time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); ctx=await b.new_context(viewport={'width':1400,'height':900}); pg=await ctx.new_page()
        pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/index.html'); await pg.wait_for_timeout(800)
        E=pg.evaluate
        print('empty hint:', await pg.inner_text('#favs'))
        await E("__pv.openFolder('/home/claude/testimgs')"); await pg.wait_for_timeout(800)
        print('star before:', await pg.inner_text('#btnFav'))
        await pg.click('#btnFav'); await pg.wait_for_timeout(200)
        print('star after:', await pg.inner_text('#btnFav'), '| favs:', (await pg.inner_text('#favs')).replace('\n',' | '))
        await E("__pv.openFolder('/home/claude/fmt')"); await pg.wait_for_timeout(600)
        await pg.click('#gridWrap'); await pg.keyboard.press('Control+d'); await pg.wait_for_timeout(200)
        print('Ctrl+D added:', (await pg.inner_text('#favs')).replace('\n',' | '))
        # 즐겨찾기 클릭 → 폴더 열기
        await pg.click('#favs .node >> nth=0'); await pg.wait_for_timeout(800)
        print('click fav opens:', await E("__pv.state.folder"), '| active:', await E("document.querySelector('#favs .node.active')?.textContent"))
        # 오른쪽 클릭 → 아래로
        await pg.click('#favs .node >> nth=0', button='right'); await pg.wait_for_timeout(150)
        print('tree menu:', (await pg.inner_text('#ctxMenu')).replace('\n',' | '))
        await pg.click('#ctxMenu .mi:has-text("아래로")'); await pg.wait_for_timeout(150)
        print('after move down:', (await pg.inner_text('#favs')).replace('\n',' | '))
        # 다시 켜도 남아 있는지
        await pg.reload(); await pg.wait_for_timeout(1200)
        print('after restart:', (await pg.inner_text('#favs')).replace('\n',' | '))
        # 이동/복사 창
        await pg.click('.tile >> nth=0'); await pg.keyboard.press('F7'); await pg.wait_for_timeout(300)
        print('transfer fav chips:', await E("[...document.querySelectorAll('.favchip')].map(c=>c.textContent)"))
        await pg.click('.favchip >> nth=1'); await pg.wait_for_timeout(100)
        print('dest set:', await pg.inner_text('#tfDest'))
        await pg.screenshot(path='/home/claude/out2/fav_transfer.png'); await pg.keyboard.press('Escape')
        # 빼기
        await pg.click('#favs .node >> nth=0', button='right'); await pg.click('#ctxMenu .mi:has-text("빼기")'); await pg.wait_for_timeout(150)
        print('after remove:', (await pg.inner_text('#favs')).replace('\n',' | '))
        await pg.screenshot(path='/home/claude/out2/fav_tree.png')
        print('errors', errs); await b.close()
    srv.kill()
asyncio.run(run())
