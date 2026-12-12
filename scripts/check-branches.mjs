import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const url = new URL(process.argv[2]);
assert.equal(url.hostname, '127.0.0.1');
const browser=await chromium.launch({channel:'chrome'});
try {
  for (const mode of ['default','graph','split']) {
    const page=await browser.newPage({viewport:{width:1440,height:940},locale:'ja-JP'});
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>console.error(e.message));
    url.search=new URLSearchParams({project:'demo',investigation:'layout',node:'D1',...(mode === 'default' ? {} : { trial: mode === 'graph' ? 'A' : 'B' })});
    await page.goto(url.href);
    const card=id=>page.locator('.react-flow__node[data-id="'+id+'"]');
    await card('D1').waitFor();
    await page.waitForTimeout(950);
    const choices=page.locator('.option-branches');
    console.log(mode, await choices.count(),await card('D1').boundingBox());
    if(process.env.VG_CAPTURE) await page.screenshot({path:process.env.VG_CAPTURE+'/'+mode+'.png'});
    assert.equal(await choices.count(), 4);
    assert.match(await card('D3').innerText(), /旧版 → D4/);
    assert.doesNotMatch(await card('D4').innerText(), /旧版/);
    await card('D1').locator('.option-branches button').nth(1).click();
    const detail=page.locator('.decision-record .option-detail');
    await detail.waitFor();
    assert.match(await detail.innerText(),/分割 · 保留/);
    assert.equal(await card('D1').locator('[data-option=selected]').innerText(),'採用');
    const adopted = card('D2').locator('.option-branches button').first();
    await adopted.click();
    assert.match(await adopted.innerText(), /採用\s*分割/);
    await detail.getByText('分割 · 採用',{exact:true}).waitFor();
    const headers = page.locator('.decision-record thead button');
    assert.match(await headers.first().innerText(), /分割\s*採用/);
    if (process.env.VG_CAPTURE) {
      await page.waitForTimeout(650);
      await page.mouse.move(1, 1);
      await page.screenshot({path:process.env.VG_CAPTURE+'/'+mode+'-D2.png'});
    }
    await headers.nth(1).click();
    assert.match(await card('D2').locator('.option-branches [aria-pressed=true]').innerText(),/文書/);
    if (mode === 'default') {
      url.searchParams.delete('node');
      await page.goto(url.href);
      await card('D4').waitFor();
      await page.waitForTimeout(950);
      assert.equal(await choices.count(), 4);
      const frame = await page.locator('.react-flow').first().boundingBox();
      for (const node of await page.locator('.react-flow__node').all()) {
        const bounds = await node.boundingBox();
        assert.ok(bounds.x >= frame.x && bounds.y >= frame.y &&
          bounds.x + bounds.width <= frame.x + frame.width &&
          bounds.y + bounds.height <= frame.y + frame.height, await node.getAttribute('data-id'));
      }
    }
    await page.close();
  }
} finally {await browser.close();}
