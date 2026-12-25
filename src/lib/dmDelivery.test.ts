// @vitest-environment node
// Signing needs Node's Uint8Array (jsdom's fails @noble/hashes' type check).
import { describe, expect, it } from 'vitest';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { NSecSigner, type NostrEvent, type NostrSigner } from '@nostrify/nostrify';
import {
  describeError,
  deliverMissing, deliveryStatusText, forgetInboxLookup, lookupInboxesCached, newDelivery, prepareDirectMessage,
  PrivateDeliveryUnavailableError, type DeliveryRelays,
} from '@/lib/dmDelivery';
import { unwrapDirectMessage } from '@/lib/nip17';
import { invitationsComplete, retryInvitations, sendInvitations } from '@/lib/invitations';

const senderKey = generateSecretKey();
const sender = getPublicKey(senderKey);
const signer = new NSecSigner(senderKey);
const person = () => getPublicKey(generateSecretKey());

const INBOX = 'wss://inbox.example';
const SENDER_INBOX = 'wss://sender-inbox.example';

interface FakeOptions {
  inboxes?: Record<string, string[]>;
  /** Make the kind 10050 lookup fail, e.g. with a timeout. */
  lookupFails?: () => boolean;
  /** Reject a publish (event, target relays). */
  rejects?: (event: NostrEvent, relays?: string[]) => boolean;
}

/** In-memory relays: records every accepted publish and each lookup. */
function fakeRelays(options: FakeOptions = {}) {
  const published: { event: NostrEvent; relays?: string[] }[] = [];
  let lookups = 0;
  const relays: DeliveryRelays = {
    async query(filters) {
      lookups++;
      if (options.lookupFails?.()) throw new DOMException('Relay query timed out', 'TimeoutError');
      const authors = filters[0].authors ?? [];
      return authors.filter(author => options.inboxes?.[author]).map(author => ({
        id: author, pubkey: author, kind: 10050, created_at: 1, content: '', sig: '',
        tags: options.inboxes![author].map(url => ['relay', url]),
      }));
    },
    async event(event, opts) {
      if (options.rejects?.(event, opts?.relays)) throw new Error('blocked: rate limited');
      published.push({ event, relays: opts?.relays });
    },
  };
  return { relays, published, lookups: () => lookups };
}

