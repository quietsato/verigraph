import { describe, expect, it } from 'vitest';
import { herdrAppOf } from '../herdrRaise.ts';

describe('herdrAppOf', () => {
  it('finds the terminal app a herdr client was attached in', () => {
    const ps = [
      '  100     1 /Applications/Example Term.app/Contents/MacOS/term',
      '  101   100 /usr/bin/login',
      '  102   101 -/bin/zsh',
      '  103   102 herdr',
      '  104   103 /opt/homebrew/bin/herdr',
      '  200     1 /Applications/Other.app/Contents/MacOS/other',
    ].join('\n');
    expect(herdrAppOf(ps)).toBe('/Applications/Example Term.app');
  });

  it('finds an app that is itself herdr, and nothing when herdr runs outside any app', () => {
    expect(herdrAppOf('  300     1 /Applications/Herdr.app/Contents/MacOS/Herdr')).toBe('/Applications/Herdr.app');
    expect(herdrAppOf('  400     1 /usr/sbin/sshd\n  401   400 herdr')).toBeUndefined();
    expect(herdrAppOf('')).toBeUndefined();
  });
});
