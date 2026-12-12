import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const url = new URL(process.argv[2]);
assert.equal(url.hostname, '127.0.0.1');
const browser=await chromium.launch({channel:'chrome'});
try {
  for (const mode of ['selected','all','off']) {
    const page=await browser.newPage({viewport:{width:1440,height:940},locale:'ja-JP'});
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>console.error(e.message));
    url.search=new URLSearchParams({project:'demo',investigation:'layout',node:'D1',trial:'A',branches:mode});
    await page.goto(url.href);
    const card=id=>page.locator('.react-flow__node[data-id="'+id+'"]');
    await card('D1').waitFor();
    await page.waitForTimeout(950);
    const choices=page.locator('.option-branches');
    console.log(mode, await choices.count(),await card('D1').boundingBox());
    if(process.env.VG_CAPTURE) await page.screenshot({path:process.env.VG_CAPTURE+'/'+mode+'.png'});
    assert.equal(await choices.count(),mode==='all'?4:mode==='selected'?1:0);
    if (mode !== 'off') {
      assert.match(await card('D3').innerText(), /旧版 → D4/);
      assert.doesNotMatch(await card('D4').innerText(), /旧版/);
      await card('D1').locator('.option-branches button').nth(1).click();
      const detail=page.locator('.decision-record .option-detail');
      await detail.waitFor();
      assert.match(await detail.innerText(),/分割 · 保留/);
      assert.equal(await card('D1').locator('[data-option=selected]').innerText(),'採用');
      if(mode==='selected') await card('D2').locator('.dag-node-title').click();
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
    }
    await page.close();
  }
} finally {await browser.close();}
