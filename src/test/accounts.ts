import { NLogin, type NLoginType } from '@nostrify/react/login';
import { finalizeEvent, generateSecretKey, getPublicKey, nip19, type EventTemplate } from 'nostr-tools';
import type { NostrEvent } from '@nostrify/nostrify';

/** A throwaway account that exists only in this test process. Its secret is never printed. */
export interface TestAccount {
  pubkey: string;
  npub: string;
  nsec: string;
  sign: (template: EventTemplate) => NostrEvent;
}

export function createTestAccount(): TestAccount {
  const secretKey = generateSecretKey();
  const pubkey = getPublicKey(secretKey);
  return {
    pubkey,
    npub: nip19.npubEncode(pubkey),
    nsec: nip19.nsecEncode(secretKey),
    sign: template => finalizeEvent(template, secretKey),
  };
}

/** Save logins the way the login provider stores them. The first one is the active account. */
export function saveLogins(storageKey: string, accounts: TestAccount[]): void {
  localStorage.setItem(storageKey, JSON.stringify(accounts.map(account => NLogin.fromNsec(account.nsec))));
}

/** The login ids in storage, in order. The first one is the active account. */
export function savedLoginIds(storageKey: string): string[] {
  const stored = localStorage.getItem(storageKey);
  return stored ? (JSON.parse(stored) as NLoginType[]).map(login => login.id) : [];
}
