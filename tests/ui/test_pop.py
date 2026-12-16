import asyncio, subprocess, os, time, shutil, json
from playwright.async_api import async_playwright
D='/tmp/pvt'
async def page(b, env_note, label=None):
    pg=await b.new_page(viewport={'width':1200,'height':800})
    errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
    if label: await pg.add_init_script(f"window.__label='{label}'")
    await pg.add_init_script(path='shim.js')
    await pg.goto('http://127.0.0.1:8765/index.html'); await pg.wait_for_timeout(1200)
    return pg, errs
async def run():
    async with async_playwright() as p:
        b=await p.chromium.launch()
        # 1) 메인: 바뀐 파일 다시 읽기
        srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'LAUNCH':''}); time.sleep(1)
        pg,errs=await page(b,'main')
        await pg.evaluate(f"window.__pv.openFolder('{D}')"); await pg.wait_for_timeout(1200)
        await pg.evaluate("window.__pv.openViewer(2,{n:1})"); await pg.wait_for_timeout(1500)
        await pg.keyboard.press('='); await pg.keyboard.press('='); await pg.wait_for_timeout(300)
        before=await pg.evaluate("[V.panes[0].z, V.panes[0].img.src.split('?v=')[1], V.panes[0].item.name]") if False else await pg.evaluate("(()=>{const p=window.__pv.V.panes[0];return [p.z,p.img.src,p.item.name,p.nw,p.nh]})()")
        print('before', before[0], before[2], before[3], before[4])
        name=before[2]; src=os.path.join(D,name)
        time.sleep(1.1)
        # 같은 크기 그림으로 바꿔치기: 같은 파일을 다시 쓰되 내용만 살짝 (PIL)
        from PIL import Image
        im=Image.open(src).convert('RGB'); im.putpixel((0,0),(255,0,0))
        im.save(src, format={'png':'PNG','jpg':'JPEG','webp':'WEBP'}[name.rsplit('.',1)[1]])
        await pg.wait_for_timeout(2500)
        after=await pg.evaluate("(()=>{const p=window.__pv.V.panes[0];return [p.z,p.img.src,p.isFit]})()")
        toasts=await pg.evaluate("[...document.querySelectorAll('#toasts .toast')].map(t=>t.textContent)")
        print('after zoom kept', after[0]==before[0], 'src changed', after[1]!=before[1], 'isFit', after[2], 'toast', toasts[-1:] )
        # 2) Ctrl+Shift+Enter → open_pop
        await pg.keyboard.press('Control+Shift+Enter'); await pg.wait_for_timeout(500)
        print('open_pop from viewer', json.load(open('/home/claude/out2/open_pop.json')))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
        await pg.evaluate("(()=>{const pv=window.__pv; pv.selectRange(0,2,false);})()")
        await pg.keyboard.press('Control+Shift+Enter'); await pg.wait_for_timeout(500)
        print('open_pop from grid sel', len(json.load(open('/home/claude/out2/open_pop.json'))['files']))
        # ⚙ 메뉴
        await pg.evaluate("document.querySelector('#btnDefault').classList.remove('hidden')"); await pg.click('#btnDefault'); await pg.wait_for_timeout(200)
        print('settings menu', await pg.evaluate("[...document.querySelectorAll('#ctxMenu .mi')].map(x=>x.textContent)"))
        print('errs main', errs)
        await pg.close(); srv.kill(); time.sleep(0.5)
        # 3) 뷰어 창: 파일 하나 → 폴더 전체
        files=sorted(os.listdir(D))
        srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'LAUNCH':'','POP_N':'3','POP_FILES':os.path.join(D,files[3])}); time.sleep(1)
        pg,errs=await page(b,'pop','pop3'); await pg.wait_for_timeout(1500)
        print('pop single', await pg.evaluate("[document.body.classList.contains('pop'), document.querySelector('#vPop').textContent, window.__pv.V.list.length, window.__pv.V.idx, getComputedStyle(document.querySelector('#app')).display]"))
        await pg.screenshot(path='/home/claude/out/pop_single.png')
        await pg.keyboard.press('ArrowRight'); await pg.wait_for_timeout(300)
        await pg.keyboard.press('Enter'); await pg.wait_for_timeout(200)
        print('pop next idx', await pg.evaluate("window.__pv.V.idx"), 'enter keeps open', await pg.evaluate("!window.__closed"))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
        print('pop esc closes', await pg.evaluate("!!window.__closed"), 'errs', errs)
        await pg.close(); srv.kill(); time.sleep(0.5)
        # 4) 뷰어 창: 여러 장
        srv=subprocess.Popen(['python3','server.py'],env={**os.environ,'LAUNCH':'','POP_N':'2','POP_FILES':'|'.join(os.path.join(D,f) for f in files[:3])}); time.sleep(1)
        pg,errs=await page(b,'pop','pop2'); await pg.wait_for_timeout(1500)
        print('pop multi', await pg.evaluate("[window.__pv.V.list.length, document.querySelector('#vPop').textContent]"), errs)
        await pg.close(); srv.kill()
        await b.close()
asyncio.run(run())
