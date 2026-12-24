import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { getPublicKey, nip19 } from 'nostr-tools';
import { NLogin } from '@nostrify/react/login';
import type { NostrEvent } from '@nostrify/nostrify';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, savedLoginIds, type TestAccount } from '@/test/accounts';
import { LoginArea } from '@/components/auth/LoginArea';
import { TribeCard } from '@/components/tribes/TribeCard';
import { TribeView } from '@/components/tribes/TribeView';
import { EventView } from '@/components/events/EventView';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { newTribeTags } from '@/lib/tribes';
import { tribeLinkTags } from '@/lib/contentTags';
import { shortNpub } from '@/lib/npub';

/**
 * Logging in must make that account the active one.
 *
 * A created the tribe and its event. B is a different key with the same display name.
 * Whatever is already saved on the device, the account someone has just logged into is
 * the one that is recognised and the one that signs. Every check reads the author of the
 * events the relay accepted (it verifies signatures), never a name on screen.
 */

const STORAGE_KEY = 'test:logins';
const NOW = Math.floor(Date.now() / 1000);

let relay: FakeRelay;
let A: TestAccount;
let B: TestAccount;
let tribe: NostrEvent;
let tribeId: string;
let eventId: string;
let user: UserEvent;
const spies: Array<{ mockRestore: () => void }> = [];

function profile(account: TestAccount, name: string): NostrEvent {
  return account.sign({ kind: 0, content: JSON.stringify({ name }), tags: [], created_at: NOW - 500 });
}

/** jsdom's Blob has no text(). */
function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

/** The pubkey the app would sign with right now. */
function ActiveAccount() {
  const { user: active } = useCurrentUser();
  return <output data-testid="active-account">{active?.pubkey ?? 'none'}</output>;
}

function Scene({ tribePage = false }: { tribePage?: boolean }) {
  return (
    <>
      <ActiveAccount />
      <LoginArea />
      {tribePage ? <TribeView tribeId={tribeId} /> : <TribeCard tribe={tribe} requestStatus="none" />}
      <EventView eventId={eventId} />
    </>
  );
}

function mount(scene = <Scene />) {
  return render(<FakeRelayApp relay={relay} storageKey={STORAGE_KEY}>{scene}</FakeRelayApp>);
}

const activeAccount = () => screen.getByTestId('active-account').textContent;
const expectActive = (account: { pubkey: string }) => waitFor(() => expect(activeAccount()).toBe(account.pubkey));
const joinButton = () => screen.queryByRole('button', { name: /^join$/i });

/** Open the account menu (several accounts can share a name, so it is found by its popup). */
async function openAccountMenu() {
  const trigger = await waitFor(() => {
    const button = screen.getAllByRole('button').find(element => element.getAttribute('aria-haspopup') === 'menu');
    expect(button).toBeDefined();
    return button!;
  });
  await user.click(trigger);
  return screen.findByRole('menu');
}

/** Open the login dialog from wherever the person is: logged out, or adding an account. */
async function openLoginDialog() {
  if (activeAccount() === 'none') {
    // The account area's button comes first; the event's RSVP card offers the same one.
    await user.click(screen.getAllByRole('button', { name: /^log in$/i })[0]);
  } else {
    const menu = await openAccountMenu();
    await user.click(within(menu).getByRole('menuitem', { name: /add another account/i }));
  }
  return screen.findByRole('dialog');
}

async function pasteKey(nsec: string) {
  const dialog = await openLoginDialog();
  await user.click(within(dialog).getByLabelText(/secret key/i));
  await user.paste(nsec);
  await user.click(within(dialog).getByRole('button', { name: /^log in$/i }));
}

async function uploadKeyFile(nsec: string, filename = 'nostr-nsec-key.txt') {
  await openLoginDialog();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input).not.toBeNull();
  await user.upload(input!, new File([nsec], filename, { type: 'text/plain' }));
}

