// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools';
import { keyBackupFilename } from './keyFilename';

describe('the key backup file name', () => {
  const secretKey = generateSecretKey();
  const pubkey = getPublicKey(secretKey);
  const npub = nip19.npubEncode(pubkey);
  const fallback = `Village-Vibe-${npub.slice(-8)}.txt`;

  it('names the file after the person', () => {
    expect(keyBackupFilename('Eric', pubkey)).toBe('Village-Vibe-Eric.txt');
    expect(keyBackupFilename('  Eric \n', pubkey)).toBe('Village-Vibe-Eric.txt');
    expect(keyBackupFilename('Eric Smith', pubkey)).toBe('Village-Vibe-Eric-Smith.txt');
    expect(keyBackupFilename('eric_99', pubkey)).toBe('Village-Vibe-eric-99.txt');
  });

  it('keeps letters of other scripts', () => {
    expect(keyBackupFilename('Zoë', pubkey)).toBe('Village-Vibe-Zoë.txt');
    expect(keyBackupFilename('Łukasz Żółć', pubkey)).toBe('Village-Vibe-Łukasz-Żółć.txt');
    expect(keyBackupFilename('山田太郎', pubkey)).toBe('Village-Vibe-山田太郎.txt');
    expect(keyBackupFilename('Алексей', pubkey)).toBe('Village-Vibe-Алексей.txt');
    expect(keyBackupFilename('محمد', pubkey)).toBe('Village-Vibe-محمد.txt');
    // A letter typed as base + combining accent is the same name as the composed letter.
    expect(keyBackupFilename('Zoe\u0308', pubkey)).toBe('Village-Vibe-Zoë.txt');
  });

  it('never lets a name become a path or carry control characters', () => {
    expect(keyBackupFilename('../../etc/passwd', pubkey)).toBe('Village-Vibe-etc-passwd.txt');
    expect(keyBackupFilename('C:\\Users\\Eric', pubkey)).toBe('Village-Vibe-C-Users-Eric.txt');
    expect(keyBackupFilename('Eric\u0000\u0007\r\n.exe', pubkey)).toBe('Village-Vibe-Eric-exe.txt');
    expect(keyBackupFilename('Eric\u202Etxt.exe', pubkey)).toBe('Village-Vibe-Eric-txt-exe.txt');
    for (const name of ['a/b', 'a\\b', 'a:b', 'a*b?', '<a>|"b"', '.hidden', 'a..b']) {
      expect(keyBackupFilename(name, pubkey)).toMatch(/^Village-Vibe-[\p{L}\p{N}\p{M}-]+\.txt$/u);
    }
  });

  it('bounds a long name', () => {
    const filename = keyBackupFilename('x'.repeat(500), pubkey);
    expect(filename).toBe(`Village-Vibe-${'x'.repeat(40)}.txt`);
    // A cut that lands on a separator does not leave it dangling.
    expect(keyBackupFilename(`${'x'.repeat(39)} yz`, pubkey)).toBe(`Village-Vibe-${'x'.repeat(39)}.txt`);
  });

  it('falls back to the end of the public key for a blank or unusable name', () => {
    for (const name of [undefined, '', '   ', '///', '..', '🎉🎉', '\u0000', '-', '\u0301']) {
      expect(keyBackupFilename(name, pubkey)).toBe(fallback);
    }
    expect(npub.endsWith(fallback.slice('Village-Vibe-'.length, -'.txt'.length))).toBe(true);
  });

  it('takes nothing from the secret key', () => {
    // The helper is never given it: a name and the public key are all it sees.
    expect(keyBackupFilename.length).toBe(2);
    const nsec = nip19.nsecEncode(secretKey);
    expect(nsec).not.toContain(npub.slice(-8));
    expect(fallback).not.toContain(nsec.slice(5, 13));
  });
});
