import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
OUT='/home/claude/out2'
async def run():
    srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'LAUNCH':'/home/claude/testimgs/photo_05.webp','SLOW':'0.8'})
    time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1400,'height':900})
        pg.on('pageerror',lambda e: errs.append(str(e)))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/index.html'); await pg.wait_for_timeout(3500)
        E=pg.evaluate
        print('[3] 더블클릭 실행 첫 이미지 보임:', await E("getComputedStyle(__pv.V.panes[0].img).opacity"), '| 목록', await E("__pv.V.list.length"), await pg.inner_text('#vCounter'))
        # [1] 휠 = 다음 이미지
        await pg.mouse.move(700,400); await pg.mouse.wheel(0,120); await pg.wait_for_timeout(300)
        print('[1] 휠 아래 →', await pg.inner_text('#vCounter'))
        await pg.mouse.wheel(0,-120); await pg.wait_for_timeout(300)
        print('[1] 휠 위 →', await pg.inner_text('#vCounter'))
        # 잘게 오는 터치패드 입력: 20 x 10 = 200 → 한 장 (누적 60마다 한 장이므로 최대 3장)
        for _ in range(5): await pg.mouse.wheel(0,10); await pg.wait_for_timeout(20)
        print('[1] 작은 휠 입력 5번 →', await pg.inner_text('#vCounter'))
        await pg.keyboard.press('Home'); await pg.wait_for_timeout(1200)
        await pg.keyboard.press('='); await pg.keyboard.press('='); 
        print('[1] = 키 두 번 →', await pg.inner_text('#vZoom'))
        await pg.keyboard.press('-'); print('[1] - 키 →', await pg.inner_text('#vZoom'))
        # [2] 4장 보기에서 개별 확대
        await pg.keyboard.press('4'); await pg.wait_for_timeout(2500)
        box=await pg.locator('.pane').nth(1).bounding_box()
        await pg.mouse.click(box['x']+box['width']/2, box['y']+box['height']/2); await pg.wait_for_timeout(200)
        for _ in range(3): await pg.keyboard.press('=')
        zs=await E("__pv.V.panes.map(p=>Math.round(p.z*100)/100)")
        print('[2] 2번 칸만 확대:', zs, '활성', await E("__pv.V.active"))
        # 2번 칸 끌기 → 다른 칸은 그대로
        await pg.mouse.move(box['x']+100, box['y']+100); await pg.mouse.down(); await pg.mouse.move(box['x']+160, box['y']+140, steps=5); await pg.mouse.up()
        print('[2] 끌기 후 위치:', await E("__pv.V.panes.map(p=>[Math.round(p.tx),Math.round(p.ty)])"))
        await pg.mouse.move(700,450); await pg.keyboard.press('Control+0') if False else None
        await pg.screenshot(path=f'{OUT}/fix_4up.png')
        # [4] 메뉴 위에 마우스를 둔 채 3초
        bar=await pg.locator('#vBar').bounding_box()
        await pg.mouse.move(bar['x']+30, bar['y']+bar['height']/2); await pg.wait_for_timeout(3200)
        print('[4] 메뉴 위 3.2초 후 숨김?', await E("document.getElementById('viewer').classList.contains('idle')"))
        await pg.mouse.move(700,300); await pg.wait_for_timeout(3000)
        print('[4] 메뉴 밖 3초 후 숨김?', await E("document.getElementById('viewer').classList.contains('idle')"))
        # [5] 맨 왼쪽 버튼
        print('[5] 맨 왼쪽 버튼:', await E("[...document.querySelectorAll('#vBar > *')].slice(0,5).map(e=>e.title||e.textContent)"))
        print('errors', errs)
        await b.close()
    srv.kill()
asyncio.run(run())
