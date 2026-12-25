import { useMemo, useRef, useState, type MutableRefObject } from "react";
import type { NostrEvent } from "@nostrify/nostrify";
import { useAuthor } from "@/hooks/useAuthor";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useNostrPublish } from "@/hooks/useNostrPublish";
import { useUserRSVP } from "@/hooks/useEvents";
import { useInboxRelays } from "@/hooks/useInboxRelays";
import { useDmOutbox, useRetryDirectMessage, useSendDirectMessage } from "@/hooks/useSendDirectMessage";
import { messageIdOf } from "@/lib/dmDelivery";
import { genUserName } from "@/lib/genUserName";
import { supportsNip17 } from "@/lib/nip17";
import { buildPrivateRsvpMessage, hasPrivateContent, privateChannelOf } from "@/lib/privateRsvp";
import { eventQuestionsOf, privateAnswersOf, unansweredRequired } from "@/lib/eventQuestions";
import { isNewerRSVP, nextRSVPTimestamp, rsvpStatusOf, type RSVPStatus } from "@/lib/rsvp";
import { isEventCanceled } from "@/lib/eventSeries";
import {
  HostPrivateReplies, PrivateMessageStatus, PrivateNoteSection, RSVPQuestionFields, type PrivateAttempt,
} from "@/components/events/RSVPPrivateFields";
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
  const canceled = isEventCanceled(event);

  // The account that is active now. A submit that is still under way reads it before it
  // sends the private part, so nothing is sent once the person has switched accounts.
  const activeAccount = useRef(user?.pubkey);
  activeAccount.current = user?.pubkey;
  const [hostRepliesOpen, setHostRepliesOpen] = useState(false);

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
          ) : canceled ? (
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
            <RSVPAnswer key={`${eventId}:${user.pubkey}`} event={event} eventId={eventId} saved={saved} activeAccount={activeAccount} />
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
          {/* Not while the organizer's own answer is still being checked, or could not be read:
              that state offers no controls at all. */}
          {user?.pubkey === event.pubkey && !canceled && !isPast && saved !== undefined && (
            <HostPrivateReplies open={hostRepliesOpen} onOpenChange={setHostRepliesOpen} />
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
  /** The account active right now (see EventRSVP). */
  activeAccount: MutableRefObject<string | undefined>;
}

function RSVPAnswer({ event, eventId, saved, activeAccount }: RSVPAnswerProps) {
  const { user } = useCurrentUser();
  const { mutateAsync: createEvent } = useNostrPublish();
  const { mutateAsync: sendMessage } = useSendDirectMessage();
  const { mutateAsync: retryDelivery } = useRetryDirectMessage();
  const { toast } = useToast();

  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState<RSVPStatus | null>(null);
  // The RSVP a relay acknowledged from this form, shown at once without waiting for a read.
  const [acknowledged, setAcknowledged] = useState<NostrEvent | null>(null);
  // Set at once on a tap, so a second tap cannot sign and send a second RSVP.
  const inFlight = useRef(false);

  // What goes to the organizer alone. All of it lives in this component, which is keyed by
  // account and event: it is gone when either changes, and it is never stored.
  const questions = useMemo(() => eventQuestionsOf(event), [event]);
  // With questions to answer the private part starts open; without any it opens on request.
  const [privateOpen, setPrivateOpen] = useState(questions.length > 0);
  const [privateNote, setPrivateNote] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // The answers as they were last put into a message, so that changing only something
  // else (the public note, say) does not send them again.
  const [sentAnswers, setSentAnswers] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const [attempt, setAttempt] = useState<PrivateAttempt | null>(null);
  const [retrying, setRetrying] = useState(false);

  const current = acknowledged && isNewerRSVP(acknowledged, saved) ? acknowledged : saved;
  const currentStatus = rsvpStatusOf(current);
  const currentNote = current?.content.trim() ?? '';
  const choosing = !currentStatus || editing;

  const isHost = user?.pubkey === event.pubkey;
  const host = useAuthor(isHost ? undefined : event.pubkey);
  const hostName = host.data?.metadata?.name || host.data?.metadata?.display_name || genUserName(event.pubkey);
  // The organizer's inbox is looked up only once the private part is open, which it is from
  // the start only when the event asks questions.
  const hostInbox = useInboxRelays(event.pubkey, !isHost && choosing && (privateOpen || questions.length > 0));
  const channel = privateChannelOf(supportsNip17(user?.signer), hostInbox);
  // A first Going or Maybe waits until it is known whether required answers can be sent.
  const awaitingChannel = !isHost && channel.state === 'checking'
    && currentStatus !== 'accepted' && currentStatus !== 'tentative'
    && questions.some(question => question.required);

  // A retry from Messages updates the same delivery: show what is true now, not what was returned.
  const outbox = useDmOutbox(event.pubkey);
  const sentId = attempt?.delivery && messageIdOf(attempt.delivery.prepared);
  const shownAttempt: PrivateAttempt | null = attempt && {
    ...attempt,
    delivery: outbox.find(entry => messageIdOf(entry.prepared) === sentId) ?? attempt.delivery,
  };

  const startEditing = () => {
    setNote(currentNote);
    setEditing(true);
  };

  const closeEditor = (kept: Record<string, string>) => {
    setEditing(false);
    setNote('');
    setPrivateNote('');
    setAnswers(kept);
    setMissing([]);
    setPrivateOpen(questions.length > 0);
  };

  const cancelEditing = () => closeEditor(sentAnswers);

  /** Send (or send again) the private message. Never writes anything public. */
  const sendPrivately = async (text: string, withRsvp: boolean, sender: string): Promise<{ delivered: boolean; prepared: boolean }> => {
    try {
      const delivery = await sendMessage({ recipient: event.pubkey, message: text, policy: 'nip17-inbox', sender });
      setAttempt({ text, withRsvp, delivery });
      return { delivered: delivery.recipient.status === 'delivered', prepared: true };
    } catch (error) {
      setAttempt({ text, withRsvp, error: error instanceof Error ? error.message : String(error) });
      return { delivered: false, prepared: false };
    }
  };

  const retryPrivate = async () => {
    if (!user || !shownAttempt || inFlight.current) return;
    inFlight.current = true;
    setRetrying(true);
    try {
      const { delivery } = shownAttempt;
      if (!delivery) {
        // Nothing was signed the first time, so there is nothing that could arrive twice.
        await sendPrivately(shownAttempt.text, shownAttempt.withRsvp, user.pubkey);
      } else if (delivery.prepared.sender === user.pubkey) {
        // The same signed message: only the copies that are missing are sent.
        setAttempt({ ...shownAttempt, delivery: await retryDelivery(delivery), error: undefined });
      }
    } catch (error) {
      toast({ title: 'Private message not sent', description: error instanceof Error ? error.message : String(error), variant: 'destructive' });
    } finally {
      inFlight.current = false;
      setRetrying(false);
    }
  };

  const handleRSVP = async (status: RSVPStatus) => {
    if (!user || inFlight.current) return;

    const sender = user.pubkey;
    const content = note.trim();
    const publicChanged = !(currentStatus === status && currentNote === content);
    const attending = status !== 'declined';

    // Answers belong to Going and Maybe. They are required only for the first such answer,
    // and only while they can actually reach the organizer; declining never asks for them.
    const firstAttending = attending && currentStatus !== 'accepted' && currentStatus !== 'tentative';
    if (!isHost && firstAttending && channel.state === 'ready') {
      const lacking = unansweredRequired(questions, answers).map(({ id }) => id);
      setMissing(lacking);
      if (lacking.length) {
        setPrivateOpen(true);
        toast({ title: 'Answer the required questions', description: 'The organizer needs them for Going or Maybe.', variant: 'destructive' });
        return;
      }
    }

    const answered = attending ? privateAnswersOf(questions, answers) : [];
    const answersChanged = answered.some(({ id, answer }) => sentAnswers[id] !== answer)
      || (attending && Object.keys(sentAnswers).some(id => !answered.some(entry => entry.id === id)));
    const toSend = answersChanged ? answered : [];
    const privateText = !isHost && hasPrivateContent(privateNote, toSend)
      ? buildPrivateRsvpMessage({ event, status, note: privateNote, answers: toSend })
      : null;
    const nextSent = toSend.length ? Object.fromEntries(toSend.map(({ id, answer }) => [id, answer])) : sentAnswers;

    if (!publicChanged && !privateText) {
      // The same answer and notes as the saved ones: nothing to sign or send.
      closeEditor(sentAnswers);
      toast({ title: "RSVP unchanged", description: `Your answer is still ${STATUS_LABEL[status]}` });
      return;
    }

    inFlight.current = true;
    setSubmitting(status);

    try {
      if (publicChanged) {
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
        } catch (error) {
          // The choice and both notes stay as they are, ready to be sent again. The private
          // message is not sent on its own: the RSVP it belongs to did not go through.
          console.error('Error submitting RSVP:', error);
          toast({
            title: "Error",
            description: privateText
              ? "Failed to submit RSVP, so your private message was not sent either. Please try again."
              : "Failed to submit RSVP. Please try again.",
            variant: "destructive",
          });
          return;
        }
      }

      // The public part is settled. The private part goes last, and only as the account that tapped.
      let privateSent = true;
      let prepared = false;
      if (privateText) {
        if (activeAccount.current !== sender) return;
        ({ delivered: privateSent, prepared } = await sendPrivately(privateText, publicChanged, sender));
      }

      // Once a message holding the answers is signed, they count as sent: what is missing
      // is completed by retrying that message, not by writing them into another one.
      const kept = privateText && !prepared ? sentAnswers : nextSent;
      if (prepared) setSentAnswers(nextSent);
      closeEditor(kept);

      if (!privateSent) {
        toast({
          title: `${publicChanged ? 'RSVP saved. ' : ''}Private message not sent.`,
          description: 'See the RSVP card for what happened and to retry.',
          variant: 'destructive',
        });
      } else if (publicChanged) {
        toast({
          title: `${STATUS_LABEL[status].split(' ')[0]} RSVP Updated!`,
          description: `You're ${status === 'accepted' ? 'going' : status === 'tentative' ? 'maybe going' : 'not going'} to this event`,
        });
      } else {
        toast({ title: 'Private message sent', description: 'Your RSVP itself was not changed.' });
      }
    } finally {
      inFlight.current = false;
      setSubmitting(null);
    }
  };

  const privateStatus = shownAttempt && (
    <PrivateMessageStatus
      attempt={shownAttempt}
      hostPubkey={event.pubkey}
      hostName={hostName}
      onRetry={retryPrivate}
      retrying={retrying}
    />
  );

  if (!choosing && currentStatus) {
    return (
      <div className="space-y-3">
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
        {privateStatus}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {currentStatus && (
        <p className="text-sm text-muted-foreground">
          Your saved answer is <strong className="text-foreground">{STATUS_LABEL[currentStatus]}</strong>. Pick a new one, or change a note and pick the same one.
        </p>
      )}

      <div className="space-y-2">
        <Label htmlFor="rsvp-note">Public note (optional)</Label>
        <Textarea
          id="rsvp-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Let others know why you're excited to attend!"
          rows={2}
          disabled={!!submitting}
          aria-describedby="rsvp-note-help"
        />
        <p id="rsvp-note-help" className="text-xs text-muted-foreground">
          Shown with your name in the attendee list, and readable by anyone on the relays.
        </p>
      </div>

      {!isHost && (
        <PrivateNoteSection
          hostPubkey={event.pubkey}
          hostName={hostName}
          channel={channel}
          onCheckAgain={() => hostInbox.refetch()}
          checking={hostInbox.isFetching}
          open={privateOpen}
          onOpenChange={setPrivateOpen}
          note={privateNote}
          onNoteChange={setPrivateNote}
          disabled={!!submitting}
          title={questions.length ? 'For the organizer only: questions and private note' : undefined}
          questionsUnavailable={questions.length > 0}
        >
          {questions.length > 0 && (
            <RSVPQuestionFields
              questions={questions}
              answers={answers}
              onChange={(next) => { setAnswers(next); setMissing([]); }}
              missing={missing}
              disabled={!!submitting}
            />
          )}
        </PrivateNoteSection>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {CHOICES.map(({ status, emoji, label }) => (
          <Button
            key={status}
            onClick={() => handleRSVP(status)}
            disabled={!!submitting || (awaitingChannel && status !== 'declined')}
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

      {privateStatus}
    </div>
  );
}
