// Run against the temporary review-demo.mjs --follow-up server.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = new URL(process.argv[2]);
assert.equal(origin.hostname, '127.0.0.1');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 960 }, locale: 'ja-JP' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const record = page.locator('.decision-record');
    const table = record.locator('table');
    async function open(investigation, node, trial = 'B') {
      await page.goto(origin + '?' + new URLSearchParams({ project: 'demo', investigation, node, trial }));
      await table.waitFor();
      await record.locator('.rationale-tools').waitFor({ state: 'attached' });
      assert.equal(await record.evaluate(e => e.scrollWidth <= e.clientWidth + 1), true);
      if (process.env.VG_CAPTURE) {
        await record.screenshot({ path: process.env.VG_CAPTURE + '/' + investigation + node + trial + width + '.png' });
      }
    }
    for (const [id, name] of [['D1', '文書'], ['D2', '分割']]) {
      await open('layout', id);
      assert.equal(await table.locator('th:has([data-status=selected])').innerText().then(t => t.split('\n')[0]), name);
      assert.equal(await table.locator('thead button').count(), 3);
      assert.ok(await record.locator('.option-scroll').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.equal(await record.locator('.decision-diff').count(), 0);
      await table.locator('thead button').last().click();
      assert.equal(await table.locator('[data-status=selected]').count(), 1);
      assert.match(await record.locator('.option-detail').innerText(), /グラフ/);
    }
    await open('layout', 'D3', 'A');
    assert.equal(await table.locator('[data-status=selected]').count(), 0);
    assert.match(await record.innerText(), /未決定/);
    await table.locator('tbody tr').last().locator('button').last().click();
    await record.locator('.option-detail summary').click();
    const text = await record.locator('.option-detail textarea').inputValue();
    for (const token of ['D3', '分割', '反証に気づけるか', '追試', 'C1']) assert.ok(text.includes(token));
    await record.locator('.agent-request-open').click();
    const editor = record.locator('.agent-request-form textarea');
    assert.equal(await editor.inputValue(), text);
    const amended = text + '\n参加者ごとに順序を変えてください。';
    await editor.fill(amended);
    const missed = table.locator('tbody tr').last().locator('button');
    await missed.first().click();
    assert.match(await editor.inputValue(), /document · 文書/);
    assert.doesNotMatch(await editor.inputValue(), /参加者ごとに/);
    await missed.last().click();
    assert.equal(await editor.inputValue(), amended);
    await table.locator('tbody tr').first().locator('button').last().click();
    assert.doesNotMatch(await editor.inputValue(), /参加者ごとに/);
    await missed.last().click();
    assert.equal(await editor.inputValue(), amended);
    await open('layout', 'D4');
    await record.locator('.decision-diff summary').click();
    assert.match(await record.locator('.decision-diff').innerText(), /反証に気づけるか/);
    await table.locator('tbody tr').last().locator('button').first().click();
    await record.locator('.option-detail button').first().click();
    assert.match(await record.locator('section details[open]').innerText(), /E3/);
    await open('recovery', 'D2');
    await record.locator('.rationale-tools > summary').click();
    await record.getByRole('checkbox', { name: /前回の記録/ }).check();
    await record.getByRole('button', { name: /Markdown/ }).click();
    const markdown = await record.locator('.rationale-preview textarea').inputValue();
    for (const token of ['決済の完了率', '接続待ち', '見送り', '採用', '因果', 'D1', '運用エージェント', '運用責任者', '第2版', 'A1 · 完了 · 再試行を3回から1回に減らした', '実行記録はありません']) assert.ok(markdown.includes(token), token);
    await page.reload();
    await table.waitFor();
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width, 'comparison passed');
  }
} finally {
  await browser.close();
}
