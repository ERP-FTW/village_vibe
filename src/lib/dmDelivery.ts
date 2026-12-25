import type { NostrEvent, NostrFilter, NostrSigner } from '@nostrify/nostrify';
import { inboxRelaysFrom, supportsNip17, wrapDirectMessage, type Rumor } from '@/lib/nip17';

/** The relay operations delivery needs (the app's relay pool satisfies this). */
export interface DeliveryRelays {
  query(filters: NostrFilter[], opts?: { signal?: AbortSignal; relays?: string[] }): Promise<NostrEvent[]>;
  event(event: NostrEvent, opts?: { signal?: AbortSignal; relays?: string[] }): Promise<void>;
}

/** Where someone receives NIP-17 messages, as far as a lookup could tell. */
export type InboxLookup =
  | { status: 'found'; relays: string[] }
  /** The lookup worked and the person advertises no inbox relays: use the app's relays. */
  | { status: 'none' }
  /** The lookup itself failed: we don't know where to deliver, so nothing is sent. */
  | { status: 'failed'; error: string };

export type PartOutcome =
  | { status: 'pending' }
  | { status: 'delivered'; via: 'inbox' | 'app-relays' }
  /** `reason` is set when nothing was attempted, and says why: it is not a relay's refusal. */
  | { status: 'failed'; error: string; reason?: 'no-inbox' | 'lookup-failed' };

/**
 * How a message may be delivered. Unset, a delivery uses whatever works: NIP-04 for a signer
 * without NIP-44, and the app's relays for someone who advertises no inbox.
 *
 * `nip17-inbox` is for text that must not be downgraded: it is sent only as NIP-17 gift
 * wraps, and each copy only to the relays its reader advertises in kind 10050. Where that
 * is not possible nothing is sent, and the outcome says which part is missing.
 */
export type DeliveryPolicy = 'nip17-inbox';

/** Thrown instead of preparing a message the policy does not allow to be sent this way. */
export class PrivateDeliveryUnavailableError extends Error {
  constructor() {
    super('Your login method cannot send NIP-17 private messages (it has no NIP-44 encryption), so nothing was sent.');
    this.name = 'PrivateDeliveryUnavailableError';
  }
}

/** A signed message, kept (in memory only) so a retry re-sends exactly the same events. */
export type PreparedMessage =
  | { protocol: 'nip17'; sender: string; recipient: string; rumor: Rumor; recipientWrap: NostrEvent; senderWrap: NostrEvent }
  | { protocol: 'nip04'; sender: string; recipient: string; text: string; event: NostrEvent };

export interface MessageDelivery {
  prepared: PreparedMessage;
  /** Delivery to the recipient. */
  recipient: PartOutcome;
  /** NIP-17 only: the copy in the sender's own inbox that keeps their history (null for NIP-04). */
  senderCopy: PartOutcome | null;
  /** Kept with the delivery, so every retry (from anywhere) follows the same rule. */
  policy?: DeliveryPolicy;
}

const PUBLISH_TIMEOUT_MS = 6000;

export function messageIdOf(prepared: PreparedMessage): string {
  return prepared.protocol === 'nip17' ? prepared.rumor.id : prepared.event.id;
}

export function messageTextOf(prepared: PreparedMessage): string {
  return prepared.protocol === 'nip17' ? prepared.rumor.content : prepared.text;
}

export function messageTimeOf(prepared: PreparedMessage): number {
  return prepared.protocol === 'nip17' ? prepared.rumor.created_at : prepared.event.created_at;
}

export function isDeliveryComplete(delivery: MessageDelivery): boolean {
  return delivery.recipient.status === 'delivered' && (delivery.senderCopy === null || delivery.senderCopy.status === 'delivered');
}

