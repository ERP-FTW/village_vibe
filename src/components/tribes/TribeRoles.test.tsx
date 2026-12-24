import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { useLocation } from 'react-router-dom';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, type TestAccount } from '@/test/accounts';
import { MyTribes } from '@/components/tribes/MyTribes';
import { TribeView } from '@/components/tribes/TribeView';
import TribesPage from '@/pages/TribesPage';
import { shortNpub } from '@/lib/npub';
import { tribeMembers, withMemberRole } from '@/lib/tribes';

/**
 * Tribe roles and join requests, against a fake relay.
 *
 * A created the tribe; its definition carries no `p` tag for A. B is a different key that
 * uses the same display name as A. M is a moderator. Every check on a write reads the
 * signed event the relay accepted.
 */

const STORAGE_KEY = 'test:tribe-roles';
const NOW = Math.floor(Date.now() / 1000);

let relay: FakeRelay;
let A: TestAccount;
let B: TestAccount;
let M: TestAccount;
let tribe: NostrEvent;
let tribeId: string;
let user: UserEvent;

const profile = (account: TestAccount, name: string) =>
  account.sign({ kind: 0, content: JSON.stringify({ name }), tags: [], created_at: NOW - 500 });

const joinRequest = (account: TestAccount, content = 'Please let me in', created_at = NOW - 200) =>
  account.sign({ kind: 9021, content, created_at, tags: [['h', tribeId], ['p', A.pubkey]] });

const rejectionOf = (by: TestAccount, request: { id?: string; pubkey: string }, created_at = NOW - 100) =>
  by.sign({
    kind: 9022, content: '', created_at,
    tags: [['h', tribeId], ['p', request.pubkey], ...(request.id ? [['e', request.id]] : [])],
  });

/** The reads the lists and header make for the viewer's own request status. */
const isStatusRead = (filters: NostrFilter[]) => filters.some(filter => filter.kinds?.includes(9021) && !!filter.authors);
/** The admin panel's read of everyone's requests for the tribe. */
const isQueueRead = (filters: NostrFilter[]) => filters.some(filter => filter.kinds?.includes(9021) && !filter.authors);

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function mount(children: React.ReactNode, route = '/') {
  return render(<FakeRelayApp relay={relay} storageKey={STORAGE_KEY} route={route}>{children}</FakeRelayApp>);
}

const openAdmin = (query = '?tab=admin') => mount(<><Search /><TribeView tribeId={tribeId} /></>, `/tribe/${tribeId}${query}`);
const joinButton = () => screen.queryByRole('button', { name: /^(join|join tribe|request to join)$/i });
const published = (kind: number) => relay.acceptedOfKind(kind);

beforeEach(() => {
  localStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  A = createTestAccount();
  B = createTestAccount();
  M = createTestAccount();
  tribe = A.sign({
    kind: 34550, content: '', created_at: NOW - 400,
    // No `p` tag for the creator: older definitions were written this way.
    tags: [
      ['d', 'garden'], ['name', 'Garden'], ['t', 'tribe'], ['description', 'We grow things'],
      ['p', M.pubkey, '', 'moderator'], ['public'], ['closed'],
    ],
  });
  tribeId = `${A.pubkey}:garden`;
  relay.seed(profile(A, 'Sam'), profile(B, 'Sam'), profile(M, 'Mo'), tribe);
});

afterEach(() => {
  cleanup();
});

