import { useNostr } from '@nostrify/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { forgetInboxLookup, lookupInboxes } from '@/lib/dmDelivery';
import { inboxRelaysFrom } from '@/lib/nip17';

const inboxKey = (pubkey: string | undefined) => ['inbox-relays', pubkey] as const;

/**
 * The NIP-17 inbox relays someone advertises (kind 10050). An empty list means the lookup
 * worked and they advertise none; a lookup that failed is an error, never an empty list.
 *
 * "None" is never taken as settled: it is stale at once, so the next look (or "Check again")
 * asks the relays, because the person may have set an inbox up in the meantime.
 */
export function useInboxRelays(pubkey: string | undefined, enabled = true) {
  const { nostr } = useNostr();
  return useQuery<string[], Error>({
    queryKey: inboxKey(pubkey),
    enabled: !!pubkey && enabled,
    staleTime: query => (query.state.data?.length ? 60_000 : 0),
    queryFn: async ({ signal }) => {
      const lookup = (await lookupInboxes(nostr, [pubkey!], signal)).get(pubkey!)!;
      if (lookup.status === 'failed') throw new Error(lookup.error);
      return lookup.status === 'found' ? lookup.relays : [];
    },
  });
}

/**
 * Add one relay to the logged-in person's inbox list. Only ever run from a button the person
 * presses: nothing here is published on its own.
 *
 * The current list is read first and everything in it is kept. If it cannot be read, nothing
 * is published, so a list that exists is never replaced by a shorter one unseen.
 */
export function useAdvertiseInboxRelay() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (relay: string): Promise<string[]> => {
      if (!user) throw new Error('You must be logged in.');
      if (!relay.startsWith('wss://')) throw new Error('An inbox relay must be a wss:// address.');
      const author = user.pubkey;
      const lists = await nostr.query([{ kinds: [10050], authors: [author], limit: 1 }], { signal: AbortSignal.timeout(5000) })
        .catch((error: unknown) => {
          throw new Error(`Your current inbox list could not be read (${error instanceof Error ? error.message : String(error)}), so nothing was changed.`);
        });
      const current = lists
        .filter(list => list.kind === 10050 && list.pubkey === author)
        .sort((a, b) => b.created_at - a.created_at)[0];
      const kept = current?.tags ?? [];
      if (!kept.some(([name, url]) => name === 'relay' && url === relay)) {
        const signed = await publish({
          kind: 10050,
          content: current?.content ?? '',
          tags: [...kept, ['relay', relay]],
          created_at: Math.max(Math.floor(Date.now() / 1000), (current?.created_at ?? 0) + 1),
        });
        // The answer a moment ago was "none": that is no longer true.
        forgetInboxLookup(nostr, author);
        return inboxRelaysFrom([signed]).get(author) ?? [];
      }
      return inboxRelaysFrom([current]).get(author) ?? [];
    },
    onSuccess: (relays) => {
      if (!user) return;
      queryClient.setQueryData(inboxKey(user.pubkey), relays);
      // Messages reads the advertised inbox too.
      void queryClient.invalidateQueries({ queryKey: ['nip17-inbox'] });
    },
  });
}
