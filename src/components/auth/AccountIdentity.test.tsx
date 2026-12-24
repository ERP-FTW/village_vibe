import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { NostrEvent } from '@nostrify/nostrify';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, savedLoginIds, type TestAccount } from '@/test/accounts';
import { LoginArea } from '@/components/auth/LoginArea';
import { Navigation } from '@/components/Navigation';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { shortNpub } from '@/lib/npub';

/**
 * Accounts are identified by their key. Two people (or one person's two keys) can use the
 * same display name, so wherever an account is named its short npub is shown beside it.
 */

const STORAGE_KEY = 'test:identity';
let relay: FakeRelay;
let A: TestAccount;
let B: TestAccount;
let user: UserEvent;

const profile = (account: TestAccount): NostrEvent =>
  account.sign({ kind: 0, content: JSON.stringify({ name: 'Eric' }), tags: [], created_at: 1_800_000_000 });

function ActiveAccount() {
  const { user: active } = useCurrentUser();
  return <output data-testid="active-account">{active?.pubkey ?? 'none'}</output>;
}

function mount(children: React.ReactNode = <LoginArea />) {
  return render(
    <FakeRelayApp relay={relay} storageKey={STORAGE_KEY}>
      <ActiveAccount />
      {children}
    </FakeRelayApp>,
  );
}

const activeAccount = () => screen.getByTestId('active-account').textContent;

async function openMenu(name?: RegExp) {
  const trigger = name
    ? screen.getByRole('button', { name })
    : screen.getAllByRole('button').find(element => element.getAttribute('aria-haspopup') === 'menu')!;
  await user.click(trigger);
  return screen.findByRole('menu');
}

beforeEach(() => {
  localStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  A = createTestAccount();
  B = createTestAccount();
  relay.seed(profile(A), profile(B));
});
afterEach(cleanup);

describe('the account menu', () => {
  it('shows each account\'s short npub beside its name and switches to the key that was picked', async () => {
    saveLogins(STORAGE_KEY, [A, B]);
    mount();
    // Both accounts are called Eric: the name alone cannot say which one is active.
    const trigger = await screen.findByRole('button', { name: new RegExp(`Eric.*${shortNpub(A.pubkey)}`) });
    expect(trigger).toHaveTextContent(shortNpub(A.pubkey));

    const menu = await openMenu();
    expect(within(menu).getByText('Using this account').parentElement).toHaveTextContent(shortNpub(A.pubkey));
    const choice = await within(menu).findByRole('menuitem', { name: new RegExp(shortNpub(B.pubkey)) });
    expect(choice).toHaveTextContent('Eric');
    await user.click(choice);

    await waitFor(() => expect(activeAccount()).toBe(B.pubkey));
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${B.pubkey}`, `nsec:${A.pubkey}`]);
    await screen.findByRole('button', { name: new RegExp(`Eric.*${shortNpub(B.pubkey)}`) });
  });

  it('copies the full npub of the active account, and only that', async () => {
    saveLogins(STORAGE_KEY, [A, B]);
    mount();
    await screen.findByRole('button', { name: new RegExp(shortNpub(A.pubkey)) });
    const menu = await openMenu();
    await user.click(within(menu).getByRole('menuitem', { name: /copy my public key/i }));

    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(A.npub));
    expect(document.body.textContent).not.toContain('nsec1');
    // The menu stays open and confirms what happened.
    expect(await within(menu).findByRole('menuitem', { name: /public key copied/i })).toBeInTheDocument();
  });

  it('still lists the saved accounts by key when their profiles cannot be read', async () => {
    relay.beforeQuery = () => { throw new Error('relays down'); };
    saveLogins(STORAGE_KEY, [A, B]);
    mount();
    const menu = await openMenu();
    await user.click(await within(menu).findByRole('menuitem', { name: new RegExp(shortNpub(B.pubkey)) }));
    await waitFor(() => expect(activeAccount()).toBe(B.pubkey));
  });
});

describe('the navigation bar', () => {
  it('shows the short npub beside the account name and copies the full one', async () => {
    saveLogins(STORAGE_KEY, [A, B]);
    mount(<Navigation />);
    const menu = await openMenu(/account menu/i);

    expect(menu).toHaveTextContent(shortNpub(A.pubkey));
    expect(menu).not.toHaveTextContent(`${A.pubkey.slice(0, 8)}...`);
    await user.click(within(menu).getAllByRole('menuitem', { name: /copy my public key/i })[0]);
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(A.npub));
  });
});

describe('the login dialog', () => {
  it('offers logging in and key-file import before creating a new account, and says what that does', async () => {
    mount();
    await user.click(screen.getByRole('button', { name: /^log in$/i }));
    const dialog = await screen.findByRole('dialog');

    const keyField = within(dialog).getByLabelText(/secret key/i);
    const fileImport = within(dialog).getByRole('button', { name: /upload your key file/i });
    const signup = within(dialog).getByRole('button', { name: 'Create a new account' });
    const follows = (earlier: Element, later: Element) =>
      Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(keyField, signup)).toBe(true);
    expect(follows(fileImport, signup)).toBe(true);
    expect(dialog).toHaveTextContent(/generates a brand-new key: a different account/i);

    // The other ways in are still there.
    expect(within(dialog).getByRole('tab', { name: /extension/i })).toBeInTheDocument();
    expect(within(dialog).getByRole('tab', { name: /bunker/i })).toBeInTheDocument();
  });

  it('accepts a pasted key with stray whitespace, like the same key read from a file', async () => {
    saveLogins(STORAGE_KEY, [B]);
    mount();
    const menu = await openMenu();
    await user.click(within(menu).getByRole('menuitem', { name: /add another account/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText(/secret key/i));
    await user.paste(`  ${A.nsec} \t`);
    await user.click(within(dialog).getByRole('button', { name: /^log in$/i }));

    await waitFor(() => expect(activeAccount()).toBe(A.pubkey));
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${A.pubkey}`, `nsec:${B.pubkey}`]);
  });

  it('refuses something that is not a secret key and keeps the current account', async () => {
    saveLogins(STORAGE_KEY, [B]);
    mount();
    const menu = await openMenu();
    await user.click(within(menu).getByRole('menuitem', { name: /add another account/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText(/secret key/i));
    await user.paste(A.npub);
    await user.click(within(dialog).getByRole('button', { name: /^log in$/i }));

    expect(await within(dialog).findByText(/invalid secret key format/i)).toBeInTheDocument();
    expect(activeAccount()).toBe(B.pubkey);
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${B.pubkey}`]);
  });
});
