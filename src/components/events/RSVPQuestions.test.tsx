// First: lets the real signing code run under jsdom (see the file).
import '@/test/signingInJsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { nip19 } from 'nostr-tools';
import { NSecSigner, type NostrEvent } from '@nostrify/nostrify';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, type TestAccount } from '@/test/accounts';
import { EventView } from '@/components/events/EventView';
import { unwrapDirectMessage } from '@/lib/nip17';
import { newTribeTags, withMemberRole } from '@/lib/tribes';
import { tribeLinkTags } from '@/lib/contentTags';
import { seriesDTag, seriesTags } from '@/lib/eventSeries';

/**
 * An organizer's questions on the event page, answered with an RSVP. A is the organizer,
 * B the guest who answers, C another guest. The series has two dates that ask the same
 * questions. The unique marker stands for an answer nobody but the organizer may see.
 */

const STORAGE_KEY = 'test:rsvp-questions';
const HOST_INBOX = 'wss://inbox.host.invalid';
const GUEST_INBOX = 'wss://inbox.guest.invalid';
const MARKER = 'ANSWER-b81e07-epipen';
const TOKEN = 'abc123def456';
const NOW = Math.floor(Date.now() / 1000);

const QUESTIONS = [
  ['question', 'q1', 'text', 'optional', 'Anything we should know?'],
  ['question', 'q2', 'yesno', 'required', 'Can you bring a ladder?'],
  // Not questions this app knows: skipped without a trace.
  ['question', 'q7', 'rating', 'optional', 'Rate the last one'],
  ['question', 'q8', 'choice', 'optional', 'Pick one', 'Only option'],
  ['question', 'q3', 'choice', 'optional', 'What can you bring?', 'Tools', 'Gloves'],
];

let relay: FakeRelay;
let A: TestAccount;
let B: TestAccount;
let C: TestAccount;
let user: UserEvent;

const tag = (signed: NostrEvent, name: string) => signed.tags.find(([key]) => key === name)?.[1];
const eventId = (ordinal: number) => `${A.pubkey}:${seriesDTag(TOKEN, ordinal)}`;
const wrapsFor = (account: TestAccount) => relay.acceptedOfKind(1059).filter(wrap => tag(wrap, 'p') === account.pubkey);
const rsvps = () => relay.acceptedOfKind(31925);
const messagesTo = async (account: TestAccount) => {
  const signer = new NSecSigner(nip19.decode(account.nsec).data as Uint8Array) as Parameters<typeof unwrapDirectMessage>[0];
  return (await Promise.all(wrapsFor(account).map(wrap => unwrapDirectMessage(signer, wrap)))).map(rumor => rumor?.content ?? '');
};
const inboxReads = (account: TestAccount) => relay.reads.flat().filter(filter => filter.kinds?.includes(10050) && filter.authors?.includes(account.pubkey));

function occurrence(ordinal: number, questions: string[][] = QUESTIONS, created_at = NOW - 1000): NostrEvent {
  const start = NOW + ordinal * 7 * 86400;
  return A.sign({
    kind: 36959, content: '', created_at,
    tags: [
      ['d', seriesDTag(TOKEN, ordinal)], ...tribeLinkTags(`${A.pubkey}:garden`), ['title', 'Repair café'],
      ['start', String(start)], ['end', String(start + 3600)], ['place', 'Near the library'], ['visibility', 'public'], ['etype', 'meetup'],
      ...seriesTags({ token: TOKEN, ordinal, total: 2 }, 'America/Detroit'), ...questions,
    ],
  });
}
const inboxList = (account: TestAccount, urls: string[], created_at = NOW - 500) =>
  account.sign({ kind: 10050, content: '', created_at, tags: urls.map(url => ['relay', url]) });

function mount(ordinal: number, viewer: TestAccount = B) {
  saveLogins(STORAGE_KEY, [viewer]);
  return render(
    <FakeRelayApp relay={relay} storageKey={STORAGE_KEY}>
      <EventView eventId={eventId(ordinal)} />
    </FakeRelayApp>,
  );
}
const card = () => screen.findByRole('region', { name: 'RSVP' });
const questionsOf = async (region: HTMLElement) => within(region).findByRole('group', { name: 'Questions from the organizer' });
const tap = async (name: string) => user.click(await within(await card()).findByRole('button', { name }));
const choose = (group: string, option: string) =>
  user.click(within(screen.getByRole('radiogroup', { name: new RegExp(group) })).getByRole('radio', { name: option }));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  [A, B, C] = [createTestAccount(), createTestAccount(), createTestAccount()];
  relay.seed(
    A.sign({
      kind: 34550, content: '', created_at: NOW - 2000,
      tags: [B, C].reduce(
        (tags, member) => withMemberRole(tags, member.pubkey, 'member'),
        newTribeTags({ dTag: 'garden', creator: A.pubkey, name: 'Garden', listed: true, open: true }),
      ),
    }),
    occurrence(1), occurrence(2),
    A.sign({ kind: 0, content: JSON.stringify({ name: 'Ada' }), tags: [], created_at: NOW - 900 }),
    B.sign({ kind: 0, content: JSON.stringify({ name: 'Bea' }), tags: [], created_at: NOW - 900 }),
    inboxList(A, [HOST_INBOX]),
    inboxList(B, [GUEST_INBOX]),
  );
});
afterEach(cleanup);