describe('who is a member', () => {
  it('lists a tribe its creator made without tagging themselves, read in one request', async () => {
    // Someone else's tribe with the same name and d tag, which A merely belongs to.
    const lookalike = B.sign({
      kind: 34550, content: '', created_at: NOW - 350,
      tags: [['d', 'garden'], ['name', 'Garden'], ['t', 'tribe'], ['p', A.pubkey, '', 'member'], ['public'], ['open']],
    });
    relay.seed(lookalike);
    saveLogins(STORAGE_KEY, [A]);
    mount(<MyTribes />);

    await screen.findByRole('heading', { name: 'My Tribes' });
    // Two tribes, told apart by address although they share a name and d tag.
    await waitFor(() => expect(screen.getAllByRole('heading', { name: 'Garden' })).toHaveLength(2));
    expect(screen.getByText('Creator')).toBeInTheDocument();
    expect(screen.getByText('Member')).toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();

    const mine = relay.reads.filter(filters => filters.some(filter => filter.authors?.includes(A.pubkey) && filter.kinds?.includes(34550)));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toEqual([
      { kinds: [34550], '#p': [A.pubkey], limit: 50 },
      { kinds: [34550], authors: [A.pubkey], limit: 50 },
    ]);
  });

  it('does not show a failed read as "no tribes", and retries', async () => {
    saveLogins(STORAGE_KEY, [A]);
    relay.beforeQuery = (filters) => {
      if (filters.some(filter => filter.kinds?.includes(34550))) throw new Error('relay down');
    };
    mount(<MyTribes />);

    await screen.findByText('Could not load your tribes');
    await screen.findByText('Could not load public tribes');
    expect(screen.queryByText('No tribes yet')).not.toBeInTheDocument();
    expect(screen.queryByText('No public tribes found')).not.toBeInTheDocument();

    relay.beforeQuery = undefined;
    const [retryMine] = screen.getAllByRole('button', { name: 'Retry' });
    await user.click(retryMine);
    await screen.findByText('Creator');
  });

  it('shows the creator their role and the edit control; a moderator their role and no edit control', async () => {
    saveLogins(STORAGE_KEY, [A]);
    const view = mount(<TribeView tribeId={tribeId} />);
    expect(await screen.findByText('Your role:')).toBeInTheDocument();
    expect(screen.getByText('Creator')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /edit/i })).toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();
    // The creator and the moderator, each counted once.
    expect(screen.getByText('2 members')).toBeInTheDocument();
    view.unmount();

    saveLogins(STORAGE_KEY, [M]);
    mount(<TribeView tribeId={tribeId} />);
    expect(await screen.findByText('Your role:')).toBeInTheDocument();
    expect(screen.getByText('Moderator')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();
  });

  it('gives moderators an Admin shortcut that keeps the rest of the link, and nobody else', async () => {
    saveLogins(STORAGE_KEY, [M]);
    const view = openAdmin('?ref=poster');
    await user.click(await screen.findByRole('button', { name: 'Open tribe admin' }));
    await screen.findByText('Tribe Administration');
    const search = new URLSearchParams(screen.getByTestId('search').textContent ?? '');
    expect(search.get('tab')).toBe('admin');
    expect(search.get('ref')).toBe('poster');
    view.unmount();

    // B asks for the admin tab by link and gets neither the shortcut nor the panel.
    saveLogins(STORAGE_KEY, [B]);
    openAdmin('?tab=admin');
    await screen.findByRole('button', { name: /request to join/i });
    expect(screen.queryByRole('button', { name: 'Open tribe admin' })).not.toBeInTheDocument();
    expect(screen.queryByText('Tribe Administration')).not.toBeInTheDocument();
  });
});

