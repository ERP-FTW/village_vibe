import { useRef, useState } from "react";
import type { NostrEvent } from "@nostrify/nostrify";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useNostrPublish } from "@/hooks/useNostrPublish";
import { useUserRSVP } from "@/hooks/useEvents";
import { isNewerRSVP, nextRSVPTimestamp, rsvpStatusOf, type RSVPStatus } from "@/lib/rsvp";
import { isEventCanceled } from "@/lib/eventSeries";
import { LoginArea } from "@/components/auth/LoginArea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/useToast";
import { Loader2, RefreshCw } from "lucide-react";

interface EventRSVPProps {
  event: NostrEvent;
  eventId: string;
}

const STATUS_LABEL: Record<RSVPStatus, string> = {
  accepted: '✅ Going',
  tentative: '🤔 Maybe',
  declined: '❌ Not Going',
};

const CHOICES: Array<{ status: RSVPStatus; emoji: string; label: string }> = [
  { status: 'accepted', emoji: '✅', label: 'Going' },
  { status: 'tentative', emoji: '🤔', label: 'Maybe' },
  { status: 'declined', emoji: '❌', label: "Can't Go" },
];

/**
 * The viewer's RSVP for an event.
 *
 * What it offers follows what is known about their answer, which is read on its own (see
 * useUserRSVP): nothing to tap while that read is pending, Retry when it failed, the
 * choices only once the relays said there is no answer, and the saved answer otherwise.
 */
