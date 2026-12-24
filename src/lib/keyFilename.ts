import { npubOf } from './npub';

/** Longest name kept in a key file's name, in characters. */
const MAX_NAME_LENGTH = 40;

/**
 * The file name for a downloaded key backup: `Village-Vibe-Eric.txt` for someone who
 * entered the name Eric.
 *
 * The name is trimmed and shortened. Letters and digits of any script are kept; everything
 * else (path separators, dots, control characters, punctuation, emoji) becomes a single
 * hyphen, so the result is always one plain file name. When no usable name is left, the
 * last characters of the account's *public* key (its npub) take its place. Nothing from
 * the secret key is ever part of the name.
 */
export function keyBackupFilename(name: string | undefined, pubkey: string): string {
  const cleaned = (name ?? '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/^[-\p{M}]+|-+$/gu, '');
  const bounded = [...cleaned].slice(0, MAX_NAME_LENGTH).join('').replace(/-+$/, '');
  return `Village-Vibe-${bounded || npubOf(pubkey).slice(-8)}.txt`;
}
