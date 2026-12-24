import { useNostr } from '@nostrify/react';
import { useNostrLogin } from '@nostrify/react/login';
import { useQuery } from '@tanstack/react-query';
import { NSchema as n, NostrEvent, NostrMetadata } from '@nostrify/nostrify';

export interface Account {
  id: string;
  pubkey: string;
  event?: NostrEvent;
  metadata: NostrMetadata;
}

export function useLoggedInAccounts() {
  const { nostr } = useNostr();
  const { logins, setLogin, removeLogin } = useNostrLogin();

  const { data: authors = [] } = useQuery({
    queryKey: ['logins', logins.map((l) => l.id).join(';')],
    queryFn: async ({ signal }) => {
      const events = await nostr.query(
        [{ kinds: [0], authors: logins.map((l) => l.pubkey) }],
        { signal },
      );

      return logins.map(({ id, pubkey }): Account => {
        const event = events.find((e) => e.pubkey === pubkey);
        try {
          const metadata = n.json().pipe(n.metadata()).parse(event?.content);
          return { id, pubkey, metadata, event };
        } catch {
          return { id, pubkey, metadata: {}, event };
        }
      });
    },
    retry: 3,
  });

  // Accounts are the saved logins, identified by their key. A profile is added when it
  // has loaded, so the list never depends on a relay read succeeding.
  const account = ({ id, pubkey }: { id: string; pubkey: string }): Account => {
    const author = authors.find((a) => a.id === id);
    return { metadata: {}, ...author, id, pubkey };
  };

  // Current user is the first login
  const currentUser: Account | undefined = logins[0] ? account(logins[0]) : undefined;

  // Other users are all logins except the current one
  const otherUsers = logins.slice(1).map(account);

  return {
    authors,
    currentUser,
    otherUsers,
    setLogin,
    removeLogin,
  };
}