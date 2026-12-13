// Exercise the isolated comparison with a fresh browser profile and a random port.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ root: 'scripts/decision-demo', configFile: false, server: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome' });
  for (const width of [390, 1440]) {
    const comparison = await browser.newPage({ viewport: { width, height: 960 } });
    comparison.setDefaultTimeout(4000);
    await comparison.goto(server.resolvedUrls.local[0] + 'options.html');
    for (const context of [0, 1, 0]) {
      await comparison.locator('nav button').nth(context).click();
      const adopted = comparison.locator('thead [data-state=採用]');
      const choices = comparison.locator('thead button');
      assert.equal(await choices.count(), 3);
      assert.equal(await comparison.locator('tbody td').count(), 6);
      assert.match(await comparison.locator('.limit').innerText(), /比較できるデータが足りず不明/);
      assert.match(await comparison.locator('h2').innerText(), context ? /分割を採用/ : /文書を採用/);
      assert.equal(await choices.first().getAttribute('data-state'), '採用');
      for (const [i, name] of (context ? ['分割', '文書', 'グラフ'] : ['文書', '分割', 'グラフ']).entries()) {
        await choices.nth(i).click();
        assert((await comparison.locator('h2').innerText()).startsWith(name));
        assert.match(await adopted.innerText(), context ? /分割/ : /文書/);
        await comparison.locator('summary').click();
        assert.match(await comparison.locator('details').innerText(), /E1.*取り下げ/);
        assert(await comparison.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    }
    await comparison.close();
    console.log(width, 'comparison passed');
    for (const model of ['embedded', 'separate']) {
      const page = await browser.newPage({ viewport: { width, height: 960 }, permissions: ['clipboard-read', 'clipboard-write'] });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.setDefaultTimeout(4000);
      await page.goto(server.resolvedUrls.local[0] + '?model=' + model);
      const cards = page.locator('section');
      const finding = page.locator('article').first().locator('h2');
      await finding.waitFor();
      const original = await finding.innerText();
      const change = async card => {
        await card.getByText('この判断だけを変更').click();
        await card.locator('[data-change]').click();
        await page.reload();
        await card.getByText('変更前の判断を見る').waitFor();
      };
      const fits = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await fits();
      assert.equal(await cards.count(), 2);
      await change(cards.first());
      assert.equal(await finding.innerText(), original);
      assert.match(await page.locator('article b').first().innerText(), model === 'embedded' ? /C1　第2版/ : /C1　第1版/);
      assert.match(await cards.last().innerText(), /第1版/);
      await cards.first().getByText('この判断だけを共有').first().click();
      await cards.first().getByText('Markdown をコピー').first().click();
      await page.getByText('コピーしました。').waitFor();
      const md = await page.evaluate(() => navigator.clipboard.readText());
      assert.match(md, /初めて調査を読むとき/);
      assert.doesNotMatch(md, /調査を検証するとき/);
      await fits();
      await page.locator(model === 'separate' ? '[data-model=embedded]' : '[data-model=separate]').click();
      await cards.first().getByText('変更前の判断を見る').click();
      assert.match(await cards.first().innerText(), /文書を開く/);
      await change(cards.last());
      assert.match(await cards.last().innerText(), model === 'separate' ? /C1 第3版/ : /D2 第2版/);
      await page.locator('[data-case=incident]').click();
      await change(cards.first());
      assert.match(await page.locator('#view').innerText(), /C2　第1版/);
      await cards.first().getByText('変更前の判断を見る').click();
      assert.match(await cards.first().innerText(), /運用責任者（人間）.*記録者　運用エージェント/s);
      await cards.first().getByText('判断時の前提・見送り理由').last().click();
      assert.match(await cards.first().innerText(), /C2 第1版/);
      assert.match(await cards.first().innerText(), /運用エージェント（AI）.*復旧方針 第2版.*委譲範囲外/s);
      await fits();
      await page.locator('[data-case=fact]').click();
      assert.equal(await cards.count(), 0);
      assert.equal(await page.locator('#view button').count(), 0);
      assert.match(await finding.innerText(), /UTF-8/);
      await page.locator('[data-case=design]').click();
      await page.locator('#reset').click();
      assert.equal(await page.getByText('変更前の判断を見る').count(), 0);
      await page.locator('[data-case=incident]').click();
      assert.equal(await page.getByText('変更前の判断を見る').count(), 1);
      assert.deepEqual(errors, []);
      console.log(width, model, 'passed');
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