describe('answering the organizer\'s questions', () => {
  it('asks for the required answer before Going, takes No as an answer, and sends the answers only in the private message', async () => {
    const logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map(level => vi.spyOn(console, level));
    const { unmount } = mount(1);
    const region = await card();
    const questions = await questionsOf(region);
    // The three questions this app knows, in the event's order; the malformed tags left no trace.
    expect(within(questions).getByLabelText(/Anything we should know\?/)).toBeInTheDocument();
    expect(within(questions).getAllByRole('radiogroup').map(group => group.getAttribute('aria-labelledby'))).toEqual(['rsvp-question-q2-label', 'rsvp-question-q3-label']);
    expect(questions).toHaveTextContent('Can you bring a ladder?(required)');
    expect(region).not.toHaveTextContent('Rate the last one');
    expect(region).not.toHaveTextContent('Pick one');
    expect(region).toHaveTextContent('Sending again later adds a new message; earlier ones stay as they are.');

    // Going without the required answer: nothing is sent.
    await tap('Going');
    expect(await within(questions).findByRole('alert')).toHaveTextContent('Please answer this before choosing Going or Maybe.');
    expect(relay.accepted).toEqual([]);

    await choose('Can you bring a ladder', 'No');
    await user.type(within(questions).getByLabelText(/Anything we should know\?/), MARKER);
    await choose('What can you bring', 'Gloves');
    await user.type(within(region).getByLabelText('Private note to organizer'), 'Arriving by bike');
    await user.type(within(region).getByLabelText('Public note (optional)'), 'Looking forward');
    const going = within(region).getByRole('button', { name: 'Going' });
    await Promise.all([user.click(going), user.click(going)]);
    expect(await within(region).findByText("Private message delivered to the organizer's inbox.")).toBeInTheDocument();

    // One public RSVP, then one message: note and answers together.
    expect(relay.accepted.map(signed => signed.kind)).toEqual([31925, 1059, 1059]);
    const [message, ...more] = await messagesTo(A);
    expect(more).toEqual([]);
    expect(message).toContain(`Event: 36959:${eventId(1)}`);
    expect(message).toMatch(/Date: \w{3}, \w{3} \d{1,2}, \d{4}, \d{2}:\d{2} \(America\/Detroit\)/);
    expect(message).toContain('RSVP: Going');
    expect(message).toContain('Private note:\nArriving by bike');
    expect(message).toContain([
      'Answers:',
      '[q1] Anything we should know?', `→ ${MARKER}`,
      '[q2] Can you bring a ladder?', '→ No',
      '[q3] What can you bring?', '→ Gloves',
    ].join('\n'));
    expect(relay.addressedTo.get(wrapsFor(A)[0].id)).toEqual([HOST_INBOX]);

    // The answer is in nothing public: no event content or tag, no relay filter, no address,
    // no log line, nothing the browser stores, and not on the page once it is sent.
    const [rsvp] = rsvps();
    expect(rsvp.content).toBe('Looking forward');
    expect(rsvp.tags.map(([name]) => name).sort()).toEqual(['a', 'd', 'e', 'fb', 'p', 'status']);
    for (const secret of [MARKER, 'Arriving by bike', '→ Gloves', '→ No']) {
      expect(JSON.stringify([relay.all(), relay.accepted, relay.reads])).not.toContain(secret);
    }
    expect(window.location.href).not.toContain(MARKER);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(MARKER);
    expect(JSON.stringify(logged.flatMap(spy => spy.mock.calls))).not.toContain(MARKER);
    logged.forEach(spy => spy.mockRestore());
    expect(document.body).not.toHaveTextContent(MARKER);
    unmount();

    // Another guest sees that Bea is going, with her public note, and nothing of her answers.
    mount(1, C);
    expect(await screen.findByText('Bea')).toBeInTheDocument();
    expect(await screen.findByText(/Looking forward/)).toBeInTheDocument();
    await questionsOf(await card());
    for (const secret of [MARKER, 'Arriving by bike']) expect(document.body).not.toHaveTextContent(secret);
    expect(within(await card()).getByLabelText(/Anything we should know\?/)).toHaveValue('');
  });

  it('never asks for answers to decline, and sends none', async () => {
    mount(1);
    const region = await card();
    const questions = await questionsOf(region);
    await user.type(within(questions).getByLabelText(/Anything we should know\?/), MARKER);
    await tap("Can't Go");
    await waitFor(() => expect(rsvps()).toHaveLength(1));
    expect(rsvps()[0].tags).toContainEqual(['status', 'declined']);
    expect(relay.accepted.map(signed => signed.kind)).toEqual([31925]);
    expect(region).toHaveTextContent('Your RSVP❌ Not Going');
  });

  it('sends a changed answer as one new message without touching the RSVP, and a public note alone without the answers', async () => {
    mount(1);
    const region = await card();
    await questionsOf(region);
    await choose('Can you bring a ladder', 'Yes');
    await choose('What can you bring', 'Gloves');
    await tap('Maybe');
    await waitFor(() => expect(wrapsFor(A)).toHaveLength(1));
    expect(rsvps()).toHaveLength(1);

    // Amend one answer: the editor still has what was answered.
    await tap('Change RSVP');
    expect(within(screen.getByRole('radiogroup', { name: /What can you bring/ })).getByRole('radio', { name: 'Gloves' })).toBeChecked();
    await choose('What can you bring', 'Tools');
    await tap('Maybe');
    await waitFor(() => expect(wrapsFor(A)).toHaveLength(2));
    expect(rsvps()).toHaveLength(1);
    const [first, second] = await messagesTo(A);
    // The earlier message is still there as it was; the new one has the answers as they are now.
    expect(first).toContain('[q3] What can you bring?\n→ Gloves');
    expect(second).toContain('[q2] Can you bring a ladder?\n→ Yes\n[q3] What can you bring?\n→ Tools');
    expect(second).toContain('RSVP: Maybe');

    // Only the public note changes: a new RSVP, and no third message.
    await tap('Change RSVP');
    await user.type(within(region).getByLabelText('Public note (optional)'), 'Might be late');
    await tap('Maybe');
    await waitFor(() => expect(rsvps()).toHaveLength(2));
    expect(wrapsFor(A)).toHaveLength(2);
    expect(relay.acceptedOfKind(1059)).toHaveLength(4);
  });

  it('keeps answers with the date they were given for', async () => {
    const first = mount(1);
    await questionsOf(await card());
    await choose('Can you bring a ladder', 'No');
    await user.type(screen.getByLabelText(/Anything we should know\?/), MARKER);
    await tap('Going');
    await waitFor(() => expect(wrapsFor(A)).toHaveLength(1));
    first.unmount();

    // The other date asks the same questions and knows nothing of those answers.
    mount(2);
    const region = await card();
    await questionsOf(region);
    expect(within(region).getByLabelText(/Anything we should know\?/)).toHaveValue('');
    expect(within(screen.getByRole('radiogroup', { name: /Can you bring a ladder/ })).getByRole('radio', { name: 'No' })).not.toBeChecked();
    await choose('Can you bring a ladder', 'Yes');
    await tap('Going');
    await waitFor(() => expect(wrapsFor(A)).toHaveLength(2));
    const [one, two] = await messagesTo(A);
    expect(one).toContain(`Event: 36959:${eventId(1)}`);
    expect(two).toContain(`Event: 36959:${eventId(2)}`);
    expect(two).not.toContain(MARKER);
    expect(rsvps().map(rsvp => tag(rsvp, 'a'))).toEqual([`36959:${eventId(1)}`, `36959:${eventId(2)}`]);
  });

  it('shows the question as the organizer reworded it, under the same id', async () => {
    relay.seed(occurrence(1, [
      ['question', 'q3', 'choice', 'optional', 'What will you bring along?', 'Tools', 'Gloves', 'Snacks'],
      ['question', 'q2', 'yesno', 'required', 'Can you bring a ladder?'],
    ], NOW - 100));
    mount(1);
    await questionsOf(await card());
    await choose('What will you bring along', 'Snacks');
    await choose('Can you bring a ladder', 'No');
    await tap('Going');
    await waitFor(() => expect(wrapsFor(A)).toHaveLength(1));
    expect((await messagesTo(A))[0]).toContain('Answers:\n[q3] What will you bring along?\n→ Snacks\n[q2] Can you bring a ladder?\n→ No');
  });

  it('does not hold the RSVP back when the organizer cannot receive answers', async () => {
    relay.seed(inboxList(A, [], NOW - 100));
    mount(1);
    const region = await card();
    expect(await within(region).findByText(/Ada has not set up a private inbox \(NIP-17\)/)).toBeInTheDocument();
    expect(region).toHaveTextContent('Their answers can only be sent privately, so they cannot be answered here right now. You can still RSVP.');
    expect(within(region).queryByRole('group', { name: 'Questions from the organizer' })).not.toBeInTheDocument();
    await tap('Going');
    await waitFor(() => expect(rsvps()).toHaveLength(1));
    expect(relay.accepted.map(signed => signed.kind)).toEqual([31925]);
  });

  it('adds no questionnaire and no inbox lookup to an event that asks nothing', async () => {
    relay.seed(occurrence(1, [], NOW - 100));
    mount(1);
    const region = await card();
    await within(region).findByRole('button', { name: 'Going' });
    expect(within(region).queryByRole('group', { name: 'Questions from the organizer' })).not.toBeInTheDocument();
    expect(within(region).getByRole('button', { name: /Private note to organizer \(optional\)/ })).toHaveAttribute('aria-expanded', 'false');
    expect(inboxReads(A)).toEqual([]);
    await tap('Going');
    await waitFor(() => expect(rsvps()).toHaveLength(1));
    expect(relay.accepted.map(signed => signed.kind)).toEqual([31925]);
    expect(inboxReads(A)).toEqual([]);
  });
});