export function EventRSVP({ event, eventId }: EventRSVPProps) {
  const { user } = useCurrentUser();
  const { data: saved, isError, isFetching, refetch } = useUserRSVP(eventId, user?.pubkey);

  // Check if event has passed (after duration + 1 hour grace period)
  const startTime = parseInt(event.tags.find(([name]) => name === 'start')?.[1] || '0') * 1000;
  const endTime = parseInt(event.tags.find(([name]) => name === 'end')?.[1] || '0') * 1000;
  const eventEnd = endTime || startTime + (60 * 60 * 1000); // Default 1 hour if no end time
  const eventEndWithGrace = eventEnd + (60 * 60 * 1000); // +1 hour grace period
  const isPast = Date.now() > eventEndWithGrace;

  const savedStatus = rsvpStatusOf(saved);

  return (
    <section aria-labelledby="event-rsvp-title">
      <Card>
        <CardHeader className="pb-4">
          <CardTitle id="event-rsvp-title" className="flex items-center gap-2 text-xl">
            <span aria-hidden="true">🎫</span> RSVP
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!user ? (
            <div className="space-y-3 text-center">
              <p className="text-muted-foreground">
                Log in to RSVP for this event
              </p>
              <LoginArea className="max-w-60 mx-auto" />
            </div>
          ) : isEventCanceled(event) ? (
            <div className="space-y-2 text-center">
              <p className="text-muted-foreground">
                This event was canceled. RSVPs are closed.
              </p>
              {savedStatus && (
                <div className="text-sm">
                  Your RSVP: <strong>{STATUS_LABEL[savedStatus]}</strong>
                </div>
              )}
            </div>
          ) : isPast ? (
            <div className="space-y-2 text-center">
              <p className="text-muted-foreground">
                This event has already passed
              </p>
              {savedStatus && (
                <div className="text-sm">
                  Your RSVP: <strong>{STATUS_LABEL[savedStatus]}</strong>
                </div>
              )}
            </div>
          ) : saved !== undefined ? (
            // Keyed by account and event, so a draft never carries over to another of either.
            <RSVPAnswer key={`${eventId}:${user.pubkey}`} event={event} eventId={eventId} saved={saved} />
          ) : isError ? (
            <div className="space-y-3 text-center" role="alert">
              <p className="text-muted-foreground">
                Could not check whether you already answered. Your RSVP, if you made one, is not lost.
              </p>
              <Button variant="outline" onClick={() => refetch()} disabled={isFetching}>
                <RefreshCw className={`h-4 w-4 mr-2 ${isFetching ? 'animate-spin' : ''}`} />
                Retry
              </Button>
            </div>
          ) : (
            <p className="flex items-center justify-center gap-2 text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Checking your RSVP…
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

interface RSVPAnswerProps {
  event: NostrEvent;
  eventId: string;
  /** The viewer's latest RSVP as the relays have it, or null when they have none. */
  saved: NostrEvent | null;
}

function RSVPAnswer({ event, eventId, saved }: RSVPAnswerProps) {
  const { user } = useCurrentUser();
  const { mutateAsync: createEvent } = useNostrPublish();
  const { toast } = useToast();

  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState<RSVPStatus | null>(null);
  // The RSVP a relay acknowledged from this form, shown at once without waiting for a read.
  const [acknowledged, setAcknowledged] = useState<NostrEvent | null>(null);
  // Set at once on a tap, so a second tap cannot sign and send a second RSVP.
  const inFlight = useRef(false);

  const current = acknowledged && isNewerRSVP(acknowledged, saved) ? acknowledged : saved;
  const currentStatus = rsvpStatusOf(current);
  const currentNote = current?.content.trim() ?? '';
  const choosing = !currentStatus || editing;

  const startEditing = () => {
    setNote(currentNote);
    setEditing(true);
  };

  const cancelEditing = () => {
    setEditing(false);
    setNote('');
  };

  const handleRSVP = async (status: RSVPStatus) => {
    if (!user || inFlight.current) return;

    const content = note.trim();
    if (currentStatus === status && currentNote === content) {
      // The same answer and note as the saved ones: nothing to sign or send.
      setEditing(false);
      setNote('');
      toast({ title: "RSVP unchanged", description: `Your answer is still ${STATUS_LABEL[status]}` });
      return;
    }

    inFlight.current = true;
    setSubmitting(status);

    try {
      // Generate unique identifier for RSVP
      const dTag = `rsvp-${eventId}-${user.pubkey}`;

      const tags = [
        ['d', dTag],
        ['a', `${event.kind}:${eventId}`], // Reference to event using its actual kind
        ['e', event.id], // Reference to specific event revision
        ['p', event.pubkey], // Event author
        ['status', status],
      ];

      // Add free/busy status (only for accepted/tentative)
      if (status !== 'declined') {
        tags.push(['fb', 'busy']);
      }

      const signed = await createEvent({
        kind: 31925, // Calendar Event RSVP (NIP-52)
        content,
        tags,
        // An edit must be newer than the answer it replaces, even within the same second.
        created_at: nextRSVPTimestamp(current),
      });

      // Only now, with the relay's acknowledgment, is it shown as the answer.
      setAcknowledged(signed);
      setEditing(false);
      setNote('');

      toast({
        title: `${STATUS_LABEL[status].split(' ')[0]} RSVP Updated!`,
        description: `You're ${status === 'accepted' ? 'going' : status === 'tentative' ? 'maybe going' : 'not going'} to this event`,
      });
    } catch (error) {
      // The choice and note stay as they are, ready to be sent again.
      console.error('Error submitting RSVP:', error);
      toast({
        title: "Error",
        description: "Failed to submit RSVP. Please try again.",
        variant: "destructive",
      });
    } finally {
      inFlight.current = false;
      setSubmitting(null);
    }
  };

  if (!choosing && currentStatus) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 rounded-lg bg-muted p-3 flex-1">
          <div className="text-sm font-medium">Your RSVP</div>
          <div className="text-lg">{STATUS_LABEL[currentStatus]}</div>
          {currentNote && (
            <p className="mt-1 text-sm text-muted-foreground whitespace-pre-wrap break-words">
              “{currentNote}”
            </p>
          )}
        </div>
        <Button variant="outline" onClick={startEditing}>
          Change RSVP
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {currentStatus && (
        <p className="text-sm text-muted-foreground">
          Your saved answer is <strong className="text-foreground">{STATUS_LABEL[currentStatus]}</strong>. Pick a new one, or change the note and pick the same one.
        </p>
      )}

      <div className="space-y-2">
        <Label htmlFor="rsvp-note">Add a note (optional)</Label>
        <Textarea
          id="rsvp-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Let others know why you're excited to attend!"
          rows={2}
          disabled={!!submitting}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {CHOICES.map(({ status, emoji, label }) => (
          <Button
            key={status}
            onClick={() => handleRSVP(status)}
            disabled={!!submitting}
            aria-pressed={currentStatus === status}
            className="w-full"
            variant={currentStatus !== status ? 'outline' : status === 'declined' ? 'destructive' : 'default'}
          >
            {submitting === status ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <span className="mr-2" aria-hidden="true">{emoji}</span>
            )}
            {label}
          </Button>
        ))}
      </div>

      {editing && (
        <Button variant="ghost" className="w-full sm:w-auto" onClick={cancelEditing} disabled={!!submitting}>
          Cancel
        </Button>
      )}
    </div>
  );
}
