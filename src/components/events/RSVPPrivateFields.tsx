import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { UseQueryResult } from '@tanstack/react-query';
import { ChevronDown, Loader2, Lock, RefreshCw, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PrivateInboxSetup } from '@/components/events/PrivateInboxSetup';
import type { MessageDelivery } from '@/lib/dmDelivery';
import { npubOf, shortNpub } from '@/lib/npub';
import { MAX_PRIVATE_NOTE } from '@/lib/privateRsvp';

/** Why a private message can or cannot be sent to the organizer right now. */
export type PrivateChannel =
  | { state: 'ready' }
  | { state: 'checking' }
  | { state: 'unsupported' }
  | { state: 'no-inbox' }
  | { state: 'lookup-failed'; error: string };

export function privateChannelOf(canEncrypt: boolean, inbox: Pick<UseQueryResult<string[], Error>, 'data' | 'error' | 'isError'>): PrivateChannel {
  if (!canEncrypt) return { state: 'unsupported' };
  if (inbox.data === undefined) return inbox.isError ? { state: 'lookup-failed', error: inbox.error?.message ?? 'no answer' } : { state: 'checking' };
  return inbox.data.length ? { state: 'ready' } : { state: 'no-inbox' };
}

interface PrivateNoteSectionProps {
  hostPubkey: string;
  hostName: string;
  channel: PrivateChannel;
  onCheckAgain: () => void;
  checking: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  note: string;
  onNoteChange: (note: string) => void;
  disabled?: boolean;
  /** Rendered above the note once the channel is ready (the organizer's questions). */
  children?: ReactNode;
  title?: string;
}

/**
 * What an attendee can tell the organizer alone. It opens on request, and only then is the
 * organizer's inbox looked up. Where a private message cannot be delivered, it says why and
 * offers no field: the text is never sent a less private way.
 */