/** Why a publish failed, in the first relay's own words rather than the wrapper's. */
export function describeError(error: unknown): string {
  // Promise.any's AggregateError (from publishing to several relays)
  if (error && typeof error === 'object' && 'errors' in error && Array.isArray(error.errors)) {
    return describeError(error.errors[0] ?? 'every relay rejected it');
  }
  // A relay connection reports the publish timeout as a plain abort ("The signal has been
  // aborted"). The only signal a delivery passes is that timeout, so both mean the same.
  if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'timed out';
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

/**
 * Successful lookups per relay pool, reused briefly so a batch (e.g. invitations, which all
 * need the organizer's inbox) costs one request. Failed lookups are not kept, so a retry
 * looks again.
 */
interface CachedLookup { at: number; lookup: Promise<InboxLookup>; none?: boolean }
const lookupCache = new WeakMap<DeliveryRelays, Map<string, CachedLookup>>();
const LOOKUP_TTL_MS = 2 * 60 * 1000;

/**
 * Inbox lookups for `pubkeys`: cached or in-flight ones are reused and the rest are looked
 * up together in one request.
 *
 * With `recheckNone`, a remembered "advertises no inbox" is not taken as current and is
 * looked up again: someone who had no inbox a minute ago may have set one up since.
 */
export async function lookupInboxesCached(
  nostr: DeliveryRelays, pubkeys: string[], opts: { recheckNone?: boolean } = {},
): Promise<Map<string, InboxLookup>> {
  let cache = lookupCache.get(nostr);
  if (!cache) lookupCache.set(nostr, cache = new Map());
  const now = Date.now();
  const missing = [...new Set(pubkeys)].filter(pubkey => {
    const entry = cache!.get(pubkey);
    return !entry || now - entry.at > LOOKUP_TTL_MS || (opts.recheckNone && entry.none);
  });
  if (missing.length) {
    const batch = lookupInboxes(nostr, missing);
    for (const pubkey of missing) {
      const lookup = batch.then(results => results.get(pubkey)!);
      const entry: CachedLookup = { at: now, lookup };
      cache.set(pubkey, entry);
      void lookup.then(result => {
        entry.none = result.status === 'none';
        // Don't keep failures: the next attempt should look again
        if (result.status === 'failed' && cache!.get(pubkey)?.lookup === lookup) cache!.delete(pubkey);
      });
    }
  }
  return new Map(await Promise.all(pubkeys.map(async (pubkey): Promise<[string, InboxLookup]> => [pubkey, await cache!.get(pubkey)!.lookup])));
}

/** Drop what is remembered about someone's inbox, e.g. after they published a new inbox list. */
export function forgetInboxLookup(nostr: DeliveryRelays, pubkey: string): void {
  lookupCache.get(nostr)?.delete(pubkey);
}

/** Looks up NIP-17 inbox relays (kind 10050), telling "none advertised" apart from "lookup failed". */
export async function lookupInboxes(nostr: DeliveryRelays, pubkeys: string[], signal?: AbortSignal): Promise<Map<string, InboxLookup>> {
  try {
    // The pool applies its own timeout and rejects only if no relay answered.
    const lists = await nostr.query([{ kinds: [10050], authors: pubkeys, limit: pubkeys.length }], { signal });
    const inboxes = inboxRelaysFrom(lists);
    return new Map(pubkeys.map((pubkey): [string, InboxLookup] => {
      const relays = inboxes.get(pubkey) ?? [];
      return [pubkey, relays.length ? { status: 'found', relays } : { status: 'none' }];
    }));
  } catch (error) {
    signal?.throwIfAborted();
    const failure: InboxLookup = { status: 'failed', error: describeError(error) };
    return new Map(pubkeys.map(pubkey => [pubkey, failure]));
  }
}

/**
 * Encrypts and signs a message: NIP-17 gift wraps with a NIP-44 signer, otherwise NIP-04.
 * Under the `nip17-inbox` policy there is no "otherwise": it throws and nothing is prepared.
 */
export async function prepareDirectMessage(
  signer: NostrSigner, sender: string, recipient: string, text: string, policy?: DeliveryPolicy,
): Promise<PreparedMessage> {
  if (supportsNip17(signer)) {
    const { rumor, recipientWrap, senderWrap } = await wrapDirectMessage(signer, sender, recipient, text);
    return { protocol: 'nip17', sender, recipient, rumor, recipientWrap, senderWrap };
  }
  if (policy === 'nip17-inbox') throw new PrivateDeliveryUnavailableError();
  if (!signer.nip04) throw new Error('Your signer does not support encrypted messages.');
  const content = await signer.nip04.encrypt(recipient, text);
  // Same convention as useNostrPublish: on https, name the client
  const client = typeof location !== 'undefined' && location.protocol === 'https:' ? [['client', location.hostname]] : [];
  const event = await signer.signEvent({ kind: 4, content, tags: [['p', recipient], ...client], created_at: Math.floor(Date.now() / 1000) });
  return { protocol: 'nip04', sender, recipient, text, event };
}

export function newDelivery(prepared: PreparedMessage, policy?: DeliveryPolicy): MessageDelivery {
  return {
    prepared,
    recipient: { status: 'pending' },
    senderCopy: prepared.protocol === 'nip17' ? { status: 'pending' } : null,
    ...(policy ? { policy } : {}),
  };
}

/**
 * Attempts the parts of a delivery that haven't succeeded yet, re-sending the same signed
 * events. A part that was delivered is never sent again. The sender's copy is only stored
 * once the recipient has the message, so history never shows a message they didn't get.
 */
export async function deliverMissing(nostr: DeliveryRelays, delivery: MessageDelivery): Promise<MessageDelivery> {
  const { prepared } = delivery;
  const strict = delivery.policy === 'nip17-inbox';

  if (prepared.protocol === 'nip04') {
    if (delivery.recipient.status === 'delivered') return delivery;
    // prepareDirectMessage never builds this; whatever did, the policy does not send it as NIP-04.
    if (strict) return { ...delivery, recipient: { status: 'failed', error: 'this message may only be sent as a NIP-17 private message' } };
    try {
      await nostr.event(prepared.event, { signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS) });
      return { ...delivery, recipient: { status: 'delivered', via: 'app-relays' } };
    } catch (error) {
      return { ...delivery, recipient: { status: 'failed', error: describeError(error) } };
    }
  }

  const send = async (wrap: NostrEvent, inbox: InboxLookup, whose: 'their' | 'your'): Promise<PartOutcome> => {
    if (inbox.status === 'failed') {
      // Ordinary messages keep the wording they always had.
      const owner = strict ? whose : 'their';
      return { status: 'failed', reason: 'lookup-failed', error: `couldn't look up ${owner} inbox relays (${inbox.error}), so nothing was sent` };
    }
    if (strict && inbox.status === 'none') {
      // No advertised inbox, and the policy rules out the app's relays as a stand-in.
      return {
        status: 'failed', reason: 'no-inbox',
        error: whose === 'their'
          ? 'they have not set up a private inbox (NIP-17), so nothing was sent'
          : 'you have not set up a private inbox (NIP-17) to keep it in',
      };
    }
    try {
      await nostr.event(wrap, {
        signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
        ...(inbox.status === 'found' ? { relays: inbox.relays } : {}),
      });
      return { status: 'delivered', via: inbox.status === 'found' ? 'inbox' : 'app-relays' };
    } catch (error) {
      return { status: 'failed', error: describeError(error) };
    }
  };

  // Look up everyone this attempt may deliver to in one request (reusing recent lookups)
  const needRecipient = delivery.recipient.status !== 'delivered';
  const needCopy = !!delivery.senderCopy && delivery.senderCopy.status !== 'delivered';
  const inboxes = await lookupInboxesCached(nostr, [
    ...(needRecipient ? [prepared.recipient] : []),
    ...(needCopy ? [prepared.sender] : []),
  ], { recheckNone: strict });

  let next = delivery;
  if (needRecipient) {
    next = { ...next, recipient: await send(prepared.recipientWrap, inboxes.get(prepared.recipient)!, 'their') };
    if (next.recipient.status !== 'delivered') return next;
  }
  if (needCopy) {
    next = { ...next, senderCopy: await send(prepared.senderWrap, inboxes.get(prepared.sender)!, 'your') };
  }
  return next;
}

/** Per-invitee outcome of a batch of invitations. */
export function summarizeDeliveries(deliveries: MessageDelivery[]) {
  return {
    total: deliveries.length,
    delivered: deliveries.filter(d => d.recipient.status === 'delivered'),
    undelivered: deliveries.filter(d => d.recipient.status !== 'delivered'),
    copiesMissing: deliveries.filter(d => d.recipient.status === 'delivered' && d.senderCopy !== null && d.senderCopy.status !== 'delivered'),
  };
}

/** What happened to a message sent this session, with the matching recovery action. */
export function deliveryStatusText(delivery: MessageDelivery): { text: string; action?: string } {
  const { recipient, senderCopy } = delivery;
  if (recipient.status === 'pending') return { text: 'Sending…' };
  if (recipient.status === 'failed') return { text: `Not delivered: ${recipient.error}.`, action: 'Retry' };
  if (senderCopy?.status === 'failed') {
    return {
      text: `Delivered, but your own copy wasn't saved (${senderCopy.error}), so it won't appear on your other devices.`,
      action: 'Save my copy',
    };
  }
  if (senderCopy?.status === 'pending') return { text: 'Delivered. Saving your copy…' };
  return { text: 'Delivered' };
}
