// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { generateSecretKey, getPublicKey, nip19 } from 'nostr-tools';
import { npubOf, shortNpub } from './npub';

describe('npub display', () => {
  const pubkey = getPublicKey(generateSecretKey());
  const npub = nip19.npubEncode(pubkey);

  it('encodes the public key, never anything else', () => {
    expect(npubOf(pubkey)).toBe(npub);
    expect(nip19.decode(npubOf(pubkey))).toEqual({ type: 'npub', data: pubkey });
  });

  it('keeps a recognizable beginning and end', () => {
    const short = shortNpub(pubkey);
    expect(short).toBe(`${npub.slice(0, 10)}…${npub.slice(-5)}`);
    expect(short.startsWith('npub1')).toBe(true);
    expect(short.length).toBeLessThan(20);
  });

  it('tells two different keys apart', () => {
    expect(shortNpub(getPublicKey(generateSecretKey()))).not.toBe(shortNpub(pubkey));
  });

  it('does not throw for a value that is not a key', () => {
    expect(npubOf('not-a-key')).toBe('not-a-key');
    expect(shortNpub('not-a-key')).toBe('not-a-key');
  });
});
