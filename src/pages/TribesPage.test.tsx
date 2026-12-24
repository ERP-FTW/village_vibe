import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { NostrFilter } from '@nostrify/nostrify';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, type TestAccount } from '@/test/accounts';
import { LoginArea } from '@/components/auth/LoginArea';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { newTribeTags, tribeMembers } from '@/lib/tribes';
import TribesPage from './TribesPage';

/** "Create a Tribe" on the Tribes page, against a fake relay. */

const STORAGE_KEY = 'test:tribes-page';
const NOW = Math.floor(Date.now() / 1000);

let relay: FakeRelay;
let A: TestAccount;
let user: UserEvent;
const spies: Array<{ mockRestore: () => void }> = [];

const isTribeListRead = (filters: NostrFilter[]) => filters.some(filter => filter.kinds?.includes(34550) && !!filter['#t']);

function ActiveAccount() {
  const { user: active } = useCurrentUser();
  return <output data-testid="active-account">{active?.pubkey ?? 'none'}</output>;
}

function mount() {
  return render(
    <FakeRelayApp relay={relay} storageKey={STORAGE_KEY}>
      <ActiveAccount />
      <LoginArea />
      <TribesPage />
    </FakeRelayApp>,
  );
}

const createButton = () => screen.getByRole('button', { name: 'Create a Tribe' });
const createDialog = () => screen.queryByRole('dialog', { name: /create new tribe/i });
const loginDialog = () => screen.queryByRole('dialog', { name: 'Log in' });
const tribes = () => relay.acceptedOfKind(34550);

beforeEach(() => {
  localStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  A = createTestAccount();
});

afterEach(() => {
  cleanup();
  spies.splice(0).forEach(spy => spy.mockRestore());
});

describe('Create a Tribe stays in the header', () => {
  it('while the list loads, when it fails, when it is empty and when it has tribes', async () => {
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    relay.beforeQuery = filters => (isTribeListRead(filters) ? gate : undefined);
    const loading = mount();
    expect(screen.getByLabelText('Loading tribes')).toBeInTheDocument();
    expect(createButton()).toBeEnabled();
    release();
    expect(await screen.findByText('No public tribes found')).toBeInTheDocument();
    expect(createButton()).toBeEnabled();
    loading.unmount();

    relay.beforeQuery = (filters) => {
      if (isTribeListRead(filters)) throw new Error('relay down');
    };
    const failed = mount();
    expect(await screen.findByText('Could not load public tribes')).toBeInTheDocument();
    expect(screen.queryByText('No public tribes found')).not.toBeInTheDocument();
    expect(createButton()).toBeEnabled();
    failed.unmount();

    relay.beforeQuery = undefined;
    relay.seed(A.sign({
      kind: 34550, content: '', created_at: NOW - 400,
      tags: newTribeTags({ dTag: 'garden', creator: A.pubkey, name: 'Garden', listed: true, open: true }),
    }));
    mount();
    expect(await screen.findByRole('heading', { name: 'Garden' })).toBeInTheDocument();
    expect(createButton()).toBeEnabled();
    expect(screen.getAllByRole('button', { name: 'Create a Tribe' })).toHaveLength(1);
  });
});

