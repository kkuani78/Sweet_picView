import asyncio
from playwright.async_api import async_playwright
SEQ = open('/home/claude/sweet_picview/renderer/seq.js').read()
CSS = open('/home/claude/sweet_picview/renderer/seq.css').read()
async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width':1600,'height':900})
        await pg.route('http://bench.local/', lambda r: r.fulfill(content_type='text/html', body='<html><body style="margin:0"><style>'+CSS+'</style></body></html>'))
        await pg.goto('http://bench.local/')
        await pg.add_script_tag(content=SEQ)
        # 가짜 api: 1400x788 프레임, 읽는 데 delay ms
        await pg.evaluate("""() => {
          window.fakeDelay = 0;
          window.api = { seqFrame: async (path, l, c, e, maxW) => {
            await new Promise(r => setTimeout(r, window.fakeDelay));
            const w = 1400, h = 788; const buf = new ArrayBuffer(8 + w*h*4); const dv = new DataView(buf);
            dv.setUint32(0, w, true); dv.setUint32(4, h, true);
            const a = new Uint8Array(buf, 8); const i = parseInt(path.match(/\\d+/)[0]);
            for (let k = 0; k < a.length; k += 4) { a[k] = (i*13)%255; a[k+3] = 255; }
            return buf; } };
          window.frames = Array.from({length: 120}, (_, i) => ({ path: 'f' + (i+1), name: 'anim.' + String(i+1).padStart(4,'0') + '.png', num: i+1, numText: String(i+1).padStart(4,'0'), w: 1400, h: 788 }));
        }""")
        for mode, delay, label in [('all', 0, '빠른 읽기, 모든 프레임'), ('all', 300, '느린 읽기(300ms/장), 모든 프레임'), ('realtime', 300, '느린 읽기(300ms/장), 실시간')]:
            await pg.evaluate(f"""() => {{ localStorage.setItem('seq.mode', JSON.stringify('{mode}')); window.fakeDelay = {delay};
              SeqPlayer.open(frames, 0, {{ api }});
              const m = document.querySelector('#seqMode'); m.value = '{mode}'; m.dispatchEvent(new Event('change')); }}""")
            await pg.wait_for_timeout(6000)
            shown = await pg.evaluate("window.__shown || 0")
            txt = await pg.inner_text('#seqFps'); load = await pg.inner_text('#seqLoad'); nm = await pg.inner_text('#seqName')
            print(label, '|', nm.split()[-3:], '|', txt, '|', load)
            await pg.evaluate("SeqPlayer.close()")
        await b.close()
asyncio.run(run())
