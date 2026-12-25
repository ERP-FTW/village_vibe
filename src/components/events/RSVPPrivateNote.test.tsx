// First: lets the real signing code run under jsdom (see the file).
import '@/test/signingInJsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { nip19 } from 'nostr-tools';
import { NSecSigner, type NostrEvent } from '@nostrify/nostrify';
import { NLogin, useNostrLogin } from '@nostrify/react/login';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, type TestAccount } from '@/test/accounts';
import { EventRSVP } from '@/components/events/EventRSVP';
import { ChatView } from '@/components/chat/ChatView';
import { unwrapDirectMessage, type Rumor } from '@/lib/nip17';
import { tribeLinkTags } from '@/lib/contentTags';

/**
 * The private note an attendee sends the organizer with an RSVP, against a fake relay.
 * A is the organizer, B the guest, C a third account. Every check on what was sent opens
 * the real gift wraps the relay accepted.
 */

const STORAGE_KEY = 'test:private-note';
const HOST_INBOX = 'wss://inbox.host.invalid';
const GUEST_INBOX = 'wss://inbox.guest.invalid';
const MARKER = 'PRIVATE-7f3a91-wheelchair';
const NOW = Math.floor(Date.now() / 1000);

let relay: FakeRelay;
let A: TestAccount;
let B: TestAccount;
let C: TestAccount;
let user: UserEvent;
let event: NostrEvent;

const eventId = () => `${A.pubkey}:event-1-repair`;
const tag = (signed: NostrEvent, name: string) => signed.tags.find(([key]) => key === name)?.[1];
const signerOf = (account: TestAccount) =>
  new NSecSigner(nip19.decode(account.nsec).data as Uint8Array) as Parameters<typeof unwrapDirectMessage>[0];
const wraps = () => relay.acceptedOfKind(1059);
const wrapsFor = (account: TestAccount) => wraps().filter(wrap => tag(wrap, 'p') === account.pubkey);
const rsvps = () => relay.acceptedOfKind(31925);
const open = (account: TestAccount, wrap: NostrEvent): Promise<Rumor | null> =>
  unwrapDirectMessage(signerOf(account), wrap).catch(() => null);

const inboxList = (account: TestAccount, urls: string[], created_at = NOW - 500, extra: string[][] = []) =>
  account.sign({ kind: 10050, content: '', created_at, tags: [...urls.map(url => ['relay', url]), ...extra] });

function SwitchAccount() {
  const { setLogin } = useNostrLogin();
  return <button onClick={() => setLogin(`nsec:${C.pubkey}`)}>use C</button>;
}

function mount(accounts: TestAccount[], client?: QueryClient) {
  saveLogins(STORAGE_KEY, accounts);
  return render(
    <FakeRelayApp relay={relay} storageKey={STORAGE_KEY} client={client}>
      <SwitchAccount />
      <EventRSVP event={event} eventId={eventId()} />
    </FakeRelayApp>,
  );
}

const card = () => screen.findByRole('region', { name: 'RSVP' });
async function openPrivateNote() {
  await user.click(await screen.findByRole('button', { name: /Private note to organizer/ }));
}
const privateNote = () => screen.findByLabelText('Private note to organizer');
const tap = async (name: string) => user.click(await screen.findByRole('button', { name }));
const inboxReads = (account: TestAccount) => relay.reads.flat().filter(filter => filter.kinds?.includes(10050) && filter.authors?.includes(account.pubkey));

beforeEach(() => {
  // jsdom has no element scrolling; the conversation scrolls to its newest message.
  Element.prototype.scrollTo = () => {};
  localStorage.clear();
  sessionStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  [A, B, C] = [createTestAccount(), createTestAccount(), createTestAccount()];
  event = A.sign({
    kind: 36959, content: '', created_at: NOW - 1000,
    tags: [
      ['d', 'event-1-repair'], ...tribeLinkTags(`${A.pubkey}:garden`), ['title', 'Repair café'],
      ['start', String(NOW + 7 * 86400)], ['end', String(NOW + 7 * 86400 + 3600)], ['place', 'Near the library'],
      ['visibility', 'private'], ['p', B.pubkey], ['etype', 'meetup'], ['start_tzid', 'America/Detroit'],
    ],
  });
  relay.seed(
    event,
    A.sign({ kind: 0, content: JSON.stringify({ name: 'Ada' }), tags: [], created_at: NOW - 900 }),
    inboxList(A, [HOST_INBOX]),
    inboxList(B, [GUEST_INBOX]),
  );
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(globalThis, 'nostr');
});

