import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NostrEvent } from '@nostrify/nostrify';
import type { MessageDelivery } from '@/lib/dmDelivery';

const ME = 'a'.repeat(64);
const PARTNER = 'b'.repeat(64);

// Every relay read fails; the signer has no NIP-44, so only NIP-04 history is attempted
vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: { query: async () => { throw new Error('relays down'); } } }),
}));
vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: ME, signer: { nip04: { decrypt: async () => '' } } } }),
}));
vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ config: { relayUrl: 'wss://relay.example' }, presetRelays: [] }),
}));

const { useConversations, useDirectMessages } = await import('./useDirectMessages');

const failed: MessageDelivery = {
  prepared: { protocol: 'nip04', sender: ME, recipient: PARTNER, text: 'see you at 6', event: { id: 'f'.repeat(64), created_at: 1_800_000_000 } as NostrEvent },
  recipient: { status: 'failed', error: 'timed out' },
  senderCopy: null,
};

/** A private RSVP note the organizer's inbox refused: NIP-17 only, under the inbox-only policy. */
const privateNote: MessageDelivery = {
  prepared: {
    protocol: 'nip17', sender: ME, recipient: PARTNER,
    rumor: { id: 'e'.repeat(64), pubkey: ME, kind: 14, created_at: 1_800_000_100, tags: [['p', PARTNER]], content: 'Private RSVP message: Repair café' },
    recipientWrap: { id: '1'.repeat(64) } as NostrEvent,
    senderWrap: { id: '2'.repeat(64) } as NostrEvent,
  },
  recipient: { status: 'failed', reason: 'no-inbox', error: 'they have not set up a private inbox (NIP-17), so nothing was sent' },
  senderCopy: { status: 'pending' },
  policy: 'nip17-inbox',
};

function wrapper(outbox: MessageDelivery[] = [failed]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['dm-outbox', ME], outbox);
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('messages sent this session', () => {
  it('stay visible with their retry state when history reads fail', async () => {
    const { result } = renderHook(() => useDirectMessages(PARTNER), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0]).toMatchObject({ content: 'see you at 6', isFromMe: true, delivery: failed });
  });

  it('show an undelivered private RSVP note in the conversation, with its delivery rule, ready to retry there', async () => {
    const { result } = renderHook(() => useDirectMessages(PARTNER), { wrapper: wrapper([failed, privateNote]) });

    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.data?.map(message => message.content)).toEqual(['see you at 6', 'Private RSVP message: Repair café']);
    // The conversation hands the retry the same delivery: the policy travels with it.
    expect(result.current.data?.[1]).toMatchObject({ isFromMe: true, protocol: 'nip17', delivery: privateNote });
    expect(result.current.data?.[1].delivery?.policy).toBe('nip17-inbox');
  });

  it('keep a conversation started this session in the list when history reads fail', async () => {
    const { result } = renderHook(() => useConversations(), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.data).toEqual([{ pubkey: PARTNER, lastMessageAt: 1_800_000_000 }]);
  });
});
