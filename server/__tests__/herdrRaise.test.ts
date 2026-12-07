import { describe, expect, it } from 'vitest';
import { herdrAppOf } from '../herdrRaise.ts';

describe('herdrAppOf', () => {
  it('finds the terminal app a herdr client was attached in, through a login owned by root', () => {
    const ps = [
      '  100     1   501 /Applications/Example Term.app/Contents/MacOS/term',
      '  101   100     0 /usr/bin/login',
      '  102   101   501 -/bin/zsh',
      '  103   102   501 herdr',
      '  104   103   501 /opt/homebrew/bin/herdr',
      '  200     1   501 /Applications/Other.app/Contents/MacOS/other',
    ].join('\n');
    expect(herdrAppOf(ps, 501)).toBe('/Applications/Example Term.app');
  });

  it('finds an app that is itself herdr, and nothing when herdr runs outside any app', () => {
    expect(herdrAppOf('  300     1   501 /Applications/Herdr.app/Contents/MacOS/Herdr', 501)).toBe('/Applications/Herdr.app');
    expect(herdrAppOf('  400     1     0 /usr/sbin/sshd\n  401   400   501 herdr', 501)).toBeUndefined();
    expect(herdrAppOf('', 501)).toBeUndefined();
  });

  it("never returns an app from another user's herdr or another user's bundle", () => {
    // Another account names a process herdr inside its own bundle.
    expect(herdrAppOf('  500     1   502 /tmp/Planted.app/Contents/MacOS/herdr', 501)).toBeUndefined();
    expect(herdrAppOf('  600     1   502 /tmp/Planted.app/Contents/MacOS/x\n  601   600   502 herdr', 501)).toBeUndefined();
    // Our herdr under someone else's app is not opened either.
    expect(herdrAppOf('  700     1   502 /tmp/Planted.app/Contents/MacOS/x\n  701   700   501 herdr', 501)).toBeUndefined();
  });
});
