import asyncio, subprocess, time
from playwright.async_api import async_playwright
async def run():
    srv=subprocess.Popen(['python3','server.py']); time.sleep(1)
    async with async_playwright() as p:
        b=await p.chromium.launch(); pg=await b.new_page()
        await pg.goto('http://127.0.0.1:8765/index.html')
        ms=await pg.evaluate("""async()=>{
          const files=[...Array(30).keys()].map(i=>'/home/claude/big/IMG_'+String(i).padStart(4,'0')+'.jpg');
          const t0=performance.now(); let q=files.slice();
          async function worker(){ while(q.length){ const f=q.shift();
            const img=new Image(); img.crossOrigin='anonymous'; img.src='/img/'+encodeURIComponent(f); await img.decode();
            const c=document.createElement('canvas'); const s=360/Math.max(img.naturalWidth,img.naturalHeight);
            c.width=img.naturalWidth*s; c.height=img.naturalHeight*s; c.getContext('2d').drawImage(img,0,0,c.width,c.height);
            await new Promise(r=>c.toBlob(r,'image/webp',0.85)); } }
          await Promise.all([worker(),worker(),worker(),worker()]);
          return performance.now()-t0; }""")
        print('old method (Chromium, local http, 4 parallel): %.1fs'%(ms/1000))
        await b.close()
    srv.kill()
asyncio.run(run())
