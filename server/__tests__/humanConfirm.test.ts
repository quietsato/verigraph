import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { CONFIRM_TTL_MS, createHumanConfirm } from '../humanConfirm.ts';
import { MAX_FAILURES_PER_WINDOW } from '../herdrScreen.ts';

it('confirms the user by a password they chose, for a short while, and survives a restart', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'vg-confirm-')), 'human-confirm.json');
  let at = 1_000_000;
  const confirm = createHumanConfirm({ file, now: () => at });
  expect(confirm.isSet()).toBe(false);
  expect(confirm.verify(confirm.issue())).toBe(false);
  expect(confirm.setPassword('short')).toEqual({ ok: false, reason: 'weak' });
  expect(confirm.setPassword('example-passphrase')).toEqual({ ok: true });
  expect(readFileSync(file, 'utf8')).not.toContain('example-passphrase');

  expect(confirm.check('wrong-guess').ok).toBe(false);
  expect(confirm.check('example-passphrase').ok).toBe(true);
  const token = confirm.issue();
  expect(confirm.verify(token)).toBe(true);
  expect(confirm.verify(`${token}x`)).toBe(false);

  // The same file after a restart knows the password and honours the token.
  const again = createHumanConfirm({ file, now: () => at });
  expect(again.isSet()).toBe(true);
  expect(again.verify(token)).toBe(true);
  at += CONFIRM_TTL_MS + 1;
  expect(again.verify(token)).toBe(false);

  // Replacing the password needs the current one, and ends earlier confirmations.
  const fresh = again.issue();
  expect(again.setPassword('another-passphrase', 'wrong-guess')).toMatchObject({ ok: false, reason: 'wrong' });
  expect(again.setPassword('another-passphrase', 'example-passphrase')).toEqual({ ok: true });
  expect(again.verify(fresh)).toBe(false);
});

it('stops answering after too many wrong passwords in a minute', () => {
  const confirm = createHumanConfirm({ now: () => 0 });
  confirm.setPassword('example-passphrase');
  for (let i = 0; i < MAX_FAILURES_PER_WINDOW; i += 1) expect(confirm.check('wrong-guess')).toEqual({ ok: false });
  expect(confirm.check('example-passphrase')).toMatchObject({ ok: false, retryAfterSec: 60 });
});
