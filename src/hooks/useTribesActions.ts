import { useRef, useState } from "react";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useNostrPublish } from "@/hooks/useNostrPublish";
import { useToast } from "@/hooks/useToast";
import { useNostr } from '@nostrify/react';
import { useMutation } from '@tanstack/react-query';
import type { NostrEvent } from "@nostrify/nostrify";
import {
  JOIN_REJECTION_KIND, JOIN_REQUEST_KIND, TRIBE_KIND, authorizedRejections, tribeDTag, tribeIdOf, tribeRoleOf,
} from '@/lib/tribes';

export function useJoinTribe() {
  const { user } = useCurrentUser();
  const { nostr } = useNostr();
  const { mutateAsync: createEvent } = useNostrPublish();
  const { toast } = useToast();

  // Busy from the first tap until the request is acknowledged or refused. The checks before
  // publishing take a relay round trip, and a second tap during them must not send a second
  // request, so the guard is a ref (set at once) as well as state (for the button).
  const inFlight = useRef(false);
  const [isPending, setIsPending] = useState(false);
  // Requests this session sent, by account and tribe, shown as pending before the next read.
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());

  const joinTribe = async (tribe: NostrEvent) => {
    if (!user) {
      toast({
        title: "Error",
        description: "You must be logged in to join a tribe",
        variant: "destructive",
      });
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    setIsPending(true);

    try {
      const tribeName = tribe.tags.find(([name]) => name === 'name')?.[1] ||
                       tribe.tags.find(([name]) => name === 'd')?.[1] ||
                       'Tribe';

      const dTag = tribeDTag(tribe);
      if (!dTag) {
        throw new Error('Invalid tribe format');
      }

      const tribeId = tribeIdOf(tribe);

      // Membership comes first: the creator and anyone with a role is already in, whatever
      // old requests or rejections exist. The creator needs no `p` tag of their own.
      if (tribeRoleOf(tribe, user.pubkey)) {
        toast({
          title: "Already a Member",
          description: "You are already a member of this tribe",
          variant: "destructive",
        });
        return;
      }

      // One request for prior rejections (only from this tribe's moderators count) and pending requests
      const prior = await nostr.query([
        { kinds: [JOIN_REJECTION_KIND], '#h': [tribeId], '#p': [user.pubkey], limit: 20 },
        { kinds: [JOIN_REQUEST_KIND], '#h': [tribeId], authors: [user.pubkey], limit: 5 },
      ]);

      if (authorizedRejections(tribe, prior).has(user.pubkey)) {
        toast({
          title: "Request Previously Rejected",
          description: "Your join request was rejected. The tribe creator can still approve it.",
          variant: "destructive",
        });
        return;
      }

      if (prior.some(event => event.kind === JOIN_REQUEST_KIND && event.pubkey === user.pubkey)) {
        toast({
          title: "Request Already Pending",
          description: "You already have a pending join request for this tribe",
          variant: "destructive",
        });
        return;
      }

      // Send a join request event using NIP-29 format
      // This creates a join request that tribe admins can see and process
      await createEvent({
        kind: JOIN_REQUEST_KIND, // Join request (NIP-29)
        content: `Requesting to join ${tribeName}`,
        tags: [
          ['h', tribeId], // Group identifier
          ['p', tribe.pubkey], // Tribe creator
        ],
      });
      setSent(previous => new Set(previous).add(`${user.pubkey}:${tribeId}`));

      toast({
        title: "Join request sent",
        description: `The admins of ${tribeName} will review your request.`,
      });

    } catch (error) {
      console.error('Error joining tribe:', error);
      toast({
        title: "Error",
        description: "Failed to join tribe. Please try again.",
        variant: "destructive",
      });
    } finally {
      inFlight.current = false;
      setIsPending(false);
    }
  };

  /** Whether the current account sent a request for `tribe` from here (acknowledged by a relay). */
  const hasRequested = (tribe: NostrEvent) => !!user && sent.has(`${user.pubkey}:${tribeIdOf(tribe)}`);

  return { joinTribe, isPending, hasRequested };
}
/**
 * Change a tribe definition (kind 34550) safely:
 * - only the creator's key can replace it, so anyone else is refused instead of
 *   silently publishing a fork under their own key;
 * - the newest version is fetched first, so concurrent edits (e.g. approving two
 *   requests in a row) build on each other instead of overwriting each other.
 */
export function useUpdateTribe() {
  const { user } = useCurrentUser();
  const { nostr } = useNostr();
  const { mutateAsync: publish } = useNostrPublish();

  return useMutation({
    mutationFn: async ({ tribe, update }: {
      tribe: NostrEvent;
      update: (latest: NostrEvent) => { tags: string[][]; content?: string };
    }) => {
      if (!user || user.pubkey !== tribe.pubkey) {
        throw new Error('Only the tribe creator can change the tribe definition.');
      }
      const [latest] = await nostr.query([{
        kinds: [TRIBE_KIND], authors: [tribe.pubkey], '#d': [tribeDTag(tribe)], limit: 1,
      }]);
      const base = latest && latest.created_at >= tribe.created_at ? latest : tribe;
      const next = update(base);
      return publish({
        kind: TRIBE_KIND,
        content: next.content ?? base.content,
        tags: next.tags,
        // A replacement must be newer than the version it replaces.
        created_at: Math.max(Math.floor(Date.now() / 1000), base.created_at + 1),
      });
    },
  });
}