export function PrivateNoteSection({
  hostPubkey, hostName, channel, onCheckAgain, checking, open, onOpenChange, note, onNoteChange, disabled, children,
  title = 'Private note to organizer (optional)',
}: PrivateNoteSectionProps) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="rounded-md border">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" className="h-auto w-full justify-between whitespace-normal px-3 py-2 text-left text-sm font-medium">
          <span className="flex items-center gap-2"><Lock className="h-4 w-4 shrink-0" aria-hidden="true" />{title}</span>
          <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 px-3 pb-3">
        <p className="text-xs text-muted-foreground">
          Goes only to the organizer: <span className="font-medium text-foreground">{hostName}</span>{' '}
          <span className="font-mono">{shortNpub(hostPubkey)}</span>
        </p>
        {channel.state === 'ready' ? (
          <>
            {children}
            <div className="space-y-2">
              <Label htmlFor="rsvp-private-note">Private note to organizer</Label>
              <Textarea
                id="rsvp-private-note"
                value={note}
                onChange={(e) => onNoteChange(e.target.value)}
                placeholder="Anything only the organizer should know"
                rows={2}
                maxLength={MAX_PRIVATE_NOTE}
                disabled={disabled}
                aria-describedby="rsvp-private-help"
              />
            </div>
            <p id="rsvp-private-help" className="text-xs text-muted-foreground">
              Sent as one encrypted message (NIP-17) when you pick an answer below. It is not part of your public RSVP.
              Sending again later adds a new message; earlier ones stay as they are.
            </p>
          </>
        ) : channel.state === 'checking' ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Checking whether the organizer can receive private messages…
          </p>
        ) : channel.state === 'unsupported' ? (
          <p className="text-xs" role="note">
            Your login method has no NIP-44 encryption, so this account cannot send a private (NIP-17) message.
            It is never sent a less private way. Your RSVP itself still works.
          </p>
        ) : (
          <div className="space-y-2 text-xs" role="alert">
            {channel.state === 'no-inbox' ? (
              <p>
                {hostName} has not set up a private inbox (NIP-17), so there is nowhere private to deliver this, and it is never sent a less private way.
                They can set one up on this event's page (“Private replies from guests”) or in any app with NIP-17 inbox settings.
              </p>
            ) : (
              <p>
                Could not look up the organizer's private inbox ({channel.error}). That is different from them not having one: try again in a moment.
              </p>
            )}
            <Button type="button" size="sm" variant="outline" className="h-7" onClick={onCheckAgain} disabled={checking}>
              <RefreshCw className={`mr-1 h-3 w-3 ${checking ? 'animate-spin' : ''}`} /> Check again
            </Button>
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One try at sending the private part of an RSVP, kept in memory only. */
export interface PrivateAttempt {
  /** The composed message, so a try that never got as far as signing can be made again. */
  text: string;
  /** Whether a public RSVP was written in the same submit. */
  withRsvp: boolean;
  /** The signed message and what happened to each copy; absent if it could not be prepared. */
  delivery?: MessageDelivery;
  error?: string;
}

interface PrivateMessageStatusProps {
  attempt: PrivateAttempt;
  hostPubkey: string;
  hostName: string;
  onRetry: () => void;
  retrying: boolean;
}

/** What happened to the private message, and the one action that completes it. */
export function PrivateMessageStatus({ attempt, hostPubkey, hostName, onRetry, retrying }: PrivateMessageStatusProps) {
  const { delivery } = attempt;
  const conversation = `/messages?with=${npubOf(hostPubkey)}`;
  const retry = (label: string) => (
    <Button type="button" size="sm" variant="secondary" className="h-7" onClick={onRetry} disabled={retrying}>
      {retrying ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RotateCcw className="mr-1 h-3 w-3" />}
      {label}
    </Button>
  );

  if (!delivery || delivery.recipient.status !== 'delivered') {
    const recipient = delivery?.recipient;
    const reason = !delivery
      ? attempt.error ?? 'It could not be encrypted or signed.'
      : recipient?.status !== 'failed'
        ? 'It has not been sent yet.'
        : recipient.reason === 'no-inbox'
          ? `${hostName} has not set up a private inbox (NIP-17), so there is nowhere private to deliver it. It was not sent any other way.`
          : recipient.reason === 'lookup-failed'
            ? `The organizer's private inbox could not be looked up, which is different from them not having one (${recipient.error}).`
            : `The organizer's inbox relays did not accept it (${recipient.error}).`;
    return (
      <div className="space-y-2 rounded-md border border-destructive/50 p-3 text-sm" role="alert">
        <p className="font-medium">{attempt.withRsvp ? 'RSVP saved. ' : ''}Private message not sent.</p>
        <p className="text-xs">{reason}</p>
        <div className="flex flex-wrap items-center gap-2">
          {retry('Retry private message')}
          <span className="text-xs text-muted-foreground">Only the private message is sent again{attempt.withRsvp ? ', not your RSVP' : ''}.</span>
        </div>
      </div>
    );
  }

  const copy = delivery.senderCopy;
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm" role="status">
      {copy?.status === 'failed' ? (
        <>
          <p className="font-medium">Private message delivered: the organizer's inbox accepted it.</p>
          <p className="text-xs">
            Your own copy was not saved ({copy.error}), so it will not show in your Messages later.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {retry('Save my copy')}
            <span className="text-xs text-muted-foreground">The organizer is not sent another copy.</span>
          </div>
        </>
      ) : (
        <p className="font-medium">Private message delivered to the organizer's inbox.</p>
      )}
      <Link to={conversation} className="inline-block text-xs underline underline-offset-2">
        Open the conversation with {hostName}
      </Link>
    </div>
  );
}

/** For the organizer on their own event: where guests' private replies go, and inbox setup. */
export function HostPrivateReplies({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="mt-4 rounded-md border">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" className="h-auto w-full justify-between whitespace-normal px-3 py-2 text-left text-sm font-medium">
          <span className="flex items-center gap-2"><Lock className="h-4 w-4 shrink-0" aria-hidden="true" />Private replies from guests</span>
          <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 px-3 pb-3">
        <p className="text-xs text-muted-foreground">
          Guests can send you a private note with their RSVP. It arrives as an encrypted message in{' '}
          <Link to="/messages" className="underline underline-offset-2">Messages</Link>, never on this page.
        </p>
        <PrivateInboxSetup purpose="send you private notes or answers" enabled={open} />
      </CollapsibleContent>
    </Collapsible>
  );
}
