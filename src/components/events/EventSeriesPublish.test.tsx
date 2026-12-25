// First: lets the real signing code run under jsdom (see the file).
import '@/test/signingInJsdom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { nip19 } from 'nostr-tools';
import { NSecSigner, type NostrEvent } from '@nostrify/nostrify';
import { useNostrLogin } from '@nostrify/react/login';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, type TestAccount } from '@/test/accounts';
import { CreateEventDialog } from '@/components/events/CreateEventDialog';
import { unwrapDirectMessage } from '@/lib/nip17';
import { MAX_SERIES_DATES, seriesOf } from '@/lib/eventSeries';
import { EVENT_PUBLIC_FIELDS, undisclosedTags } from '@/lib/publicFields';

/**
 * Publishing a series from the event form, against a fake relay, with the browser's local
 * calendar in Detroit. A is the organizer; B and C are invited. Every check on a write reads
 * the signed events the relay accepted.
 */

// The form plans in the browser's own zone.
process.env.TZ = 'America/Detroit';

const STORAGE_KEY = 'test:series';
const SECOND_SATURDAYS = ['2027-01-09', '2027-02-13', '2027-03-13', '2027-04-10', '2027-05-08', '2027-06-12'];
// 2 pm in Detroit: UTC-5 until the clocks change on March 14, UTC-4 after.
const STARTS = ['2027-01-09T19:00', '2027-02-13T19:00', '2027-03-13T19:00', '2027-04-10T18:00', '2027-05-08T18:00', '2027-06-12T18:00']
  .map(iso => Date.parse(`${iso}:00Z`) / 1000);

let relay: FakeRelay;
let A: TestAccount;
let B: TestAccount;
let C: TestAccount;
let user: UserEvent;

const tribeId = () => `${A.pubkey}:garden`;
const tag = (event: NostrEvent, name: string) => event.tags.find(([key]) => key === name)?.[1];
const dates = () => relay.acceptedOfKind(36959);
const wrapsFor = (pubkey: string) => relay.acceptedOfKind(1059).filter(wrap => tag(wrap, 'p') === pubkey);
const field = (label: RegExp) => screen.getByLabelText(label);

/** Lets a test switch the active account the way the account switcher does. */
function SwitchAccount() {
  const { setLogin } = useNostrLogin();
  return (
    <>
      <button onClick={() => setLogin(`nsec:${A.pubkey}`)}>use A</button>
      <button onClick={() => setLogin(`nsec:${B.pubkey}`)}>use B</button>
    </>
  );
}

function mount(accounts: TestAccount[] = [A]) {
  saveLogins(STORAGE_KEY, accounts);
  return render(
    <FakeRelayApp relay={relay} storageKey={STORAGE_KEY}>
      <SwitchAccount />
      <CreateEventDialog tribeId={tribeId()}><button>New event</button></CreateEventDialog>
    </FakeRelayApp>,
  );
}

async function openForm() {
  await user.click(screen.getByRole('button', { name: 'New event' }));
  await screen.findByRole('dialog');
}

async function fillListing(date = SECOND_SATURDAYS[0]) {
  await user.type(field(/Event Title/), 'Repair café');
  await user.click(screen.getByRole('checkbox', { name: /Meetup/ }));
  fireEvent.change(field(/^Date/), { target: { value: date } });
  fireEvent.change(field(/^Time/), { target: { value: '14:00' } });
  await user.type(field(/Location \(public\)/), 'Near the library');
}

async function repeatMonthlyOnWeekday(count: string) {
  await user.selectOptions(field(/^Repeat/), 'monthly-weekday');
  await user.type(field(/Number of dates/), count);
}

const proposed = () => within(screen.getByRole('list', { name: 'Proposed dates' })).getAllByRole('listitem').map(item => item.textContent);
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

beforeEach(() => {
  localStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  [A, B, C] = [createTestAccount(), createTestAccount(), createTestAccount()];
});
afterEach(cleanup);