/** RSVP "Going" through the event page, and return the RSVP the relay accepted. */
async function rsvpGoing(): Promise<NostrEvent> {
  const before = relay.acceptedOfKind(31925).length;
  const card = await screen.findByRole('region', { name: 'RSVP' });
  await user.click(await within(card).findByRole('button', { name: 'Going' }));
  await waitFor(() => expect(relay.acceptedOfKind(31925)).toHaveLength(before + 1));
  return relay.acceptedOfKind(31925)[before];
}

beforeEach(() => {
  localStorage.clear();
  user = userEvent.setup();
  relay = new FakeRelay();
  A = createTestAccount();
  B = createTestAccount();
  tribe = A.sign({
    kind: 34550, content: '', created_at: NOW - 400,
    tags: newTribeTags({ dTag: 'garden', creator: A.pubkey, name: 'Garden', listed: true, open: true }),
  });
  tribeId = `${A.pubkey}:garden`;
  const event = A.sign({
    kind: 36959, content: 'Bring a dish to share.', created_at: NOW - 300,
    tags: [
      ['d', 'potluck'], ...tribeLinkTags(tribeId), ['title', 'Garden potluck'],
      ['start', String(NOW + 86_400)], ['place', 'The shed'], ['visibility', 'public'],
    ],
  });
  eventId = `${A.pubkey}:potluck`;
  // Two different people who chose the same name.
  relay.seed(profile(A, 'Eric'), profile(B, 'Eric'), tribe, event);
});

afterEach(() => {
  cleanup();
  // Only the spies made here: the shared setup's browser mocks must stay in place.
  spies.splice(0).forEach(spy => spy.mockRestore());
  Reflect.deleteProperty(globalThis, 'nostr');
});

