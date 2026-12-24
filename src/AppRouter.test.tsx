import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FakeRelay } from '@/test/fakeRelay';
import { FakeRelayApp } from '@/test/FakeRelayApp';
import { createTestAccount, saveLogins, type TestAccount } from '@/test/accounts';
import { newTribeTags } from '@/lib/tribes';
import AppRouter from './AppRouter';

/** The route table and the navigation links, in the real router, against a fake relay. */

const STORAGE_KEY = 'test:routes';
const NOW = Math.floor(Date.now() / 1000);

let relay: FakeRelay;
let A: TestAccount;

function open(path: string) {
  window.history.pushState({}, '', path);
  return render(
    <FakeRelayApp relay={relay} storageKey={STORAGE_KEY} router={false}>
      <AppRouter />
    </FakeRelayApp>,
  );
}

const villageHeading = (name = '🏘️ Village') => screen.findByRole('heading', { level: 1, name });
const navLink = (name: string) => screen.queryAllByRole('link', { name });

beforeEach(() => {
  localStorage.clear();
  relay = new FakeRelay();
  A = createTestAccount();
  relay.seed(A.sign({
    kind: 34550, content: '', created_at: NOW - 400,
    tags: newTribeTags({ dTag: 'garden', creator: A.pubkey, name: 'Garden', listed: true, open: true }),
  }));
});

afterEach(() => {
  cleanup();
  window.history.pushState({}, '', '/');
});

describe('the front page', () => {
  it('is the village feed for a guest, with one Village link and no Home link', async () => {
    open('/');
    await villageHeading();

    expect(navLink('Village')).toHaveLength(1);
    expect(navLink('Village')[0]).toHaveAttribute('href', '/');
    expect(navLink('Village')[0]).toHaveAttribute('aria-current', 'page');
    expect(navLink('Home')).toEqual([]);
    expect(navLink('Tribes')).toHaveLength(1);
    expect(navLink('About')).toHaveLength(1);
    // Account-only destinations are not offered to a guest.
    expect(navLink('My Tribes')).toEqual([]);
    expect(navLink('Messages')).toEqual([]);
    expect(navLink('Tribes')[0]).not.toHaveAttribute('aria-current');
  });

  it('is the village feed for a signed-in user too, with the dashboard one link away', async () => {
    saveLogins(STORAGE_KEY, [A]);
    open('/');
    await villageHeading();
    expect(screen.queryByText('Your Communities')).not.toBeInTheDocument();

    await waitFor(() => expect(navLink('My Tribes')).toHaveLength(1));
    expect(navLink('Messages')).toHaveLength(1);
    expect(navLink('Village')).toHaveLength(1);

    await userEvent.setup().click(navLink('My Tribes')[0]);
    expect(await screen.findByText('Your Communities')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/my-tribes');
    // The tribe A created is on the dashboard, with the existing way to create another.
    expect(await screen.findByRole('heading', { name: 'Garden' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create Tribe' })).toBeInTheDocument();
    expect(navLink('My Tribes')[0]).toHaveAttribute('aria-current', 'page');
    expect(navLink('Village')[0]).not.toHaveAttribute('aria-current');
  });
});

describe('links that already existed', () => {
  it.each(['/village', '/village/east-side'])('%s still opens the village feed, with Village active', async (path) => {
    open(path);
    await villageHeading(path === '/village' ? '🏘️ Village' : '🏘️ east-side Village');
    expect(navLink('Village')[0]).toHaveAttribute('aria-current', 'page');
    expect(window.location.pathname).toBe(path);
  });

  it('/about and /tribes still open their pages, and Village is not marked active there', async () => {
    const about = open('/about');
    await waitFor(() => expect(navLink('About')[0]).toHaveAttribute('aria-current', 'page'));
    expect(navLink('Village')[0]).not.toHaveAttribute('aria-current');
    expect(screen.queryByRole('heading', { level: 1, name: '🏘️ Village' })).not.toBeInTheDocument();
    about.unmount();

    open('/tribes');
    expect(await screen.findByRole('heading', { level: 1, name: /browse tribes/i })).toBeInTheDocument();
    expect(navLink('Tribes')[0]).toHaveAttribute('aria-current', 'page');
    expect(navLink('Village')[0]).not.toHaveAttribute('aria-current');
  });

  it('a tribe link still opens the tribe', async () => {
    open(`/tribe/${A.pubkey}:garden`);
    expect(await screen.findByRole('heading', { name: 'Garden' })).toBeInTheDocument();
  });

  it('/my-tribes asks a guest to log in instead of showing someone\'s dashboard', async () => {
    open('/my-tribes');
    const main = await screen.findByRole('main');
    expect(await within(main).findByRole('heading', { name: 'My Tribes' })).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: /^log in$/i })).toBeInTheDocument();
    expect(within(main).getByRole('link', { name: 'Browse public tribes' })).toHaveAttribute('href', '/tribes');
  });
});
