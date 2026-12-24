import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, type TestAccount } from '@/test/accounts';
import { EventView } from '@/components/events/EventView';
import { newTribeTags, withMemberRole } from '@/lib/tribes';
import { tribeLinkTags } from '@/lib/contentTags';

/**
 * Coordination on the event page: one closed row below RSVP, opening into the existing tabs.
 * A hosts the event, M moderates its tribe, B is a visitor.
 */

const STORAGE_KEY = 'test:coordination';
const NOW = Math.floor(Date.now() / 1000);

let relay: FakeRelay;
let A: TestAccount;
let B: TestAccount;
let M: TestAccount;
let event: NostrEvent;
let eventId: string;
let user: UserEvent;

const isCoordinationRead = (filters: NostrFilter[]) => filters.some(filter => filter.kinds?.includes(38401));
const coordinationReads = () => relay.reads.filter(isCoordinationRead).length;

const address = () => `36959:${eventId}`;
const role = (id: string, title: string, slots: number) => A.sign({
  kind: 38401, content: '', created_at: NOW - 200,
  tags: [['d', id], ['a', address()], ['e', event.id], ['title', title], ['slots', String(slots)], ['status', 'open']],
});
const item = (id: string, title: string, quantity: number, by = A) => by.sign({
  kind: 38403, content: '', created_at: NOW - 200,
  tags: [['d', id], ['a', address()], ['e', event.id], ['title', title], ['quantity', String(quantity)], ['status', 'needed']],
});

function mount() {
  // The app's own freshness window (see App.tsx): within it, a component that mounts later
  // reuses what was read instead of reading again.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 }, mutations: { retry: false } } });
  return render(
    <FakeRelayApp relay={relay} storageKey={STORAGE_KEY} client={client}>
      <EventView eventId={eventId} />
    </FakeRelayApp>,
  );
}

const row = () => screen.findByRole('button', { name: /^Coordination/ });
const coordinationTab = (name: string) => screen.queryByRole('tab', { name: new RegExp(`^${name}`) });

beforeEach(() => {
  localStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  A = createTestAccount();
  B = createTestAccount();
  M = createTestAccount();
  const tribeId = `${A.pubkey}:garden`;
  const tribe = A.sign({
    kind: 34550, content: '', created_at: NOW - 400,
    tags: withMemberRole(newTribeTags({ dTag: 'garden', creator: A.pubkey, name: 'Garden', listed: true, open: true }), M.pubkey, 'moderator'),
  });
  event = A.sign({
    kind: 36959, content: 'Bring a dish to share.', created_at: NOW - 300,
    tags: [
      ['d', 'potluck'], ...tribeLinkTags(tribeId), ['title', 'Garden potluck'],
      ['start', String(NOW + 86_400)], ['place', 'The shed'], ['visibility', 'public'],
    ],
  });
  eventId = `${A.pubkey}:potluck`;
  relay.seed(tribe, event);
});

afterEach(() => {
  cleanup();
});

describe('the coordination row', () => {
  it('sits directly below RSVP, closed, with counts of what is still open', async () => {
    // Someone outside the organizers cannot add to the counts.
    relay.seed(role('greeter', 'Greeter', 2), role('cook', 'Cook', 1), item('chairs', 'Chairs', 6), item('junk', 'Spam', 9, B));
    saveLogins(STORAGE_KEY, [B]);
    mount();

    const trigger = await row();
    await waitFor(() => expect(trigger).toHaveTextContent('2 open roles · 1 item needed'));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    const rsvp = screen.getByRole('region', { name: 'RSVP' });
    expect(rsvp.nextElementSibling?.contains(trigger)).toBe(true);

    // Closed: none of the coordination tabs or controls are on the page.
    for (const name of ['Overview', 'Roles', 'Items', 'Tasks', 'Outcomes']) expect(coordinationTab(name)).not.toBeInTheDocument();
    expect(screen.queryByText('Greeter')).not.toBeInTheDocument();
    expect(coordinationReads()).toBe(1);
  });

  it('says so when nothing is planned', async () => {
    saveLogins(STORAGE_KEY, [B]);
    mount();
    await waitFor(async () => expect(await row()).toHaveTextContent('Nothing planned yet'));
  });

  it('opens from the keyboard into the existing tabs, once, without reading again', async () => {
    relay.seed(role('greeter', 'Greeter', 2), item('chairs', 'Chairs', 6));
    saveLogins(STORAGE_KEY, [B]);
    mount();
    const trigger = await row();
    await waitFor(() => expect(trigger).toHaveTextContent('1 open role · 1 item needed'));

    trigger.focus();
    await user.keyboard('{Enter}');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    for (const name of ['Overview', 'Roles', 'Items', 'Tasks', 'Outcomes']) {
      expect(screen.getAllByRole('tab', { name: new RegExp(`^${name}`) })).toHaveLength(1);
    }
    // The tabs are reachable by keyboard and show the listings behind the counts.
    await user.click(coordinationTab('Roles')!);
    expect(await screen.findByText('Greeter')).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByText('Chairs')).toBeInTheDocument();
    expect(coordinationReads()).toBe(1);
    // A visitor gets no management controls.
    expect(screen.queryByRole('button', { name: /add item/i })).not.toBeInTheDocument();

    trigger.focus();
    await user.keyboard(' ');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(coordinationTab('Roles')).not.toBeInTheDocument();
  });

  it('keeps the organizer\'s and the tribe moderator\'s controls', async () => {
    for (const manager of [A, M]) {
      saveLogins(STORAGE_KEY, [manager]);
      const view = mount();
      await user.click(await row());
      await user.click(coordinationTab('Roles')!);
      expect(await screen.findByRole('button', { name: /add first role/i })).toBeInTheDocument();
      view.unmount();
    }
  });
});

describe('RSVP does not wait for coordination', () => {
  beforeEach(() => saveLogins(STORAGE_KEY, [B]));

  it('is usable while coordination is still loading', async () => {
    relay.beforeQuery = filters => (isCoordinationRead(filters) ? new Promise<void>(() => {}) : undefined);
    mount();

    const rsvp = await screen.findByRole('region', { name: 'RSVP' });
    await user.click(await within(rsvp).findByRole('button', { name: 'Going' }));
    await waitFor(() => expect(relay.acceptedOfKind(31925)).toHaveLength(1));
    expect(await within(rsvp).findByText('✅ Going')).toBeInTheDocument();
    expect(await row()).toHaveTextContent('Loading…');
  });

  it('is usable when coordination fails, and coordination can be retried', async () => {
    relay.beforeQuery = (filters) => {
      if (isCoordinationRead(filters)) throw new Error('relay down');
    };
    mount();

    const rsvp = await screen.findByRole('region', { name: 'RSVP' });
    await user.click(await within(rsvp).findByRole('button', { name: 'Maybe' }));
    await waitFor(() => expect(relay.acceptedOfKind(31925)).toHaveLength(1));

    const trigger = await row();
    await waitFor(() => expect(trigger).toHaveTextContent('Could not load'));
    relay.seed(role('greeter', 'Greeter', 2));
    relay.beforeQuery = undefined;
    await user.click(trigger);
    // Opening reads again; Retry is there if that fails too.
    await waitFor(() => expect(trigger).toHaveTextContent('1 open role'));
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});