describe('logging in activates the account that was logged into', () => {
  it('B saved, A imported from a key file: A is active, is the creator, signs, and stays active', async () => {
    saveLogins(STORAGE_KEY, [B]);
    const view = mount();
    await expectActive(B);
    // B is a stranger to A's tribe.
    await waitFor(() => expect(joinButton()).toBeInTheDocument());

    await uploadKeyFile(A.nsec);
    await expectActive(A);
    await waitFor(() => expect(joinButton()).not.toBeInTheDocument());

    const rsvp = await rsvpGoing();
    expect(rsvp.pubkey).toBe(A.pubkey);
    expect(rsvp.tags).toContainEqual(['d', `rsvp-${eventId}-${A.pubkey}`]);
    // Nothing was signed with the account that was merely saved.
    expect(relay.accepted.filter(event => event.pubkey === B.pubkey)).toEqual([]);
    expect(relay.acceptedOfKind(9021)).toEqual([]);

    // The choice survives a reload: a fresh provider reads the same storage.
    view.unmount();
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${A.pubkey}`, `nsec:${B.pubkey}`]);
    mount();
    await expectActive(A);
  });

  it('B saved, A pasted: A is active, is the creator and signs; both accounts are kept', async () => {
    saveLogins(STORAGE_KEY, [B]);
    const view = mount();
    await expectActive(B);

    await pasteKey(A.nsec);
    await expectActive(A);
    await waitFor(() => expect(joinButton()).not.toBeInTheDocument());

    const rsvp = await rsvpGoing();
    expect(rsvp.pubkey).toBe(A.pubkey);
    expect(relay.accepted.filter(event => event.pubkey === B.pubkey)).toEqual([]);

    await waitFor(() => expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${A.pubkey}`, `nsec:${B.pubkey}`]));
    view.unmount();
    mount();
    await expectActive(A);
  });

  it('A and B saved, active A imported again: one entry, A stays first, switching to B still works', async () => {
    saveLogins(STORAGE_KEY, [A, B]);
    mount();
    await expectActive(A);

    await pasteKey(A.nsec);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await expectActive(A);
    await waitFor(() => expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${A.pubkey}`, `nsec:${B.pubkey}`]));

    // Manual switching is unchanged: the other saved account is one tap away, named by its key.
    const menu = await openAccountMenu();
    await user.click(await within(menu).findByRole('menuitem', { name: new RegExp(shortNpub(B.pubkey)) }));
    await expectActive(B);
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${B.pubkey}`, `nsec:${A.pubkey}`]);
    await waitFor(() => expect(joinButton()).toBeInTheDocument());
  });

  it('extension: a failed attempt changes nothing, a successful one is selected and survives a later failure', async () => {
    const E = createTestAccount();
    const extension = {
      getPublicKey: vi.fn<() => Promise<string>>(),
      signEvent: async (template: Parameters<TestAccount['sign']>[0]) => E.sign(template),
    };
    Object.assign(globalThis, { nostr: extension });
    saveLogins(STORAGE_KEY, [B]);
    mount();
    await expectActive(B);

    const attempt = async () => {
      const dialog = await openLoginDialog();
      await user.click(within(dialog).getByRole('button', { name: /login with extension/i }));
    };

    // The person dismisses the extension prompt: B stays active.
    extension.getPublicKey.mockRejectedValueOnce(new Error('User rejected'));
    await attempt();
    await screen.findByText('User rejected');
    expect(activeAccount()).toBe(B.pubkey);
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${B.pubkey}`]);
    await user.keyboard('{Escape}');

    extension.getPublicKey.mockResolvedValueOnce(E.pubkey);
    await attempt();
    await expectActive(E);
    await waitFor(() => expect(savedLoginIds(STORAGE_KEY)).toEqual([`extension:${E.pubkey}`, `nsec:${B.pubkey}`]));
    const rsvp = await rsvpGoing();
    expect(rsvp.pubkey).toBe(E.pubkey);

    extension.getPublicKey.mockRejectedValueOnce(new Error('User rejected'));
    await attempt();
    await screen.findByText('User rejected');
    expect(activeAccount()).toBe(E.pubkey);
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`extension:${E.pubkey}`, `nsec:${B.pubkey}`]);
  });

  it('bunker: a failed attempt changes nothing, a successful one is selected and survives a later failure', async () => {
    const K = createTestAccount();
    const client = createTestAccount();
    // The remote signer handshake is the only part replaced; the hook and provider are real.
    const connect = vi.spyOn(NLogin, 'fromBunker');
    spies.push(connect);
    const uri = `bunker://${K.pubkey}?relay=wss://bunker.invalid`;
    saveLogins(STORAGE_KEY, [B]);
    mount();
    await expectActive(B);

    const attempt = async () => {
      const dialog = await openLoginDialog();
      await user.click(within(dialog).getByRole('tab', { name: /bunker/i }));
      await user.click(within(dialog).getByLabelText(/bunker uri/i));
      await user.paste(uri);
      await user.click(within(dialog).getByRole('button', { name: /login with bunker/i }));
    };

    connect.mockRejectedValueOnce(new Error('timeout'));
    await attempt();
    await screen.findByText(/failed to connect to bunker/i);
    expect(activeAccount()).toBe(B.pubkey);
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${B.pubkey}`]);
    await user.keyboard('{Escape}');

    connect.mockResolvedValueOnce(new NLogin('bunker', K.pubkey, {
      bunkerPubkey: K.pubkey, clientNsec: client.nsec as `nsec1${string}`, relays: ['wss://bunker.invalid'],
    }));
    await attempt();
    await expectActive(K);
    await waitFor(() => expect(savedLoginIds(STORAGE_KEY)).toEqual([`bunker:${K.pubkey}`, `nsec:${B.pubkey}`]));

    connect.mockRejectedValueOnce(new Error('timeout'));
    await attempt();
    await screen.findByText(/failed to connect to bunker/i);
    expect(activeAccount()).toBe(K.pubkey);
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`bunker:${K.pubkey}`, `nsec:${B.pubkey}`]);
  });

  it('B saved, signup creates a new account: its profile is signed by the new key and B is untouched', async () => {
    const savedProfileOfB = relay.all().find(event => event.kind === 0 && event.pubkey === B.pubkey)!;
    // Capture the downloaded key file instead of letting jsdom try to navigate to it.
    const downloads: Blob[] = [];
    Object.assign(URL, {
      createObjectURL: (blob: Blob) => { downloads.push(blob); return 'blob:test'; },
      revokeObjectURL: () => undefined,
    });
    spies.push(vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined));
    saveLogins(STORAGE_KEY, [B]);
    mount();
    await expectActive(B);

    const login = await openLoginDialog();
    await user.click(within(login).getByRole('button', { name: 'Create a new account' }));
    await user.click(await screen.findByRole('button', { name: /get started/i }));
    await user.click(await screen.findByRole('button', { name: /generate my secret key/i }));
    await user.click(await screen.findByRole('button', { name: /download as file/i }, { timeout: 5000 }));
    await user.click(await screen.findByRole('button', { name: /continue/i }));
    await user.click(await screen.findByLabelText(/display name/i));
    await user.paste('Eric');
    await user.click(screen.getByRole('button', { name: /create profile/i }));

    await waitFor(() => expect(relay.acceptedOfKind(0)).toHaveLength(1));
    const [written] = relay.acceptedOfKind(0);

    // The new account is whoever holds the key in the downloaded file.
    expect(downloads).toHaveLength(1);
    const decoded = nip19.decode((await readText(downloads[0])).trim());
    if (decoded.type !== 'nsec') throw new Error('The backup file does not hold a secret key');
    const created = getPublicKey(decoded.data);

    expect(created).not.toBe(B.pubkey);
    expect(written.pubkey).toBe(created);
    expect(JSON.parse(written.content)).toEqual({ name: 'Eric' });
    await expectActive({ pubkey: created });
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${created}`, `nsec:${B.pubkey}`]);
    // B's own profile is still the one B published.
    expect(relay.all().filter(event => event.kind === 0 && event.pubkey === B.pubkey)).toEqual([savedProfileOfB]);
    expect(relay.accepted.filter(event => event.pubkey === B.pubkey)).toEqual([]);
  }, 20_000);
});

