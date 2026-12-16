import asyncio, subprocess, os, time
from playwright.async_api import async_playwright
imgs='|'.join(f'/home/claude/testimgs/photo_{i:02d}.{["jpg","png","webp"][i%3]}' for i in range(1,4))
async def run():
    srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'BOARD_PATHS':imgs}); time.sleep(1); errs=[]
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page(viewport={'width':1100,'height':760})
        pg.on('pageerror',lambda e: errs.append(str(e))); pg.on('console',lambda m: m.type=='error' and errs.append(m.text))
        await pg.add_init_script(path='shim.js')
        await pg.goto('http://127.0.0.1:8765/board.html'); await pg.wait_for_timeout(2000)
        E=pg.evaluate
        print('font loaded:', await E("document.fonts.check('16px Pretendard') && [...document.fonts].some(f=>f.family.includes('Pretendard') && f.status!=='error')"))
        # Ctrl+T → 입력
        await pg.mouse.move(300,600); await pg.keyboard.press('Control+t'); await pg.wait_for_timeout(200)
        await pg.keyboard.type('색감 참고'); await pg.keyboard.press('Shift+Enter') if False else None
        await pg.keyboard.press('Enter'); await pg.keyboard.type('포즈는 오른쪽'); await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
        t=await E("(()=>{const t=__board.B.items.find(i=>i.type==='text'); return t && {text:t.text, w:Math.round(t.w), h:Math.round(t.h), fs:Math.round(t.fs)} })()")
        print('text item:', t)
        print('rendered font:', await E("getComputedStyle(document.querySelector('.item.text .tx')).fontFamily"), '| loaded faces', await E("[...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family+' '+f.weight)"))
        # 꾸미기
        await E("__board.B.sel=new Set([__board.B.items.find(i=>i.type==='text').id])")
        await E("__board.styleText({color:'#ffd23f', bg:'rgba(0,0,0,.65)', bold:true})")
        # 크기 조절
        w0=await E("__board.B.items.find(i=>i.type==='text').fs")
        await E("__board.selItems()") ; await pg.wait_for_timeout(100)
        h=await pg.locator('#selbox .se').bounding_box()
        await pg.mouse.move(h['x']+5,h['y']+5); await pg.mouse.down(); await pg.mouse.move(h['x']+80,h['y']+40,steps=5); await pg.mouse.up()
        print('font size via handle:', round(w0), '->', round(await E("__board.B.items.find(i=>i.type==='text').fs")))
        # 더블클릭 → 고치기
        bb=await pg.locator('.item.text').bounding_box()
        await pg.mouse.dblclick(bb['x']+bb['width']/2, bb['y']+bb['height']/2); await pg.wait_for_timeout(100)
        await pg.keyboard.press('Control+a') ; await pg.keyboard.type('수정한 메모'); await pg.keyboard.press('Escape')
        print('after edit:', await E("__board.B.items.find(i=>i.type==='text').text"))
        # 편집 중 단축키가 먹지 않는지 (r 입력 → 회전 아님)
        bb=await pg.locator('.item.text').bounding_box()
        await pg.mouse.dblclick(bb['x']+bb['width']/2, bb['y']+bb['height']/2); await pg.keyboard.press('End'); await pg.keyboard.type(' rgh'); await pg.keyboard.press('Escape')
        print('typed letters kept:', await E("__board.B.items.find(i=>i.type==='text').text"), '| gray?', await E("document.getElementById('root').classList.contains('gray')"))
        await pg.screenshot(path='/home/claude/out2/text1.png')
        # 저장 → 열기
        await E("__board.B.file=null"); await pg.mouse.click(1000,700); await pg.keyboard.press('Control+s'); await pg.wait_for_timeout(2000)
        f=await E("__board.B.file"); await E(f"__board.openBoardFile({f!r}, true)"); await pg.wait_for_timeout(2000)
        print('reopen text:', await E("JSON.stringify(__board.B.items.filter(i=>i.type==='text').map(i=>[i.text,i.color,i.bold]))"), '| images', await E("__board.B.items.filter(i=>i.type!=='text').length"))
        # 빈 메모는 자동 삭제
        await pg.keyboard.press('Control+t'); await pg.keyboard.press('Escape')
        print('empty memo removed:', await E("__board.B.items.filter(i=>i.type==='text').length")==1)
        # 되돌리기
        await pg.mouse.click(1000,700); await pg.keyboard.press('Control+a'); await pg.keyboard.press('Delete'); await pg.keyboard.press('Control+z')
        print('undo delete keeps text:', await E("__board.B.items.filter(i=>i.type==='text').length"))
        print('errors', errs); await b.close()
    srv.kill()
asyncio.run(run())