describe('a private note with an RSVP', () => {
  it('saves the public RSVP first, then sends one encrypted message to the advertised inboxes only', async () => {
    const logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map(level => vi.spyOn(console, level));
    mount([B]);
    const region = await card();
    // The note that always existed is the public one, and says so.
    expect(await within(region).findByLabelText('Public note (optional)')).toBeInTheDocument();
    expect(region).toHaveTextContent('readable by anyone on the relays');
    // Nothing about the organizer's inbox is read until the private part is opened.
    expect(inboxReads(A)).toEqual([]);
    expect(screen.queryByLabelText('Private note to organizer')).not.toBeInTheDocument();

    await openPrivateNote();
    expect(region).toHaveTextContent(`Goes only to the organizer: Ada ${A.npub.slice(0, 10)}…${A.npub.slice(-5)}`);
    await user.type(await privateNote(), `${MARKER} access needed`);
    await user.type(screen.getByLabelText('Public note (optional)'), 'See you there');
    expect(relay.accepted).toEqual([]);

    // Two quick taps are one submit.
    const going = screen.getByRole('button', { name: 'Going' });
    await Promise.all([user.click(going), user.click(going)]);
    expect(await within(region).findByText("Private message delivered to the organizer's inbox.")).toBeInTheDocument();

    // The public RSVP went first, once, and holds nothing private.
    expect(relay.accepted.map(signed => signed.kind)).toEqual([31925, 1059, 1059]);
    const [rsvp] = rsvps();
    expect(rsvp.pubkey).toBe(B.pubkey);
    expect(rsvp.content).toBe('See you there');
    expect(rsvp.tags).toContainEqual(['status', 'accepted']);

    // One copy each, to the relays each reader advertises: never to the app's own relays.
    expect(wrapsFor(A)).toHaveLength(1);
    expect(wrapsFor(B)).toHaveLength(1);
    expect(relay.addressedTo.get(wrapsFor(A)[0].id)).toEqual([HOST_INBOX]);
    expect(relay.addressedTo.get(wrapsFor(B)[0].id)).toEqual([GUEST_INBOX]);
    expect(relay.acceptedOfKind(4)).toEqual([]);

    // The organizer opens theirs: which event, which date, the answer and the note.
    const received = await open(A, wrapsFor(A)[0]);
    expect(received).toMatchObject({ kind: 14, pubkey: B.pubkey, tags: [['p', A.pubkey]] });
    expect(received?.content).toContain('Private RSVP message: Repair café');
    expect(received?.content).toMatch(/Date: \w{3}, \w{3} \d{1,2}, \d{4}, \d{2}:\d{2} \(America\/Detroit\)/);
    expect(received?.content).toContain(`Event: 36959:${eventId()}`);
    expect(received?.content).toContain('RSVP: Going');
    expect(received?.content).toContain(`Private note:\n${MARKER} access needed`);
    // The sender's copy is the same message; nobody else can open either.
    expect((await open(B, wrapsFor(B)[0]))?.id).toBe(received?.id);
    for (const wrap of wraps()) expect(await open(C, wrap)).toBeNull();
    expect(await open(B, wrapsFor(A)[0])).toBeNull();

    // The private text exists nowhere in the clear: not in what relays hold or were asked,
    // not in the page address, the logs, or anything the browser keeps.
    const publicRecord = JSON.stringify([relay.all(), relay.accepted, relay.reads]);
    for (const secret of [MARKER, 'Private RSVP message']) expect(publicRecord).not.toContain(secret);
    for (const wrap of wraps()) expect(JSON.stringify(wrap)).not.toContain(eventId());
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(MARKER);
    expect(window.location.href).not.toContain(MARKER);
    expect(JSON.stringify(logged.flatMap(spy => spy.mock.calls))).not.toContain(MARKER);
    logged.forEach(spy => spy.mockRestore());

    // The card shows the saved answer, and where to follow up.
    expect(region).toHaveTextContent('Your RSVP✅ Going');
    expect(within(region).getByRole('link', { name: 'Open the conversation with Ada' })).toHaveAttribute('href', `/messages?with=${A.npub}`);
    expect(region).not.toHaveTextContent(MARKER);
  });

  it('sends no private message when the RSVP itself fails, and keeps both drafts', async () => {
    mount([B]);
    await openPrivateNote();
    await user.type(await privateNote(), MARKER);
    await user.type(screen.getByLabelText('Public note (optional)'), 'Maybe late');

    relay.beforeEvent = (signed) => { if (signed.kind === 31925) throw new Error('blocked'); };
    await tap('Maybe');
    expect(await screen.findByText('Failed to submit RSVP, so your private message was not sent either. Please try again.')).toBeInTheDocument();
    expect(relay.accepted).toEqual([]);
    expect(await privateNote()).toHaveValue(MARKER);
    expect(screen.getByLabelText('Public note (optional)')).toHaveValue('Maybe late');

    relay.beforeEvent = undefined;
    await tap('Maybe');
    await waitFor(() => expect(relay.accepted.map(signed => signed.kind)).toEqual([31925, 1059, 1059]));
    expect((await open(A, wrapsFor(A)[0]))?.content).toContain('RSVP: Maybe');
  });

  it('a private-only update writes nothing public, and a public-only one sends nothing private', async () => {
    const saved = B.sign({
      kind: 31925, content: 'See you there', created_at: NOW - 100,
      tags: [['d', `rsvp-${eventId()}-${B.pubkey}`], ['a', `36959:${eventId()}`], ['e', event.id], ['p', A.pubkey], ['status', 'accepted']],
    });
    relay.seed(saved);
    mount([B]);
    await tap('Change RSVP');
    await openPrivateNote();
    await user.type(await privateNote(), `${MARKER} running late`);
    await tap('Going');
    expect(await screen.findByText("Private message delivered to the organizer's inbox.")).toBeInTheDocument();
    expect(rsvps()).toEqual([]);
    expect(wrapsFor(A)).toHaveLength(1);
    expect(await screen.findByText('Private message sent')).toBeInTheDocument();

    // Now only the public note changes.
    await tap('Change RSVP');
    await user.clear(screen.getByLabelText('Public note (optional)'));
    await user.type(screen.getByLabelText('Public note (optional)'), 'Bringing a friend');
    await tap('Going');
    await waitFor(() => expect(rsvps()).toHaveLength(1));
    expect(rsvps()[0].content).toBe('Bringing a friend');
    expect(wrapsFor(A)).toHaveLength(1);
    expect(wraps()).toHaveLength(2);
  });
});