describe('creating a tribe', () => {
  it('opens the form without publishing, and publishes one listed tribe on submit', async () => {
    saveLogins(STORAGE_KEY, [A]);
    mount();
    await waitFor(() => expect(screen.getByTestId('active-account')).toHaveTextContent(A.pubkey));

    await user.click(createButton());
    const dialog = await screen.findByRole('dialog', { name: /create new tribe/i });
    expect(relay.accepted).toEqual([]);

    await user.type(within(dialog).getByLabelText(/tribe name/i), 'Night Owls');
    const submit = within(dialog).getByRole('button', { name: 'Create Tribe' });
    await user.dblClick(submit);

    await waitFor(() => expect(tribes()).toHaveLength(1));
    const [tribe] = tribes();
    expect(tribe.pubkey).toBe(A.pubkey);
    expect(tribe.tags).toEqual(expect.arrayContaining([['name', 'Night Owls'], ['t', 'tribe'], ['public'], ['open']]));
    expect(tribeMembers(tribe).get(A.pubkey)).toBe('admin');
    await waitFor(() => expect(createDialog()).not.toBeInTheDocument());
    // It shows up in the list it was created from.
    expect(await screen.findByRole('heading', { name: 'Night Owls' })).toBeInTheDocument();
    expect(relay.accepted).toHaveLength(1);
  });

  it('keeps an unlisted tribe out of the list, and Cancel publishes nothing', async () => {
    saveLogins(STORAGE_KEY, [A]);
    mount();
    await waitFor(() => expect(screen.getByTestId('active-account')).toHaveTextContent(A.pubkey));

    await user.click(createButton());
    let dialog = await screen.findByRole('dialog', { name: /create new tribe/i });
    await user.type(within(dialog).getByLabelText(/tribe name/i), 'Never mind');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(createDialog()).not.toBeInTheDocument());
    expect(relay.accepted).toEqual([]);

    await user.click(createButton());
    dialog = await screen.findByRole('dialog', { name: /create new tribe/i });
    const name = within(dialog).getByLabelText(/tribe name/i);
    await user.clear(name);
    await user.type(name, 'Quiet Corner');
    await user.click(within(dialog).getByRole('switch', { name: /listed in discovery/i }));
    await user.click(within(dialog).getByRole('button', { name: 'Create Tribe' }));

    await waitFor(() => expect(tribes()).toHaveLength(1));
    expect(tribes()[0].tags).toContainEqual(['private']);
    expect(tribes()[0].tags).not.toContainEqual(['public']);
    await waitFor(() => expect(createDialog()).not.toBeInTheDocument());
    await waitFor(() => expect(relay.reads.filter(isTribeListRead).length).toBeGreaterThan(1));
    expect(screen.queryByRole('heading', { name: 'Quiet Corner' })).not.toBeInTheDocument();
  });
});

describe('a guest who wants to create a tribe', () => {
  const pasteKeyInto = async (dialog: HTMLElement) => {
    await user.click(within(dialog).getByLabelText(/secret key/i));
    await user.paste(A.nsec);
    await user.click(within(dialog).getByRole('button', { name: /^log in$/i }));
  };

  it('logs in first, then gets the form once', async () => {
    mount();
    await user.click(createButton());
    const login = await screen.findByRole('dialog', { name: 'Log in' });
    expect(createDialog()).not.toBeInTheDocument();

    await pasteKeyInto(login);
    const dialog = await screen.findByRole('dialog', { name: /create new tribe/i });
    expect(screen.getByTestId('active-account')).toHaveTextContent(A.pubkey);
    expect(relay.accepted).toEqual([]);

    // Dismissed: it does not come back by itself.
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(createDialog()).not.toBeInTheDocument());
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(createDialog()).not.toBeInTheDocument();
    expect(relay.accepted).toEqual([]);
  });

  it('forgets the request when the login is cancelled', async () => {
    mount();
    await user.click(createButton());
    await screen.findByRole('dialog', { name: 'Log in' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(loginDialog()).not.toBeInTheDocument());
    expect(createDialog()).not.toBeInTheDocument();

    // Logging in later, from the account area, is not a request to create a tribe.
    await user.click(screen.getByRole('button', { name: /^log in$/i }));
    await pasteKeyInto(await screen.findByRole('dialog', { name: 'Log in' }));
    await waitFor(() => expect(screen.getByTestId('active-account')).toHaveTextContent(A.pubkey));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(createDialog()).not.toBeInTheDocument();
    expect(relay.accepted).toEqual([]);
  });

  it('can sign up instead, and gets the form when the signup is finished', async () => {
    Object.assign(URL, { createObjectURL: () => 'blob:test', revokeObjectURL: () => undefined });
    spies.push(vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined));
    mount();
    await user.click(createButton());
    const login = await screen.findByRole('dialog', { name: 'Log in' });
    await user.click(within(login).getByRole('button', { name: 'Create a new account' }));

    await user.click(await screen.findByRole('button', { name: /get started/i }));
    await user.click(await screen.findByRole('button', { name: /generate my secret key/i }));
    await user.click(await screen.findByRole('button', { name: /download as file/i }, { timeout: 5000 }));
    // Logged in from here on, but still in the middle of signing up: no form yet.
    await user.click(await screen.findByRole('button', { name: /continue/i }));
    await waitFor(() => expect(screen.getByTestId('active-account')).not.toHaveTextContent('none'));
    expect(createDialog()).not.toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /skip for now/i }));
    expect(await screen.findByRole('dialog', { name: /create new tribe/i }, { timeout: 5000 })).toBeInTheDocument();
    // Skipping the profile published none, and opening the form published nothing.
    expect(relay.accepted).toEqual([]);
  }, 20_000);
});