describe("the viewer's join request", () => {
  beforeEach(() => saveLogins(STORAGE_KEY, [B]));

  it('says it is checking while the read is in flight, then offers Join once it is known to be empty', async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    relay.beforeQuery = filters => (isStatusRead(filters) ? gate : undefined);
    mount(<TribesPage />);

    await screen.findByRole('button', { name: /checking/i });
    expect(joinButton()).not.toBeInTheDocument();

    release();
    await waitFor(() => expect(joinButton()).toBeInTheDocument());
  });

  it('offers Retry when the read fails, never Join', async () => {
    relay.seed(joinRequest(B));
    relay.beforeQuery = (filters) => {
      if (isStatusRead(filters)) throw new Error('relay down');
    };
    mount(<TribesPage />);

    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(joinButton()).not.toBeInTheDocument();

    relay.beforeQuery = undefined;
    await user.click(retry);
    await screen.findByRole('button', { name: /pending/i });
    expect(published(9021)).toEqual([]);
  });

  it('shows pending, ignores a rejection from someone without authority, and shows a real one', async () => {
    const request = joinRequest(B);
    relay.seed(request, rejectionOf(createTestAccount(), request));
    const view = mount(<TribesPage />);
    expect(await screen.findByRole('button', { name: /pending/i })).toBeDisabled();
    view.unmount();

    relay.seed(rejectionOf(M, request));
    mount(<TribesPage />);
    expect(await screen.findByRole('button', { name: /rejected/i })).toBeDisabled();
    expect(joinButton()).not.toBeInTheDocument();
  });

  it('puts current membership ahead of an old request and rejection', async () => {
    const request = joinRequest(B);
    const approved = A.sign({
      kind: 34550, content: '', created_at: NOW - 50,
      tags: withMemberRole(tribe.tags, B.pubkey, 'member'),
    });
    relay.seed(request, rejectionOf(A, request), approved);
    const view = mount(<TribesPage />);
    await screen.findByText('Member');
    expect(screen.queryByRole('button', { name: /rejected|pending|join|retry|checking/i })).not.toBeInTheDocument();
    view.unmount();

    mount(<TribeView tribeId={tribeId} />);
    expect(await screen.findByText('Your role:')).toBeInTheDocument();
    expect(screen.queryByText(/request rejected/i)).not.toBeInTheDocument();
  });

  it('sends one request however fast Join is tapped during the checks before it', async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    mount(<TribesPage />);
    const join = await waitFor(() => {
      const button = joinButton();
      expect(button).toBeInTheDocument();
      return button!;
    });

    // The pre-publish check is the slow part: hold it while the button is tapped again.
    relay.beforeQuery = filters => (filters.some(filter => filter.kinds?.includes(9022)) ? gate : undefined);
    fireEvent.click(join);
    fireEvent.click(join);
    fireEvent.click(join);
    await waitFor(() => expect(join).toBeDisabled());
    expect(published(9021)).toEqual([]);

    release();
    await waitFor(() => expect(published(9021)).toHaveLength(1));
    expect(published(9021)[0].pubkey).toBe(B.pubkey);
    expect(published(9021)[0].tags).toEqual(expect.arrayContaining([['h', tribeId], ['p', A.pubkey]]));
    await screen.findByRole('button', { name: /pending/i });
    await waitFor(() => expect(relay.accepted).toHaveLength(1));
  });

  it('does not report a request as sent when the relay refuses it', async () => {
    relay.beforeEvent = () => { throw new Error('relay refused'); };
    mount(<TribesPage />);
    await user.click(await waitFor(() => {
      const button = joinButton();
      expect(button).toBeInTheDocument();
      return button!;
    }));

    await screen.findByText(/failed to join tribe/i);
    expect(published(9021)).toEqual([]);
    // Still offered, so it can be tried again.
    await waitFor(() => expect(joinButton()).toBeEnabled());
    expect(screen.queryByRole('button', { name: /pending/i })).not.toBeInTheDocument();
  });
});

