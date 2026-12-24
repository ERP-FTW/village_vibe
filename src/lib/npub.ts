import { nip19 } from 'nostr-tools';

/** The npub of a public key, or the raw value if it is not a valid key. */
export function npubOf(pubkey: string): string {
  try {
    return nip19.npubEncode(pubkey);
  } catch {
    return pubkey;
  }
}

/**
 * A short form of an npub that keeps both ends (`npub1abcde…vwxyz`), so two accounts with
 * the same display name can be told apart at a glance. For display only: it is not unique.
 */
export function shortNpub(pubkey: string): string {
  const npub = npubOf(pubkey);
  return npub.length > 16 ? `${npub.slice(0, 10)}…${npub.slice(-5)}` : npub;
}
