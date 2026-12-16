import asyncio
from playwright.async_api import async_playwright
JS = """
async () => {
  const c = document.createElement('canvas'); c.width = 1400; c.height = 790; document.body.appendChild(c);
  const g = c.getContext('2d', {alpha:false});
  const bmps = [];
  for (let i = 0; i < 30; i++) { const d = new ImageData(1400, 788); for (let k=0;k<d.data.length;k+=4){d.data[k]=i*8;d.data[k+3]=255;} bmps.push(await createImageBitmap(d)); }
  let n = 0; const t0 = performance.now();
  await new Promise(res => { const f = () => { g.drawImage(bmps[n % 30], 0, 0); n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
  return n / ((performance.now() - t0) / 1000);
}
"""
async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page()
        print('chromium draw fps (rAF bound):', round(await pg.evaluate(JS), 1))
        await b.close()
asyncio.run(run())
