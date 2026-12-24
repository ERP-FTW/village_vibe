import { useNostr } from '@nostrify/react';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { NostrEvent, NStore } from '@nostrify/nostrify';
import {
  JOIN_REJECTION_KIND, JOIN_REQUEST_KIND, tribeIdOf, tribeMembers, tribeRequestStatuses, tribeRoleOf,
  type TribeRequestStatus,
} from '@/lib/tribes';
import { tribesById } from '@/lib/eventVisibility';

export type { TribeRequestStatus };

/**
 * What a tribe card shows for the viewer's join request. Besides the three known statuses:
 * `checking` while the requests are being read, and `unknown` when that read failed.
 * Neither is the same as having no request, so neither offers Join.
 */
export type TribeCardRequestState = TribeRequestStatus | 'checking' | 'unknown';

// Hook to get tribes (communities) that the user belongs to
export function useMyTribes(pubkey?: string) {
  const { nostr } = useNostr();

  return useQuery({
    queryKey: ['my-tribes', pubkey],
    queryFn: async (c) => {
      if (!pubkey) return [];

      const { signal } = c;

      // One request for the tribes that list this key as a member and the tribes it
      // created. A creator is a member of their own tribe even when the definition
      // carries no `p` tag for them, which the `#p` filter alone would miss.
      const events = await nostr.query([
        { kinds: [34550], '#p': [pubkey], limit: 50 },
        { kinds: [34550], authors: [pubkey], limit: 50 },
      ], { signal });

      // One entry per tribe address (creator and d tag together), newest definition kept.
      return [...tribesById(events.filter(validateTribeEvent)).values()]
        .filter(tribe => tribeRoleOf(tribe, pubkey))
        .sort((a, b) => b.created_at - a.created_at);
    },
    enabled: !!pubkey,
  });
}

// Hook to get all public tribes
export function usePublicTribes() {
  const { nostr } = useNostr();

  return useQuery({
    queryKey: ['public-tribes'],
    queryFn: async (c) => {
      const { signal } = c;

      const events = await nostr.query([
        {
          kinds: [34550], // Community Definition (NIP-72)
          '#t': ['tribe'], // Filter for tribe communities
          limit: 50,
        }
      ], { signal });

      // Unlisted tribes (legacy `private` flag) are left out of discovery; they remain public on relays.
      return events.filter(event => validateTribeEvent(event) && !event.tags.some(([name]) => name === 'private'));
    },
  });
}

/** Shared query definition so feeds can reuse the cached tribe definition. */
export function tribeQueryOptions(nostr: NStore, tribeId: string) {
  return queryOptions({
    queryKey: ['tribe', tribeId],
    queryFn: async ({ signal }): Promise<NostrEvent | null> => {
      const [pubkey, ...parts] = tribeId.split(':');
      const identifier = parts.join(':');
      if (!/^[0-9a-f]{64}$/.test(pubkey) || !identifier) return null;
      const [tribe] = await nostr.query([{
        kinds: [34550], authors: [pubkey], '#d': [identifier], limit: 1,
      }], { signal });
      return tribe ?? null;
    },
  });
}

// Hook to get a specific tribe by its coordinates
export function useTribe(tribeId: string) {
  const { nostr } = useNostr();
  return useQuery({ ...tribeQueryOptions(nostr, tribeId), enabled: tribeId.includes(':') });
}

// Hook to get tribe name from tribe tag value
export function useTribeName(tribeTag?: string, memberPubkey?: string) {
  const { nostr } = useNostr();

  return useQuery({
    queryKey: ['tribe-name', tribeTag],
    queryFn: async ({ signal }) => {
      if (!tribeTag) return [];
      // Content only carries the tribe's d tag, so several tribes can match.
      const events = await nostr.query([{ kinds: [34550], '#d': [tribeTag], limit: 10 }], { signal });
      return events.filter(validateTribeEvent);
    },
    // Prefer the tribe the content's author actually belongs to, then the newest.
    select: (candidates: NostrEvent[]) => {
      const tribe = [...candidates]
        .sort((a, b) => b.created_at - a.created_at)
        .sort((a, b) => Number(!!memberPubkey && tribeMembers(b).has(memberPubkey)) - Number(!!memberPubkey && tribeMembers(a).has(memberPubkey)))[0];
      if (!tribe) return null;
      return { name: tribe.tags.find(([name]) => name === 'name')?.[1] || tribeTag || '', tribe };
    },
    enabled: !!tribeTag,
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });
}

/**
 * The viewer's join-request status for every tribe on a page, from one batched read, so
 * no card queries on its own.
 *
 * The read fetches the viewer's own requests (9021) and the rejections naming them (9022).
 * Statuses are derived from those and from the definitions as they are now, so a membership
 * or moderator change shows without reading the requests again. `statusOf` never reports
 * `none` while the read is in flight or after it failed; `retry` runs it again.
 */
export function useTribesCardStatuses(tribes: NostrEvent[], userPubkey?: string) {
  const { nostr } = useNostr();
  const tribeIds = [...new Set(tribes.map(tribeIdOf))].sort();

  const query = useQuery({
    queryKey: ['tribes-card-statuses', tribeIds.join(','), userPubkey],
    queryFn: async (c) => {
      if (!userPubkey || tribeIds.length === 0) return [];

      // One request for both join requests (9021) and rejections (9022)
      return nostr.query(
        [
          {
            kinds: [JOIN_REQUEST_KIND], // join requests authored by user
            authors: [userPubkey],
            '#h': tribeIds,
            limit: 200,
          },
          {
            kinds: [JOIN_REJECTION_KIND], // rejections targeting user
            '#p': [userPubkey],
            '#h': tribeIds,
            limit: 200,
          },
        ],
        { signal: c.signal },
      );
    },
    enabled: !!userPubkey && tribeIds.length > 0,
  });

  const statuses = useMemo(
    () => (userPubkey && query.data ? tribeRequestStatuses(tribes, query.data, userPubkey) : undefined),
    [tribes, query.data, userPubkey],
  );

  const statusOf = (tribe: NostrEvent): TribeCardRequestState => {
    if (!userPubkey) return 'none';
    if (statuses) return statuses.get(tribeIdOf(tribe)) ?? 'none';
    return query.isError ? 'unknown' : 'checking';
  };

  return { statusOf, retry: () => { void query.refetch(); }, isError: query.isError && !statuses };
}

// Validate tribe event structure
export function validateTribeEvent(event: NostrEvent): boolean {
  if (event.kind !== 34550) return false;

  const dTag = event.tags.find(([name]) => name === 'd')?.[1];
  const _nameTag = event.tags.find(([name]) => name === 'name')?.[1];

  // Must have d tag and either name tag or use d tag as name
  if (!dTag) return false;

  return true;
}