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
    // A personal rewrite must survive navigation without changing the comparison or retest prompt.
    await open('layout', 'D1');
    const first = table.locator('.option-overview').first();
    assert.equal(await record.locator('.decision-reason h3').innerText(), '判断の要約');
    assert.equal(await first.locator('.option-note-pen').innerText(), '');
    assert.equal(await first.locator('button').count(), 1);
    await table.getByRole('button', {name: '分割の詳細を見る'}).click();
    const supplement = page.locator('.option-supplement[open]');
    assert.match(await supplement.innerText(), /読み順|読む順序/);
    await supplement.locator('h2').click();
    assert.ok(await supplement.isVisible());
    await page.mouse.click(2, 2);
    await supplement.waitFor({state: 'hidden'});
    await table.getByRole('button', {name: '分割の詳細を見る'}).click();
    await page.keyboard.press('Escape');
    await supplement.waitFor({state: 'hidden'});
    await table.getByRole('button', {name: 'グラフの詳細を見る'}).click();
    const image = supplement.locator('.option-image img');
    await image.evaluate(img => img.decode());
    assert.ok(await image.evaluate(img => img.naturalWidth > img.width && img.height <= innerHeight * .56 + 1));
    await image.click();
    assert.ok(await image.evaluate(img => img.naturalWidth === img.width));
    await supplement.getByText('全体に戻す').click();
    assert.ok(await image.evaluate(img => img.width < img.naturalWidth));
    const box = await supplement.locator('h2').boundingBox();
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(2, 2);
    await page.mouse.up();
    assert.ok(await supplement.isVisible());
    await supplement.getByRole('button', {name: '閉じる'}).click();
    await supplement.waitFor({state: 'hidden'});
    const original = '結論から根拠までを一つの文書で読みます。';
    const note = '自分用・試験中のメモ';
    const modal = page.locator('.option-note-editor[open]');
    await first.locator('.option-note-pen').click();
    assert.equal(await modal.locator('textarea').inputValue(), original);
    await modal.locator('textarea').fill(note);
    await page.mouse.click(2, 2);
    await modal.waitFor({state: 'hidden'});
    assert.ok(!(await table.innerText()).includes(note));
    await first.locator('.option-note-pen').click();
    assert.equal(await modal.locator('textarea').inputValue(), note);
    await modal.getByText('このブラウザに保存').click();
    await page.reload();
    await first.getByText(note).waitFor();
    await table.locator('thead button').first().click();
    await record.locator('.option-detail summary').click();
    const request = await record.locator('.option-detail textarea').inputValue();
    assert.ok(request.includes(original) && !request.includes(note));
    await open('layout', 'D2');
    assert.ok(!(await table.innerText()).includes(note));
    await open('layout', 'D1');
    await first.locator('.option-note-pen').click();
    await modal.getByText('元の概要に戻す').click();
    await first.getByText(original).waitFor();
    await open('layout', 'D3', 'A');
    await first.locator('.option-note-pen').click();
    assert.equal(await record.locator('.decision-reason h3').innerText(), '検討の要約');
    assert.equal(await modal.locator('textarea').inputValue(), '');
    await modal.locator('textarea').fill(note);
    await page.mouse.click(2, 2);
    await modal.waitFor({state: 'hidden'});
    assert.ok(!(await table.innerText()).includes(note));
    await first.locator('.option-note-pen').click();
    assert.equal(await modal.locator('textarea').inputValue(), note);
    await modal.getByText('このブラウザに保存').click();
    await first.locator('.option-note-pen').click();
    await modal.getByText('メモを削除').click();
    assert.ok(!(await table.innerText()).includes(note));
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
    await table.locator('tbody tr:not(.option-overviews)').first().locator('button').last().click();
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