describe('direct message delivery', () => {
  it('reports a delivered message whose sender copy failed, and retries only the copy', async () => {
    const recipient = person();
    let senderInboxDown = true;
    const fake = fakeRelays({
      inboxes: { [recipient]: [INBOX], [sender]: [SENDER_INBOX] },
      rejects: (_event, relays) => senderInboxDown && relays?.includes(SENDER_INBOX) === true,
    });
    const prepared = await prepareDirectMessage(signer, sender, recipient, 'hello');
    if (prepared.protocol !== 'nip17') throw new Error('expected NIP-17');

    const first = await deliverMissing(fake.relays, newDelivery(prepared));
    expect(first.recipient).toEqual({ status: 'delivered', via: 'inbox' });
    expect(first.senderCopy).toMatchObject({ status: 'failed', error: 'blocked: rate limited' });
    expect(fake.published.map(p => p.event.id)).toEqual([prepared.recipientWrap.id]);
    expect(fake.published[0].relays).toEqual([INBOX]);

    senderInboxDown = false;
    const retried = await deliverMissing(fake.relays, first);
    expect(retried.senderCopy).toEqual({ status: 'delivered', via: 'inbox' });
    // The recipient was not sent the message again; the same signed copy was stored
    expect(fake.published.map(p => p.event.id)).toEqual([prepared.recipientWrap.id, prepared.senderWrap.id]);
  });

  it('sends nothing when the inbox lookup fails, unlike when no inbox is advertised', async () => {
    const recipient = person();
    let lookupDown = true;
    const fake = fakeRelays({ inboxes: { [recipient]: [INBOX] }, lookupFails: () => lookupDown });
    const prepared = await prepareDirectMessage(signer, sender, recipient, 'hello');
    if (prepared.protocol !== 'nip17') throw new Error('expected NIP-17');

    const failed = await deliverMissing(fake.relays, newDelivery(prepared));
    expect(failed.recipient.status).toBe('failed');
    expect(failed.recipient.status === 'failed' && failed.recipient.error).toMatch(/couldn't look up their inbox relays \(timed out\)/);
    expect(failed.senderCopy).toEqual({ status: 'pending' }); // never stored before the recipient has it
    expect(fake.published).toEqual([]);

    lookupDown = false;
    const retried = await deliverMissing(fake.relays, failed);
    expect(retried.recipient).toEqual({ status: 'delivered', via: 'inbox' });
    expect(fake.published[0]).toEqual({ event: prepared.recipientWrap, relays: [INBOX] });

    // A successful lookup with no advertised inbox falls back to the app's relays
    const noInbox = fakeRelays();
    const fallback = await deliverMissing(noInbox.relays, newDelivery(await prepareDirectMessage(signer, sender, person(), 'hi')));
    expect(fallback.recipient).toEqual({ status: 'delivered', via: 'app-relays' });
    expect(noInbox.published[0].relays).toBeUndefined();
  });

  it('says "timed out" when a relay does not answer the publish in time', async () => {
    // What a relay connection throws when the publish timeout fires
    const silent: DeliveryRelays = {
      query: async () => [],
      event: async () => { throw new DOMException('The signal has been aborted', 'AbortError'); },
    };
    const failed = await deliverMissing(silent, newDelivery(await prepareDirectMessage(signer, sender, person(), 'hi')));
    expect(failed.recipient).toEqual({ status: 'failed', error: 'timed out' });
  });

  it('looks up the recipient and sender inboxes together, once', async () => {
    const recipient = person();
    const fake = fakeRelays({ inboxes: { [recipient]: [INBOX], [sender]: [SENDER_INBOX] } });
    const delivered = await deliverMissing(fake.relays, newDelivery(await prepareDirectMessage(signer, sender, recipient, 'hi')));
    expect(delivered.recipient.status).toBe('delivered');
    expect(delivered.senderCopy?.status).toBe('delivered');
    expect(fake.lookups()).toBe(1);
  });

  it('keeps the client tag on NIP-04 messages sent from an https page', async () => {
    const original = (globalThis as { location?: unknown }).location;
    (globalThis as { location?: unknown }).location = { protocol: 'https:', hostname: 'village.example' };
    try {
      const nip04Only: NostrSigner = {
        getPublicKey: () => signer.getPublicKey(), signEvent: (event) => signer.signEvent(event), nip04: signer.nip04,
      };
      const prepared = await prepareDirectMessage(nip04Only, sender, person(), 'hello');
      expect(prepared.protocol === 'nip04' && prepared.event.tags).toContainEqual(['client', 'village.example']);
    } finally {
      (globalThis as { location?: unknown }).location = original;
    }
  });

  it('retries a NIP-04 message with the same signed event', async () => {
    const nip04Only: NostrSigner = {
      getPublicKey: () => signer.getPublicKey(),
      signEvent: (event) => signer.signEvent(event),
      nip04: signer.nip04,
    };
    let down = true;
    const fake = fakeRelays({ rejects: () => down });
    const prepared = await prepareDirectMessage(nip04Only, sender, person(), 'hello');
    expect(prepared.protocol).toBe('nip04');

    const failed = await deliverMissing(fake.relays, newDelivery(prepared));
    expect(failed.recipient.status).toBe('failed');
    expect(failed.senderCopy).toBeNull();

    down = false;
    const retried = await deliverMissing(fake.relays, failed);
    expect(retried.recipient.status).toBe('delivered');
    expect(prepared.protocol === 'nip04' && fake.published.map(p => p.event.id)).toEqual([prepared.protocol === 'nip04' && prepared.event.id]);
  });
});

describe('why a publish failed', () => {
  it('gives the first relay\'s own reason when every relay refused', () => {
    // What Promise.any rejects with: an error that carries one error per relay.
    const allRefused = (errors: unknown[]) => Object.assign(new Error('All promises were rejected'), { errors });
    expect(describeError(allRefused([new Error('blocked: not on the allow list'), new Error('rate-limited')]))).toBe('blocked: not on the allow list');
    expect(describeError(allRefused([]))).toBe('every relay rejected it');
    expect(describeError(new DOMException('The signal has been aborted', 'AbortError'))).toBe('timed out');
    expect(describeError(new Error('relay unavailable'))).toBe('relay unavailable');
  });
});

describe('the inbox-only policy (private RSVP notes and answers)', () => {
  const POLICY = 'nip17-inbox';

  it('sends nothing to someone without an inbox, and delivers to it once they have one', async () => {
    const recipient = person();
    const inboxes: Record<string, string[]> = { [sender]: [SENDER_INBOX] };
    const fake = fakeRelays({ inboxes });
    const prepared = await prepareDirectMessage(signer, sender, recipient, 'allergic to nuts', POLICY);

    const first = await deliverMissing(fake.relays, newDelivery(prepared, POLICY));
    expect(first.recipient).toMatchObject({ status: 'failed', reason: 'no-inbox' });
    expect(first.senderCopy).toEqual({ status: 'pending' });
    // Not even to the app's relays, which is where an ordinary message would have gone.
    expect(fake.published).toEqual([]);
    expect(deliveryStatusText(first).text).toBe('Not delivered: they have not set up a private inbox (NIP-17), so nothing was sent.');

    // They set one up. The remembered "none" is not trusted: the retry looks again.
    inboxes[recipient] = [INBOX];
    const retried = await deliverMissing(fake.relays, first);
    expect(retried.policy).toBe(POLICY);
    expect(retried.recipient).toEqual({ status: 'delivered', via: 'inbox' });
    expect(retried.senderCopy).toEqual({ status: 'delivered', via: 'inbox' });
    expect(fake.published.map(p => p.relays)).toEqual([[INBOX], [SENDER_INBOX]]);
    expect(fake.lookups()).toBe(2);
  });

  it('keeps no sender copy on the app relays, and never sends the recipient a second copy for that', async () => {
    const recipientKey = generateSecretKey();
    const reader = getPublicKey(recipientKey);
    const inboxes: Record<string, string[]> = { [reader]: [INBOX] };
    const fake = fakeRelays({ inboxes });
    const prepared = await prepareDirectMessage(signer, sender, reader, 'allergic to nuts', POLICY);
    if (prepared.protocol !== 'nip17') throw new Error('expected NIP-17');

    const first = await deliverMissing(fake.relays, newDelivery(prepared, POLICY));
    expect(first.recipient).toEqual({ status: 'delivered', via: 'inbox' });
    expect(first.senderCopy).toMatchObject({ status: 'failed', reason: 'no-inbox' });
    expect(fake.published).toEqual([{ event: prepared.recipientWrap, relays: [INBOX] }]);

    inboxes[sender] = [SENDER_INBOX];
    const retried = await deliverMissing(fake.relays, first);
    expect(retried.senderCopy).toEqual({ status: 'delivered', via: 'inbox' });
    expect(fake.published.map(p => p.event.id)).toEqual([prepared.recipientWrap.id, prepared.senderWrap.id]);

    // What the two copies hold: readable by its reader, the same message, and by no one else.
    const theirs = await unwrapDirectMessage(new NSecSigner(recipientKey), prepared.recipientWrap);
    const mine = await unwrapDirectMessage(signer, prepared.senderWrap);
    expect(theirs).toMatchObject({ kind: 14, pubkey: sender, content: 'allergic to nuts' });
    expect(mine?.id).toBe(theirs?.id);
    expect(await unwrapDirectMessage(new NSecSigner(generateSecretKey()), prepared.recipientWrap).catch(() => null)).toBeNull();
  });

  it('reports a failed lookup as a failed lookup, and sends nothing', async () => {
    const recipient = person();
    let down = true;
    const fake = fakeRelays({ inboxes: { [recipient]: [INBOX], [sender]: [SENDER_INBOX] }, lookupFails: () => down });
    const failed = await deliverMissing(fake.relays, newDelivery(await prepareDirectMessage(signer, sender, recipient, 'hi', POLICY), POLICY));
    expect(failed.recipient).toMatchObject({ status: 'failed', reason: 'lookup-failed' });
    expect(fake.published).toEqual([]);
    down = false;
    expect((await deliverMissing(fake.relays, failed)).recipient).toEqual({ status: 'delivered', via: 'inbox' });
  });

  it('prepares nothing for a signer without NIP-44, and does not send a NIP-04 message under the policy', async () => {
    const nip04Only: NostrSigner = {
      getPublicKey: () => signer.getPublicKey(), signEvent: (event) => signer.signEvent(event), nip04: signer.nip04,
    };
    const recipient = person();
    await expect(prepareDirectMessage(nip04Only, sender, recipient, 'hi', POLICY)).rejects.toBeInstanceOf(PrivateDeliveryUnavailableError);
    // Without the policy the same signer falls back, as it always did.
    const legacy = await prepareDirectMessage(nip04Only, sender, recipient, 'hi');
    expect(legacy.protocol).toBe('nip04');

    const fake = fakeRelays({ inboxes: { [recipient]: [INBOX] } });
    const refused = await deliverMissing(fake.relays, newDelivery(legacy, POLICY));
    expect(refused.recipient.status).toBe('failed');
    expect(fake.published).toEqual([]);
  });

  it('forgets a remembered inbox on request, so ordinary messages see a new list at once', async () => {
    const recipient = person();
    const inboxes: Record<string, string[]> = {};
    const fake = fakeRelays({ inboxes });
    expect((await lookupInboxesCached(fake.relays, [recipient])).get(recipient)).toEqual({ status: 'none' });
    inboxes[recipient] = [INBOX];
    // Remembered for a while by default…
    expect((await lookupInboxesCached(fake.relays, [recipient])).get(recipient)).toEqual({ status: 'none' });
    // …unless the caller will not act on "none", or the list is known to have changed.
    expect((await lookupInboxesCached(fake.relays, [recipient], { recheckNone: true })).get(recipient)).toEqual({ status: 'found', relays: [INBOX] });
    inboxes[recipient] = [SENDER_INBOX];
    forgetInboxLookup(fake.relays, recipient);
    expect((await lookupInboxesCached(fake.relays, [recipient])).get(recipient)).toEqual({ status: 'found', relays: [SENDER_INBOX] });
  });
});

describe('event invitations', () => {
  it('retries only the invitation that failed, without publishing the event again', async () => {
    const [alice, bob, carol] = [person(), person(), person()];
    let carolDown = true;
    const fake = fakeRelays({
      inboxes: { [carol]: ['wss://carol.example'] },
      rejects: (_event, relays) => carolDown && relays?.includes('wss://carol.example') === true,
    });
    const send = async ({ recipient, message }: { recipient: string; message: string }) =>
      deliverMissing(fake.relays, newDelivery(await prepareDirectMessage(signer, sender, recipient, message)));
    const retry = (delivery: Parameters<typeof deliverMissing>[1]) => deliverMissing(fake.relays, delivery);

    // The hook primes one lookup for the whole batch
    await lookupInboxesCached(fake.relays, [alice, bob, carol, sender]);
    const outcome = await sendInvitations(send, `${sender}:seed-swap`, [alice, bob, carol, bob], 'details');
    expect(fake.lookups()).toBe(1);
    expect(outcome.deliveries).toHaveLength(3); // duplicates collapse
    expect(invitationsComplete(outcome)).toBe(false);
    const undelivered = outcome.deliveries.filter(d => d.recipient.status !== 'delivered').map(d => d.prepared.recipient);
    expect(undelivered).toEqual([carol]);
    const publishedBefore = fake.published.length;

    carolDown = false;
    const retried = await retryInvitations(outcome, send, retry);
    expect(invitationsComplete(retried)).toBe(true);

    const newlyPublished = fake.published.slice(publishedBefore).map(p => p.event);
    // Only gift wraps were published (no event), and none went to Alice or Bob again
    expect(newlyPublished.every(event => event.kind === 1059)).toBe(true);
    const wrapRecipients = newlyPublished.map(event => event.tags.find(([name]) => name === 'p')?.[1]);
    expect(wrapRecipients).toEqual([carol, sender]); // Carol's invitation, then the organizer's copy
  });

  it('keeps invitees whose message could not be prepared, and prepares them on retry', async () => {
    const dana = person();
    let signerDeclines = true;
    const fake = fakeRelays();
    const send = async ({ recipient, message }: { recipient: string; message: string }) => {
      if (signerDeclines) throw new Error('Signer declined');
      return deliverMissing(fake.relays, newDelivery(await prepareDirectMessage(signer, sender, recipient, message)));
    };
    const retry = (delivery: Parameters<typeof deliverMissing>[1]) => deliverMissing(fake.relays, delivery);

    const outcome = await sendInvitations(send, 'event', [dana], 'details');
    expect(outcome.unprepared).toEqual([{ recipient: dana, error: 'Signer declined' }]);
    expect(fake.published).toEqual([]);

    signerDeclines = false;
    const retried = await retryInvitations(outcome, send, retry);
    expect(invitationsComplete(retried)).toBe(true);
    expect(retried.deliveries.map(d => d.prepared.recipient)).toEqual([dana]);
  });
});
