import { Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAdvertiseInboxRelay, useInboxRelays } from '@/hooks/useInboxRelays';
import { supportsNip17 } from '@/lib/nip17';

const host = (url: string) => url.replace(/^wss:\/\//, '').replace(/\/$/, '');

interface PrivateInboxSetupProps {
  /** What the inbox is needed for, completing "…so guests cannot <purpose>". */
  purpose: string;
  /** Look the inbox up only while this is true (e.g. once a section is opened). */
  enabled?: boolean;
}

/**
 * Whether the logged-in person can receive private (NIP-17) messages, and a button to set
 * that up when they cannot. Pressing the button is the only thing here that publishes.
 */
export function PrivateInboxSetup({ purpose, enabled = true }: PrivateInboxSetupProps) {
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const inbox = useInboxRelays(user?.pubkey, enabled);
  const advertise = useAdvertiseInboxRelay();
  if (!user) return null;

  if (!supportsNip17(user.signer)) {
    return (
      <p className="text-xs text-muted-foreground" role="note">
        Your login method has no NIP-44 encryption, so you cannot read private (NIP-17) messages here and guests cannot {purpose}.
      </p>
    );
  }
  if (inbox.data === undefined) {
    return inbox.isError ? (
      <div className="flex flex-wrap items-center gap-2 text-xs" role="alert">
        <span>Could not check your private inbox ({inbox.error.message}). That is not the same as having none.</span>
        <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => inbox.refetch()} disabled={inbox.isFetching}>
          <RefreshCw className={`mr-1 h-3 w-3 ${inbox.isFetching ? 'animate-spin' : ''}`} /> Check again
        </Button>
      </div>
    ) : (
      <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Checking your private inbox…
      </p>
    );
  }
  if (inbox.data.length) {
    return (
      <p className="text-xs text-muted-foreground" role="status">
        Private messages reach you at {inbox.data.map(host).join(', ')}.
      </p>
    );
  }
  return (
    <div className="space-y-2 rounded-md border border-dashed p-3 text-xs" role="group" aria-label="Private inbox">
      <p>
        You have not set up a private inbox (NIP-17), so guests cannot {purpose}.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={() => advertise.mutate(config.relayUrl)} disabled={advertise.isPending}>
          {advertise.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
          Use {host(config.relayUrl)} as my private inbox
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => inbox.refetch()} disabled={inbox.isFetching}>
          Check again
        </Button>
      </div>
      <p className="text-muted-foreground">
        This publishes a public list (kind 10050) saying where private messages for you should be sent. The messages stay encrypted. Anything already on your list is kept.
      </p>
      {advertise.isError && <p className="text-destructive" role="alert">{advertise.error.message}</p>}
    </div>
  );
}