describe('when the private message cannot be delivered', () => {
  it('explains an organizer without an inbox, looks again on request, and never uses the app relays instead', async () => {
    relay.seed(inboxList(A, [], NOW - 400));
    mount([B]);
    const region = await card();
    await openPrivateNote();
    expect(await within(region).findByText(/Ada has not set up a private inbox \(NIP-17\), so there is nowhere private to deliver this/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Private note to organizer')).not.toBeInTheDocument();

    // The organizer sets one up. "None" a moment ago is not taken as current.
    relay.seed(inboxList(A, [HOST_INBOX], NOW - 300));
    await tap('Check again');
    await user.type(await privateNote(), MARKER);

    // …and it is gone again by the time the guest submits.
    relay.seed(inboxList(A, [], NOW - 200));
    await tap('Going');
    const alert = await within(region).findByRole('alert');
    expect(alert).toHaveTextContent('RSVP saved. Private message not sent.');
    expect(alert).toHaveTextContent('Ada has not set up a private inbox (NIP-17), so there is nowhere private to deliver it. It was not sent any other way.');
    expect(rsvps()).toHaveLength(1);
    expect(wraps()).toEqual([]);
    expect(relay.acceptedOfKind(4)).toEqual([]);

    // Set up once more: the retry looks again and sends the same message, and no second RSVP.
    relay.seed(inboxList(A, [HOST_INBOX], NOW - 100));
    await user.click(within(alert).getByRole('button', { name: 'Retry private message' }));
    expect(await within(region).findByText("Private message delivered to the organizer's inbox.")).toBeInTheDocument();
    expect(rsvps()).toHaveLength(1);
    expect(wrapsFor(A)).toHaveLength(1);
    expect(relay.addressedTo.get(wrapsFor(A)[0].id)).toEqual([HOST_INBOX]);
    expect((await open(A, wrapsFor(A)[0]))?.content).toContain(MARKER);
  });

  it('tells a failed inbox lookup apart from a missing inbox, and sends nothing until it works', async () => {
    let down = true;
    relay.beforeQuery = (filters) => { if (down && filters.some(filter => filter.kinds?.includes(10050))) throw new Error('relay timeout'); };
    mount([B]);
    const region = await card();
    await openPrivateNote();
    expect(await within(region).findByText(/Could not look up the organizer's private inbox \(relay timeout\)\. That is different from them not having one/)).toBeInTheDocument();
    down = false;
    await tap('Check again');
    await user.type(await privateNote(), MARKER);

    down = true;
    await tap('Going');
    const alert = await within(region).findByRole('alert');
    expect(alert).toHaveTextContent('RSVP saved. Private message not sent.');
    expect(alert).toHaveTextContent("The organizer's private inbox could not be looked up, which is different from them not having one");
    expect(wraps()).toEqual([]);

    down = false;
    await user.click(within(alert).getByRole('button', { name: 'Retry private message' }));
    await waitFor(() => expect(wrapsFor(A)).toHaveLength(1));
    expect(rsvps()).toHaveLength(1);
  });

  it('retries a refused message with the same signed copy, and stores the sender copy only after it arrived', async () => {
    const refused: string[] = [];
    relay.beforeEvent = (signed) => {
      if (signed.kind === 1059 && tag(signed, 'p') === A.pubkey && !refused.length) {
        refused.push(signed.id);
        throw new Error('blocked: rate limited');
      }
    };
    mount([B]);
    const region = await card();
    await openPrivateNote();
    await user.type(await privateNote(), MARKER);
    await tap('Going');
    const alert = await within(region).findByRole('alert');
    expect(alert).toHaveTextContent("RSVP saved. Private message not sent.The organizer's inbox relays did not accept it (blocked: rate limited).");
    expect(alert).toHaveTextContent('Only the private message is sent again, not your RSVP.');
    // The guest's history never shows a message the organizer did not get.
    expect(wraps()).toEqual([]);

    await user.click(within(alert).getByRole('button', { name: 'Retry private message' }));
    await waitFor(() => expect(wraps()).toHaveLength(2));
    expect(wrapsFor(A).map(wrap => wrap.id)).toEqual(refused);
    expect(rsvps()).toHaveLength(1);
  });

  it('says the organizer has the message when only the sender copy failed, and never sends them another', async () => {
    let refuse = true;
    relay.beforeEvent = (signed) => { if (refuse && signed.kind === 1059 && tag(signed, 'p') === B.pubkey) throw new Error('blocked: rate limited'); };
    mount([B]);
    const region = await card();
    await openPrivateNote();
    await user.type(await privateNote(), MARKER);
    await tap('Going');
    const status = await within(region).findByText("Private message delivered: the organizer's inbox accepted it.");
    expect(region).toHaveTextContent('Your own copy was not saved (blocked: rate limited)');
    expect(region).toHaveTextContent('The organizer is not sent another copy.');
    expect(status).toBeInTheDocument();
    expect(wrapsFor(A)).toHaveLength(1);
    expect(wrapsFor(B)).toHaveLength(0);

    refuse = false;
    await tap('Save my copy');
    expect(await within(region).findByText("Private message delivered to the organizer's inbox.")).toBeInTheDocument();
    expect(wrapsFor(A)).toHaveLength(1);
    expect(wrapsFor(B)).toHaveLength(1);
    expect(relay.addressedTo.get(wrapsFor(B)[0].id)).toEqual([GUEST_INBOX]);
  });

  it('keeps no copy for a guest without an inbox of their own, and says so', async () => {
    relay.seed(inboxList(B, [], NOW - 100));
    mount([B]);
    const region = await card();
    await openPrivateNote();
    await user.type(await privateNote(), MARKER);
    await tap('Going');
    await within(region).findByText("Private message delivered: the organizer's inbox accepted it.");
    expect(region).toHaveTextContent('Your own copy was not saved (you have not set up a private inbox (NIP-17) to keep it in)');
    expect(wraps().map(wrap => relay.addressedTo.get(wrap.id))).toEqual([[HOST_INBOX]]);
  });

  it('offers no private field to a login without NIP-44, and never falls back to NIP-04', async () => {
    Object.assign(globalThis, {
      nostr: {
        getPublicKey: async () => B.pubkey,
        signEvent: async (template: Parameters<TestAccount['sign']>[0]) => B.sign(template),
        nip04: { encrypt: async () => 'legacy', decrypt: async () => '' },
      },
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify([await NLogin.fromExtension()]));
    render(
      <FakeRelayApp relay={relay} storageKey={STORAGE_KEY}>
        <EventRSVP event={event} eventId={eventId()} />
      </FakeRelayApp>,
    );
    const region = await card();
    await openPrivateNote();
    expect(await within(region).findByText(/Your login method has no NIP-44 encryption, so this account cannot send a private \(NIP-17\) message/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Private note to organizer')).not.toBeInTheDocument();
    // The RSVP itself still works.
    await tap('Going');
    await waitFor(() => expect(rsvps()).toHaveLength(1));
    expect(relay.accepted.map(signed => signed.kind)).toEqual([31925]);
  });
});

describe('accounts', () => {
  it('drops the private draft on an account switch, and a submit under way sends nothing more', async () => {
    mount([B, C]);
    const region = await card();
    await openPrivateNote();
    await user.type(await privateNote(), MARKER);

    relay.beforeEvent = (signed) => {
      // The RSVP is on its way when the person switches to their other account.
      if (signed.kind === 31925) act(() => { fireEvent.click(screen.getByText('use C')); });
    };
    await tap('Going');
    await waitFor(() => expect(rsvps()).toHaveLength(1));
    await within(region).findByRole('button', { name: 'Going' });

    // The RSVP was B's. No private message went out, and nothing is signed or shown as C.
    expect(rsvps()[0].pubkey).toBe(B.pubkey);
    expect(wraps()).toEqual([]);
    expect(relay.accepted.every(signed => signed.pubkey === B.pubkey)).toBe(true);
    expect(region).not.toHaveTextContent('Private message');
    await openPrivateNote();
    expect(await privateNote()).toHaveValue('');
  });

  it('lets the organizer set up an inbox only by pressing the button, and keeps what their list had', async () => {
    relay.seed(inboxList(A, [], NOW - 100, [['relay', 'ws://plain.invalid'], ['x', 'keep-me']]));
    mount([A]);
    const region = await card();
    expect(screen.queryByRole('button', { name: /Private note to organizer/ })).not.toBeInTheDocument();
    expect(inboxReads(A)).toEqual([]);

    await user.click(await within(region).findByRole('button', { name: 'Private replies from guests' }));
    const setup = await within(region).findByRole('group', { name: 'Private inbox' });
    expect(setup).toHaveTextContent('You have not set up a private inbox (NIP-17), so guests cannot send you private notes or answers.');
    expect(relay.accepted).toEqual([]);

    // A list that cannot be read is not replaced.
    relay.beforeQuery = (filters) => { if (filters.some(filter => filter.kinds?.includes(10050))) throw new Error('relay timeout'); };
    await user.click(within(setup).getByRole('button', { name: 'Use relay.invalid as my private inbox' }));
    expect(await within(setup).findByText('Your current inbox list could not be read (relay timeout), so nothing was changed.')).toBeInTheDocument();
    expect(relay.accepted).toEqual([]);

    relay.beforeQuery = undefined;
    await user.click(within(setup).getByRole('button', { name: 'Use relay.invalid as my private inbox' }));
    expect(await within(region).findByText('Private messages reach you at relay.invalid.')).toBeInTheDocument();
    expect(relay.accepted).toHaveLength(1);
    const [list] = relay.acceptedOfKind(10050);
    expect(list.pubkey).toBe(A.pubkey);
    expect(list.tags).toEqual([['relay', 'ws://plain.invalid'], ['x', 'keep-me'], ['relay', 'wss://relay.invalid']]);
  });
});

describe('following up in Messages', () => {
  it('retries a failed private message from the conversation under the same rule, and the organizer reads it and replies', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    let refuse = true;
    relay.beforeEvent = (signed) => { if (refuse && signed.kind === 1059) throw new Error('blocked: rate limited'); };
    const guest = mount([B], client);
    await openPrivateNote();
    await user.type(await privateNote(), MARKER);
    await tap('Going');
    await screen.findByText('RSVP saved. Private message not sent.', { selector: 'p' });
    guest.unmount();

    // The same session, now in Messages: the message is there with its state.
    const chat = render(
      <FakeRelayApp relay={relay} storageKey={STORAGE_KEY} client={client}>
        <ChatView otherUserPubkey={A.pubkey} />
      </FakeRelayApp>,
    );
    expect(await screen.findByText(new RegExp(MARKER))).toBeInTheDocument();
    refuse = false;
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(wraps()).toHaveLength(2));
    // Still only to the advertised inboxes.
    expect(relay.addressedTo.get(wrapsFor(A)[0].id)).toEqual([HOST_INBOX]);
    expect(relay.addressedTo.get(wrapsFor(B)[0].id)).toEqual([GUEST_INBOX]);
    expect(rsvps()).toHaveLength(1);
    chat.unmount();

    // The organizer finds it in their conversation with the guest, and answers.
    saveLogins(STORAGE_KEY, [A]);
    render(
      <FakeRelayApp relay={relay} storageKey={STORAGE_KEY}>
        <ChatView otherUserPubkey={B.pubkey} />
      </FakeRelayApp>,
    );
    expect(await screen.findByText(new RegExp(MARKER))).toBeInTheDocument();
    expect(screen.getByText(/Private RSVP message: Repair café/)).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/message/i), 'Thanks, the side door has a ramp.');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(wrapsFor(B)).toHaveLength(2));
    const reply = (await Promise.all(wrapsFor(B).map(wrap => open(B, wrap)))).find(rumor => rumor?.pubkey === A.pubkey);
    expect(reply?.content).toBe('Thanks, the side door has a ramp.');
  });
});
