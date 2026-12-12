// Run after npm run build. Drive a fresh instance only, never a running user's investigation.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

const browser = await chromium.launch({ channel: 'chrome' });
const demo = spawn(process.execPath, ['scripts/review-demo.mjs'], { stdio: ['pipe', 'pipe', 'inherit'] });
const exit = new Promise(resolve => demo.once('close', resolve));
const lines = createInterface({ input: demo.stdout });
try {
  const urls = [];
  for await (const line of lines) {
    if (/^(原因究明|設計選択) http:/.test(line)) urls.push(line.split(' ').at(-1));
    if (urls.length === 2) break;
  }
  assert.equal(urls.length, 2);
  const [incident, layout] = urls;
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(5000);
    const button = name => page.getByRole('button', { name, exact: true });
    await page.goto(layout);
    await button('設定').click();
    await button('ダーク').click();
    await button('English').click();
    assert.equal(await button('Dark').getAttribute('aria-pressed'), 'true');
    await button('日本語').click();
    await button('ライト').click();
    await button('設定を閉じる').click();
    await page.getByRole('button', { name: /調査を検索/ }).click();
    await page.getByRole('combobox', { name: /タイトル/ }).fill('グラフを常に');
    await page.getByRole('option').first().waitFor();
    await page.keyboard.press('Escape');
    await button('エージェントに依頼').click();
    await page.getByRole('textbox', { name: 'エージェントにしてほしいこと' }).fill('E1 の順序を確認');
    assert(await button('下書きに追加').isEnabled());
    await page.reload();
    await page.getByRole('button', { name: /クリックでサイドバー/ }).click();
    await button('新規調査').click();
    await page.getByRole('menuitem', { name: 'Demo' }).click();
    await page.getByRole('textbox', { name: '新規調査' }).fill('表示確認 ' + width);
    await button('調査を開始').click();
    await page.waitForURL(u => u.searchParams.has('investigation') && u.searchParams.get('investigation') !== 'layout');
    await page.close();
    console.log('Appearance, search, request and launch forms', width);
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  page.setDefaultTimeout(6000);
  const rationale = page.locator('.rationale[open]');
  const preview = rationale.locator('textarea');
  const button = name => rationale.getByRole('button', { name, exact: true });
  await page.goto(incident);
  await rationale.waitFor();
  assert(await rationale.locator('.rationale-ground').count() > 0);
  const settings = page.locator('.app-header button[aria-label="設定"]');
  await settings.click();
  const metrics = page.locator('.trial-settings [role=switch]');
  assert(!await metrics.isChecked());
  await metrics.check();
  await page.keyboard.press('Escape');
  const tabs = page.locator('.layout-trial [role=tab]');
  assert.deepEqual(await tabs.allTextContents(), ['グラフ', '分割', '文書']);
  await tabs.nth(0).focus();
  await page.keyboard.press('ArrowRight');
  await tabs.nth(2).click();
  await page.getByRole('button', { name: 'グラフを見る', exact: true }).click();
  await page.getByRole('button', { name: '文書に戻る' }).click();
  await settings.click();
  await page.locator('.trial-settings summary').click();
  const current = page.locator('.trial-settings tr[aria-current=true]');
  assert.match(await current.innerText(), /0回.*1回.*2回.*1回/);
  await metrics.uncheck();
  await page.keyboard.press('Escape');
  await page.goto(layout);
  await rationale.getByText(/完了条件/).waitFor();
  await rationale.locator('.rationale-ground').filter({ hasText: '初回は' }).locator('summary').click();
  await rationale.getByText('架空の比較試験・初回').waitFor();
  await button('説明用 Markdown を作成').click();
  const raw = await preview.inputValue();
  assert.match(raw, /分割で反証の見落としが減るなら/);
  await preview.fill('共有用の文章');
  demo.stdin.write('\n');
  await rationale.getByText(/編集中に調査が更新/).waitFor();
  await rationale.locator('.rationale-changes [data-node-id="E3"]').first().waitFor();
  await rationale.getByText(/二度読んだ影響/).first().waitFor();
  const changes = await rationale.locator('.rationale-changes').innerText();
  for (const id of ['E1', 'E2', 'E3']) assert(changes.includes(id), changes);
  assert(!changes.includes('E4'));
  assert.equal(await preview.inputValue(), '共有用の文章');
  await button('コピー').click();
  await rationale.getByText('コピーしました').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '共有用の文章');
  await button('編集を破棄して再作成').click();
  const md = await preview.inputValue();
  for (const text of ['E1 → H2 · 取り下げ済み（反証）', 'E3 → H1 · 反証', '出典の記録はありません。', '架空の操作記録']) assert(md.includes(text), text);
  assert.doesNotMatch(md, /配色|E4|共有用の文章/);
  await button('参照をプレビュー').click();
  assert.match(await preview.inputValue(), /demo\/layout\/C1.*\n[\s\S]*反証 · E3/);
  await rationale.locator('.rationale-ground').filter({hasText:'初回は'}).locator('[data-node-id="H2"]').click();
  await page.waitForURL(/node=H2/);
  await page.goto(layout);
  const action = name => page.getByRole('button', { name, exact: true }).first();
  await action('エージェントに依頼').click();
  await page.getByRole('textbox', { name: 'エージェントにしてほしいこと' }).fill('文書でも追えたか');
  await action('下書きに追加').click();
  await action('1 件をまとめて送信').click();
  await action('1 件をまとめて送信').waitFor({ state: 'hidden' });
  const answer = (id, note) => execFileSync(process.execPath, ['scripts/verigraph-cli.mjs', '--url',
    new URL(layout).origin, '--actor', 'demo-review', '--project', 'demo', '--investigation', 'layout',
    'resolve-agent', '--id', 'C1', '--nodes', id, '--note', note]);
  answer('E2', '参照を開きました。');
  await action('差し戻す').click();
  await page.getByRole('textbox', { name: '回答に足りない点' }).fill('反証の理解を確認');
  await action('差し戻す').click();
  await action('差し戻す').waitFor({ state: 'hidden' });
  answer('E3', '一人が反証を説明できました。');
  await action('決着').click();
  await action('決着').waitFor({ state: 'hidden' });
  await page.reload();
  for (const [note, id] of [['参照を開きました。', 'E2'], ['一人が反証を説明できました。', 'E3']]) {
    await page.locator('.past-request-result').filter({ hasText: note }).locator(`[data-node-id="${id}"]`).first().waitFor({ state: 'attached' });
  }
  console.log('Request, send-back, settlement and persisted answers passed');
  console.log('Incident, sources, changes, edited copy, chat and navigation passed');
} finally {
  demo.kill('SIGTERM');
  await browser.close();
  await exit;
}
