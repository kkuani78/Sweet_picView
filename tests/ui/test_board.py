import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
OUT='/home/claude/out2'
imgs='|'.join(f'/home/claude/testimgs/photo_{i:02d}.{["jpg","png","webp"][i%3]}' for i in range(1,7))
async def run():
    srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'BOARD_PATHS':imgs+'|/home/claude/fmt/sample.exr'}); time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1100,'height':760})
        pg.on('pageerror',lambda e: errs.append(str(e))); pg.on('console',lambda m: m.type=='error' and errs.append(m.text))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/board.html'); await pg.wait_for_timeout(2500)
        E=pg.evaluate
        print('items:', await E("__board.B.items.length"), '| selected', await E("__board.B.sel.size"), '| title', await E("window.__title"))
        await pg.screenshot(path=f'{OUT}/b1_added.png')
        # 정렬
        await pg.keyboard.press('Control+p'); await pg.keyboard.press('f'); await pg.wait_for_timeout(300)
        await pg.screenshot(path=f'{OUT}/b2_arranged.png')
        # 클릭 선택 + 끌어 이동
        it=pg.locator('.item').nth(0); bb=await it.bounding_box()
        await pg.mouse.click(bb['x']+bb['width']/2, bb['y']+bb['height']/2)
        print('click select:', await E("__board.B.sel.size"))
        c0=await E("[__board.selItems()[0].cx,__board.selItems()[0].cy]")
        await pg.mouse.move(bb['x']+bb['width']/2, bb['y']+bb['height']/2); await pg.mouse.down(); await pg.mouse.move(bb['x']+bb['width']/2+80, bb['y']+bb['height']/2+40, steps=6); await pg.mouse.up()
        c1=await E("[__board.selItems()[0].cx,__board.selItems()[0].cy]")
        print('moved by (world):', round(c1[0]-c0[0]), round(c1[1]-c0[1]), '| zoom', round(await E("__board.B.view.z"),3))
        # 크기 조절 (오른쪽 아래 손잡이)
        w0=await E("__board.selItems()[0].w")
        h=await pg.locator('#selbox .se').bounding_box()
        await pg.mouse.move(h['x']+5,h['y']+5); await pg.mouse.down(); await pg.mouse.move(h['x']+65,h['y']+45,steps=6); await pg.mouse.up()
        print('scale w:', round(w0), '->', round(await E("__board.selItems()[0].w")))
        # 회전/뒤집기
        await pg.keyboard.press('r'); await pg.keyboard.press('h')
        print('rot/flip:', await E("[__board.selItems()[0].rot, __board.selItems()[0].fh, __board.selItems()[0].fv]"))
        # 되돌리기 3번 → 크기 원래대로
        for _ in range(3): await pg.keyboard.press('Control+z')
        print('after 3 undo: rot', await E("__board.selItems()[0].rot"), 'w', round(await E("__board.selItems()[0].w")))
        await pg.keyboard.press('Control+y'); print('redo: fh', await E("__board.selItems()[0].fh"))
        # 자르기: 가운데 절반
        await pg.keyboard.press('c')
        bb=await pg.locator('.item.sel').bounding_box()
        await pg.mouse.move(bb['x']+bb['width']*0.25, bb['y']+bb['height']*0.25); await pg.mouse.down()
        await pg.mouse.move(bb['x']+bb['width']*0.75, bb['y']+bb['height']*0.75, steps=5); await pg.mouse.up()
        print('crop:', await E("JSON.stringify(__board.selItems()[0].crop)"))
        await pg.screenshot(path=f'{OUT}/b3_crop.png')
        await pg.keyboard.press('Shift+c'); print('crop reset:', await E("JSON.stringify(__board.selItems()[0].crop)"))
        # 영역 선택
        await pg.keyboard.press('Escape'); await pg.keyboard.press('f')
        await pg.mouse.move(5,60); await pg.mouse.down(); await pg.mouse.move(1095,755,steps=6); await pg.mouse.up()
        print('rubber select:', await E("__board.B.sel.size"))
        # 회색조, 투명도, 항상 위
        await pg.keyboard.press('g'); await pg.keyboard.press('t')
        await E("__board.setOpacity(0.6)")
        print('gray', await E("document.getElementById('root').classList.contains('gray')"), 'onTop', await E("window.__onTop"), 'opacity', await E("getComputedStyle(document.getElementById('root')).opacity"))
        await pg.keyboard.press('g'); await E("__board.setOpacity(1)")
        # 메뉴
        await pg.mouse.click(550,400,button='right'); await pg.wait_for_timeout(200)
        print('menu items:', await E("document.querySelectorAll('#menu .mi').length"))
        await pg.screenshot(path=f'{OUT}/b4_menu.png')
        await pg.keyboard.press('Escape'); await pg.mouse.click(10,700)
        # 저장 → 지우기 → 열기
        await E("__board.B.file=null")
        await pg.keyboard.press('Control+s'); await pg.wait_for_timeout(2500)
        saved=await E("__board.B.file"); print('saved:', saved, os.path.getsize(saved) if saved else None, '| dirty', await E("__board.B.dirty"))
        before=await E("JSON.stringify(__board.B.items.map(i=>[Math.round(i.cx),Math.round(i.cy),Math.round(i.w),i.rot,i.fh]))")
        await E(f"__board.openBoardFile({saved!r}, true)"); await pg.wait_for_timeout(2500)
        after=await E("JSON.stringify(__board.B.items.map(i=>[Math.round(i.cx),Math.round(i.cy),Math.round(i.w),i.rot,i.fh]))")
        print('reopen same layout:', before==after, '| items', await E("__board.B.items.length"), '| src', await E("JSON.stringify(__board.B.items[0].src)"))
        await pg.screenshot(path=f'{OUT}/b5_reopened.png')
        # 삭제
        await pg.mouse.click(10,700); await pg.keyboard.press('Control+a'); await pg.keyboard.press('Delete')
        print('after delete:', await E("__board.B.items.length"), '| empty hint shown', await pg.is_visible('#empty'))
        await pg.keyboard.press('Control+z'); print('undo delete:', await E("__board.B.items.length"))
        print('errors', errs)
        await b.close()
    srv.kill()
asyncio.run(run())