describe('publishing a series', () => {
  it('previews six second Saturdays in Detroit, survives a failed date, and ends with six events and no duplicate invitation', async () => {
    mount();
    await openForm();
    await fillListing();
    await repeatMonthlyOnWeekday('6');

    // The preview: every date, the zone, and what will be sent.
    expect(screen.getByText(/Monthly on the second Saturday/)).toBeInTheDocument();
    expect(proposed()).toEqual([
      'Sat, Jan 9, 2027 · 2:00 PM', 'Sat, Feb 13, 2027 · 2:00 PM', 'Sat, Mar 13, 2027 · 2:00 PM',
      'Sat, Apr 10, 2027 · 2:00 PM', 'Sat, May 8, 2027 · 2:00 PM', 'Sat, Jun 12, 2027 · 2:00 PM',
    ]);
    const preview = screen.getByRole('group', { name: /Dates \(6 of 6 selected\)/ });
    expect(preview).toHaveTextContent('Times are local to America/Detroit');
    expect(preview).toHaveTextContent(`A series can have up to ${MAX_SERIES_DATES} dates`);
    expect(preview).toHaveTextContent('Publishes 6 separate events.');

    await user.click(screen.getByRole('radio', { name: /People I invite/ }));
    await user.click(field(/Invite people/));
    await user.paste(`${B.npub} ${C.npub}`);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.type(field(/Details for invitees/), 'Door code 4417');
    expect(preview).toHaveTextContent('Publishes 6 separate events and sends 12 invitations (2 people × 6 dates).');
    expect(relay.accepted).toEqual([]);

    // The relay refuses the third date once.
    let refusals = 0;
    relay.beforeEvent = (event) => {
      if (event.kind === 36959 && tag(event, 'd')?.endsWith('-003') && refusals++ === 0) throw new Error('blocked: relay unavailable');
    };
    const create = screen.getByRole('button', { name: 'Create 6 events' });
    await Promise.all([user.click(create), user.click(create)]);

    const panel = await within(screen.getByRole('dialog')).findByRole('status');
    await waitFor(() => expect(panel).toHaveTextContent('Series not finished'));
    expect(panel).toHaveTextContent('2 of 6 dates published.');
    const rows = within(within(panel).getByRole('list', { name: 'Dates of the series' })).getAllByRole('listitem').map(row => row.textContent);
    expect(rows[0]).toBe('Sat, Jan 9, 2027: published · 2 invitations delivered');
    expect(rows[2]).toBe('Sat, Mar 13, 2027: not published (blocked: relay unavailable)');
    expect(rows.slice(3)).toEqual(['Sat, Apr 10, 2027: not sent yet', 'Sat, May 8, 2027: not sent yet', 'Sat, Jun 12, 2027: not sent yet']);
    expect(dates()).toHaveLength(2);
    expect(wrapsFor(B.pubkey)).toHaveLength(2);

    // An unfinished series is not lost to a stray Escape.
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: /Retry what's missing/ }));
    await closed();

    // Six addresses, each written once, linked by one token.
    const published = dates();
    expect(published).toHaveLength(6);
    const token = seriesOf(published[0])!.token;
    expect(published.map(event => tag(event, 'd'))).toEqual([1, 2, 3, 4, 5, 6].map(ordinal => `vv-${token}-00${ordinal}`));
    expect(published.map(event => event.tags.find(([name]) => name === 'series'))).toEqual(
      [1, 2, 3, 4, 5, 6].map(ordinal => ['series', token, String(ordinal), '6']));
    expect(published.map(event => Number(tag(event, 'start')))).toEqual(STARTS);
    for (const event of published) {
      expect(event.pubkey).toBe(A.pubkey);
      expect(tag(event, 'd')).not.toContain(':');
      expect(tag(event, 'start_tzid')).toBe('America/Detroit');
      expect(Number(tag(event, 'end')) - Number(tag(event, 'start'))).toBe(3600);
      expect(event.tags).toContainEqual(['a', `34550:${tribeId()}`]);
      expect(event.tags.filter(([name]) => name === 'p')).toEqual([['p', B.pubkey], ['p', C.pubkey]]);
      // Every tag the series adds is one the form tells the organizer is public.
      expect(undisclosedTags(event.tags, EVENT_PUBLIC_FIELDS)).toEqual([]);
      expect(JSON.stringify(event)).not.toContain('4417');
    }

    // One invitation per person and date: nothing was sent twice for the dates that were out already.
    for (const guest of [B, C]) {
      const received = wrapsFor(guest.pubkey);
      expect(received).toHaveLength(6);
      const signer = new NSecSigner(nip19.decode(guest.nsec).data as Uint8Array);
      const messages = await Promise.all(received.map(wrap => unwrapDirectMessage(signer as Parameters<typeof unwrapDirectMessage>[0], wrap)));
      expect(new Set(messages.map(message => message?.content.match(/Event ID: (\S+)/)?.[1]))).toEqual(
        new Set(published.map(event => `${A.pubkey}:${tag(event, 'd')}`)));
      expect(messages.every(message => message?.pubkey === A.pubkey && message.content.includes('Door code 4417'))).toBe(true);
      expect(messages[2]?.content).toContain('Repair café (Sat, Mar 13, 2027, 14:00)');
    }
    expect(wrapsFor(A.pubkey)).toHaveLength(12);

    // The next ordinary event starts from a clean form.
    await openForm();
    expect(field(/Event Title/)).toHaveValue('');
    expect(field(/^Repeat/)).toHaveValue('none');
  });

  it('does not write a date again when the failed attempt had reached the relay', async () => {
    mount();
    await openForm();
    await fillListing();
    await repeatMonthlyOnWeekday('3');

    let landed: NostrEvent | undefined;
    relay.beforeEvent = (event) => {
      if (event.kind === 36959 && tag(event, 'd')?.endsWith('-002') && !landed) {
        // The relay keeps the event, and the acknowledgment is lost.
        landed = event;
        relay.seed(event);
        throw new Error('timed out');
      }
    };
    await user.click(screen.getByRole('button', { name: 'Create 3 events' }));
    const panel = await within(screen.getByRole('dialog')).findByRole('status');
    await waitFor(() => expect(panel).toHaveTextContent('1 of 3 dates published.'));

    await user.click(within(panel).getByRole('button', { name: /Retry what's missing/ }));
    await closed();
    // Date 2 was found at its address and left alone; only date 3 was written.
    expect(dates().map(event => tag(event, 'd')?.slice(-3))).toEqual(['001', '003']);
    const stored = relay.all().filter(event => event.kind === 36959);
    expect(stored).toHaveLength(3);
    expect(stored.find(event => tag(event, 'd')?.endsWith('-002'))?.id).toBe(landed?.id);
  });

  it('stops when the account changes and sends nothing as the other account', async () => {
    mount([A, B]);
    await openForm();
    await fillListing();
    await repeatMonthlyOnWeekday('4');

    relay.beforeEvent = (event) => {
      // While the second date is on its way, the person switches to their other account.
      if (event.kind === 36959 && tag(event, 'd')?.endsWith('-002')) act(() => { fireEvent.click(screen.getByText('use B')); });
    };
    await user.click(screen.getByRole('button', { name: 'Create 4 events' }));
    const panel = await within(screen.getByRole('dialog')).findByRole('status');
    await waitFor(() => expect(panel).toHaveTextContent('The account changed.'));
    expect(panel).toHaveTextContent('2 of 4 dates published.');

    // Retrying as B sends nothing.
    relay.beforeEvent = undefined;
    await user.click(within(panel).getByRole('button', { name: /Retry what's missing/ }));
    await waitFor(() => expect(within(panel).getByRole('button', { name: /Retry what's missing/ })).toBeEnabled());
    expect(dates()).toHaveLength(2);

    // Back as A, the rest goes out.
    act(() => { fireEvent.click(screen.getByText('use A')); });
    await user.click(within(panel).getByRole('button', { name: /Retry what's missing/ }));
    await closed();
    expect(dates()).toHaveLength(4);
    expect(relay.accepted.every(event => event.pubkey === A.pubkey)).toBe(true);
  });

  it('refuses a plan over the bound before anything is written', async () => {
    mount();
    await openForm();
    await fillListing();
    await user.selectOptions(field(/^Repeat/), 'weekly');

    // No end yet: there is nothing to publish.
    expect(screen.getByRole('group', { name: 'Dates' })).toHaveTextContent('Choose how many dates, or the last day.');
    await user.click(screen.getByRole('button', { name: 'Create Event' }));
    expect(await screen.findByText('Check the dates')).toBeInTheDocument();
    expect(relay.accepted).toEqual([]);

    await user.type(field(/Number of dates/), String(MAX_SERIES_DATES + 1));
    expect(screen.getByRole('alert')).toHaveTextContent(`That is more than ${MAX_SERIES_DATES} dates`);
    await user.click(screen.getByRole('button', { name: /^Create/ }));
    expect(await screen.findByText(`A series can have at most ${MAX_SERIES_DATES} dates.`)).toBeInTheDocument();
    expect(relay.accepted).toEqual([]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('publishes only the dates left selected, and lists a custom date once', async () => {
    mount();
    await openForm();
    await fillListing();
    await repeatMonthlyOnWeekday('4');
    await user.click(screen.getByRole('checkbox', { name: /Sat, Feb 13, 2027/ }));
    expect(screen.getByRole('group', { name: /Dates \(3 of 4 selected\)/ })).toHaveTextContent('Publishes 3 separate events.');

    await user.click(screen.getByRole('button', { name: 'Create 3 events' }));
    await closed();
    const published = dates();
    expect(published.map(event => Number(tag(event, 'start')))).toEqual([STARTS[0], STARTS[2], STARTS[3]]);
    expect(published.map(event => event.tags.find(([name]) => name === 'series')?.slice(2))).toEqual([['1', '3'], ['2', '3'], ['3', '3']]);

    // Custom dates: the same day added twice is one date.
    await openForm();
    await fillListing('2027-05-01');
    await user.selectOptions(field(/^Repeat/), 'custom');
    for (const date of ['2027-06-05', '2027-04-03', '2027-06-05']) {
      fireEvent.change(field(/Add another date/), { target: { value: date } });
      await user.click(screen.getByRole('button', { name: 'Add date' }));
    }
    expect(proposed()).toEqual(['Sat, Apr 3, 2027 · 2:00 PM', 'Sat, May 1, 2027 · 2:00 PM', 'Sat, Jun 5, 2027 · 2:00 PM']);
  });

  it('flags a local time that the clock change skips, and does not publish it', async () => {
    mount();
    await openForm();
    await fillListing('2027-03-07');
    fireEvent.change(field(/^Time/), { target: { value: '02:30' } });
    await user.selectOptions(field(/^Repeat/), 'weekly');
    await user.type(field(/Number of dates/), '3');
    expect(screen.getByRole('alert')).toHaveTextContent('2:30 AM does not exist on this date in America/Detroit');
    await user.click(screen.getByRole('button', { name: 'Create 3 events' }));
    expect(await screen.findByText(/02:30 does not exist on Sun, Mar 14, 2027 in America\/Detroit/)).toBeInTheDocument();
    expect(relay.accepted).toEqual([]);

    // Skipping that date is one way to correct it.
    await user.click(screen.getByRole('checkbox', { name: /Sun, Mar 14, 2027/ }));
    await user.click(screen.getByRole('button', { name: 'Create 2 events' }));
    await closed();
    expect(dates()).toHaveLength(2);
  });
});