describe('rejecting and approving', () => {
  let request: NostrEvent;

  beforeEach(() => {
    request = joinRequest(B);
    relay.seed(request);
  });

  const rejectButton = () => screen.findByRole('button', { name: 'Reject Sam' });

  it('asks before rejecting; Cancel publishes nothing', async () => {
    saveLogins(STORAGE_KEY, [A]);
    openAdmin();
    await user.click(await rejectButton());

    const dialog = await screen.findByRole('alertdialog');
    // Who and what, by key as well as by name: the creator is also called Sam.
    expect(dialog).toHaveTextContent('Sam');
    expect(dialog).toHaveTextContent(shortNpub(B.pubkey));
    expect(dialog).not.toHaveTextContent(shortNpub(A.pubkey));
    expect(dialog).toHaveTextContent('Garden');
    expect(relay.accepted).toEqual([]);

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(relay.accepted).toEqual([]);
    expect(await rejectButton()).toBeInTheDocument();
  });

  it('rejects once on confirm, then lets the creator approve the rejected person deliberately', async () => {
    saveLogins(STORAGE_KEY, [A]);
    openAdmin();
    await user.click(await rejectButton());
    const dialog = await screen.findByRole('alertdialog');
    const confirm = within(dialog).getByRole('button', { name: 'Reject' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    await waitFor(() => expect(published(9022)).toHaveLength(1));
    const [rejection] = published(9022);
    expect(rejection.pubkey).toBe(A.pubkey);
    expect(rejection.tags).toEqual(expect.arrayContaining([['h', tribeId], ['p', B.pubkey], ['e', request.id]]));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());

    // It left the pending list and is kept where the creator can find it again.
    const rejected = await screen.findByRole('region', { name: 'Rejected requests' });
    expect(within(rejected).getByText(shortNpub(B.pubkey))).toBeInTheDocument();
    expect(within(rejected).getByText('"Please let me in"')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject Sam' })).not.toBeInTheDocument();
    // Nobody was approved by rejecting.
    expect(published(34550)).toEqual([]);

    await user.click(await within(rejected).findByRole('button', { name: 'Approve Sam after rejection' }));
    const approval = await screen.findByRole('alertdialog');
    expect(approval).toHaveTextContent(shortNpub(B.pubkey));
    expect(published(34550)).toEqual([]);
    await user.click(within(approval).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(published(34550)).toHaveLength(1));
    const [definition] = published(34550);
    expect(definition.pubkey).toBe(A.pubkey);
    expect(tribeMembers(definition).get(B.pubkey)).toBe('member');
    expect(tribeMembers(definition).get(M.pubkey)).toBe('moderator');
    // Every tag the definition had is still there.
    expect(definition.tags).toEqual(expect.arrayContaining(tribe.tags));
    expect(definition.created_at).toBeGreaterThan(tribe.created_at);

    // A member now: gone from the list. Membership was granted by the definition alone,
    // with the rejection left in place and no other kind of event invented.
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Rejected requests' })).not.toBeInTheDocument());
    expect(relay.accepted.map(event => event.kind)).toEqual([9022, 34550]);
    expect(relay.all().some(event => event.id === rejection.id)).toBe(true);
  });

  it('keeps a failed rejection open to retry, and never reports it as done', async () => {
    saveLogins(STORAGE_KEY, [A]);
    relay.beforeEvent = (event) => {
      if (event.kind === 9022) throw new Error('relay refused');
    };
    openAdmin();
    await user.click(await rejectButton());
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));

    await screen.findByText('Failed to reject request');
    expect(published(9022)).toEqual([]);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Rejected requests' })).not.toBeInTheDocument();

    relay.beforeEvent = undefined;
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(published(9022)).toHaveLength(1));
  });

  it('lets a moderator review and reject, but not approve or see the rejected list', async () => {
    const other = createTestAccount();
    const earlier = other.sign({ kind: 9021, content: '', created_at: NOW - 300, tags: [['h', tribeId], ['p', A.pubkey]] });
    relay.seed(profile(other, 'Robin'), earlier, rejectionOf(A, earlier));
    saveLogins(STORAGE_KEY, [M]);
    openAdmin();

    await user.click(await rejectButton());
    expect(screen.queryByRole('button', { name: 'Approve Sam' })).not.toBeInTheDocument();
    expect(screen.getByText(/only the tribe creator can approve members/i)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Rejected requests' })).not.toBeInTheDocument();

    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(published(9022)).toHaveLength(1));
    expect(published(9022)[0].pubkey).toBe(M.pubkey);
    expect(published(9022)[0].tags).toEqual(expect.arrayContaining([['h', tribeId], ['p', B.pubkey], ['e', request.id]]));
    expect(published(34550)).toEqual([]);
  });

  it('ignores a rejection signed by someone who is not a moderator', async () => {
    relay.seed(rejectionOf(createTestAccount(), request));
    saveLogins(STORAGE_KEY, [A]);
    openAdmin();

    // Still pending, with both actions, and not filed under rejected.
    expect(await rejectButton()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve Sam' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Rejected requests' })).not.toBeInTheDocument();
  });

  it('says so when the original request is gone, and can still approve that key', async () => {
    const gone = createTestAccount();
    relay.seed(profile(gone, 'Robin'), rejectionOf(M, { pubkey: gone.pubkey }));
    saveLogins(STORAGE_KEY, [A]);
    openAdmin();

    const rejected = await screen.findByRole('region', { name: 'Rejected requests' });
    expect(within(rejected).getByText(shortNpub(gone.pubkey))).toBeInTheDocument();
    expect(within(rejected).getByText(/original request is no longer available/i)).toBeInTheDocument();

    await user.click(await within(rejected).findByRole('button', { name: 'Approve Robin after rejection' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(published(34550)).toHaveLength(1));
    expect(tribeMembers(published(34550)[0]).get(gone.pubkey)).toBe('member');
    // B's pending request was not touched by approving someone else.
    expect(tribeMembers(published(34550)[0]).has(B.pubkey)).toBe(false);
    expect(await rejectButton()).toBeInTheDocument();
  });

  it('does not show a failed read as "no pending requests", and retries', async () => {
    saveLogins(STORAGE_KEY, [A]);
    relay.beforeQuery = (filters) => {
      if (isQueueRead(filters)) throw new Error('relay down');
    };
    openAdmin();

    await screen.findByText('Could not load join requests');
    expect(screen.queryByText('No pending requests')).not.toBeInTheDocument();

    relay.beforeQuery = undefined;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await rejectButton()).toBeInTheDocument();
  });
});