describe('what already worked keeps working', () => {
  it('a first login with A alone recognises the creator', async () => {
    mount();
    expect(activeAccount()).toBe('none');
    await pasteKey(A.nsec);
    await expectActive(A);
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${A.pubkey}`]);
    expect(joinButton()).not.toBeInTheDocument();
    expect((await rsvpGoing()).pubkey).toBe(A.pubkey);
  });

  it('logging out removes only the active account and falls back to the next one', async () => {
    saveLogins(STORAGE_KEY, [A, B]);
    mount();
    await expectActive(A);

    await user.click(within(await openAccountMenu()).getByRole('menuitem', { name: /log out/i }));
    await expectActive(B);
    expect(savedLoginIds(STORAGE_KEY)).toEqual([`nsec:${B.pubkey}`]);

    await user.click(within(await openAccountMenu()).getByRole('menuitem', { name: /log out/i }));
    await waitFor(() => expect(activeAccount()).toBe('none'));
    expect(savedLoginIds(STORAGE_KEY)).toEqual([]);
    // Logged out: the account area and the event's RSVP card both offer login.
    expect(screen.getAllByRole('button', { name: /^log in$/i }).length).toBeGreaterThan(0);
  });

  it('switching accounts with a tribe and an event open changes who is recognised and who signs', async () => {
    saveLogins(STORAGE_KEY, [A, B]);
    mount(<Scene tribePage />);
    await expectActive(A);
    await screen.findByRole('tab', { name: /admin/i });
    expect((await rsvpGoing()).pubkey).toBe(A.pubkey);

    const menu = await openAccountMenu();
    await user.click(await within(menu).findByRole('menuitem', { name: new RegExp(shortNpub(B.pubkey)) }));
    await expectActive(B);
    // Same name, different key: no admin rights, and A's answer is not B's.
    await waitFor(() => expect(screen.queryByRole('tab', { name: /admin/i })).not.toBeInTheDocument());
    expect(await screen.findByRole('button', { name: /join tribe/i })).toBeInTheDocument();

    const rsvp = await rsvpGoing();
    expect(rsvp.pubkey).toBe(B.pubkey);
    expect(rsvp.tags).toContainEqual(['d', `rsvp-${eventId}-${B.pubkey}`]);
    expect(relay.acceptedOfKind(31925).map(event => event.pubkey)).toEqual([A.pubkey, B.pubkey]);
  });
});
