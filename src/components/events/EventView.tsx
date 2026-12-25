import { useMemo, useState } from "react";
import { useEvent, useEventRSVPs, useUserRSVP, useEventAttendance } from "@/hooks/useEvents";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { EventHeader } from "./EventHeader";
import { EventHostActions } from "./EventHostActions";
import { EventSeriesDates } from "./EventSeriesDates";
import { isEventCanceled } from "@/lib/eventSeries";
import { EventRSVP } from "./EventRSVP";
import { EventAttendeeList } from "./EventAttendeeList";
import { EventCheckIn } from "./EventCheckIn";
import { AttendeeCheckIn } from "./AttendeeCheckIn";
import { EventDiscussion } from "./EventDiscussion";
import { EventCoordinationTabs } from "./EventCoordinationTabs";
import { useCoordinationTrust, useEventCoordinationSummary, type EventCoordinationSummary } from "@/hooks/useEventCoordination";
import { useEventAccess } from "@/hooks/useEventAccess";
import type { EventVisibility } from "@/lib/eventVisibility";
import type { NostrEvent } from "@nostrify/nostrify";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { RelaySelector } from "@/components/RelaySelector";
import { LoginArea } from "@/components/auth/LoginArea";
import { Users, QrCode, Trophy, MessageCircle, ClipboardList, Lock, ChevronDown } from "lucide-react";

interface EventViewProps {
  eventId: string;
}

/**
 * The event page, for every way of reaching an event: the /event route, and naddr, nevent
 * and note links, which all end up here. Who is shown the event is decided before anything
 * about it is rendered or read (see lib/eventVisibility).
 */
export function EventView({ eventId }: EventViewProps) {
  const { user } = useCurrentUser();
  const { data: event, isLoading: eventLoading, error: eventError } = useEvent(eventId);
  const access = useEventAccess(event);

  // Also while a tribe-only event waits for its member list: until that is known the event
  // is neither shown nor refused.
  if (eventLoading || (event && access.state === 'checking')) {
    return (
      <div className="max-w-4xl mx-auto space-y-8">
        <div className="space-y-4">
          <Skeleton className="h-64 w-full rounded-lg" />
          <div className="space-y-2">
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-6">
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <Skeleton className="h-10 w-10 rounded-full" />
                    <Skeleton className="h-4 w-24" />
                  </div>
                  <Skeleton className="h-8 w-20" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (!event) {
    return (
      <div className="max-w-2xl mx-auto">
        <Card className="border-dashed">
          <CardContent className="py-12 px-8 text-center">
            <div className="max-w-sm mx-auto space-y-6">
              <div className="text-4xl">🤷‍♂️</div>
              <div className="space-y-2">
                <h3 className="text-lg font-semibold">{eventError ? 'Could not load event' : 'Event not found'}</h3>
                <p className="text-muted-foreground">
                  {eventError ? "The relay lookup failed. Try switching relays." : "No matching event was found on the current relays."}
                </p>
              </div>
              <RelaySelector className="w-full" />
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (access.state === 'unverified') {
    return <MembershipUnverified onRetry={access.retry} />;
  }

  if (access.state !== 'visible') {
    return <RestrictedEvent visibility={access.visibility} loggedIn={!!user} />;
  }

  return <EventDetails event={event} eventId={eventId} />;
}

/** Shown instead of a tribe-only event when its tribe's member list could not be read. */
function MembershipUnverified({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="max-w-2xl mx-auto">
      <Card className="border-dashed">
        <CardContent className="py-12 px-8 text-center">
          <div className="max-w-sm mx-auto space-y-6">
            <div className="space-y-2">
              <h3 className="text-lg font-semibold">Could not check your tribe membership</h3>
              <p className="text-muted-foreground">
                This event is for the members of its tribe, and the tribe's member list did not load
                from the current relays.
              </p>
            </div>
            <Button onClick={onRetry}>Try again</Button>
            <RelaySelector className="w-full" />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** Shown instead of an event the viewer is not among the audience of. Says nothing about it. */
function RestrictedEvent({ visibility, loggedIn }: { visibility: EventVisibility; loggedIn: boolean }) {
  return (
    <div className="max-w-2xl mx-auto">
      <Card className="border-dashed">
        <CardContent className="py-12 px-8 text-center">
          <div className="max-w-sm mx-auto space-y-6">
            <Lock className="h-8 w-8 mx-auto text-muted-foreground" aria-hidden="true" />
            <div className="space-y-2">
              <h3 className="text-lg font-semibold">
                {visibility === 'tribe-only'
                  ? 'This event is shown only to members of its tribe'
                  : 'This event is shown only to the people its organizer invited'}
              </h3>
              <p className="text-muted-foreground">
                {loggedIn
                  ? 'The account you are using is not one of them. If another of your accounts is, switch to it.'
                  : 'Log in to see it if that includes you.'}
              </p>
            </div>
            {/* Logged out: log in. Logged in: the account switcher. */}
            <LoginArea className="max-w-60 mx-auto" />
            <p className="text-xs text-muted-foreground">
              This is how Village Vibe presents the event. The listing itself is a public Nostr record.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** The event itself. Mounted only for a viewer the event is shown to, so nothing here reads for anyone else. */
function EventDetails({ event, eventId }: { event: NostrEvent; eventId: string }) {
  const { user } = useCurrentUser();
  const { data: rsvps, isLoading: rsvpsLoading, isError: rsvpsFailed, refetch: retryRsvps } = useEventRSVPs(eventId);
  const { data: userRSVP } = useUserRSVP(eventId, user?.pubkey);
  const { data: attendanceRecords } = useEventAttendance(eventId);

  // Check if user is the event host
  const isHost = user?.pubkey === event.pubkey;
  // A canceled event keeps its page and history; only new RSVPs and check-ins are closed.
  const canceled = isEventCanceled(event);

  // The viewer's own answer is read separately (the attendee read is capped and can lag),
  // so it is added here: the list then agrees with the header and the RSVP card. The list
  // keeps one row per key, the newest, so this never counts anyone twice.
  const attendeeRsvps = useMemo(() => (userRSVP ? [...(rsvps ?? []), userRSVP] : rsvps ?? []), [rsvps, userRSVP]);

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      <EventHeader event={event} userRSVP={userRSVP} actions={isHost ? <EventHostActions event={event} /> : undefined}>
        <EventSeriesDates event={event} />
      </EventHeader>

      {/* The one RSVP control on the page, first after the header at every width. */}
      <EventRSVP event={event} eventId={eventId} />

      {/* On its own, so that nothing coordination does (loading, failing) holds up RSVP. */}
      <ErrorBoundary fallback={<p className="rounded-lg border p-4 text-sm text-muted-foreground">Coordination could not be shown.</p>}>
        <EventCoordinationSection event={event} isHost={isHost} />
      </ErrorBoundary>

      <Tabs defaultValue="attendees" className="space-y-6">
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList>
            <TabsTrigger value="attendees" className="flex items-center gap-2">
              <Users className="h-4 w-4" />
              Attendees
            </TabsTrigger>
            <TabsTrigger value="discussion" className="flex items-center gap-2">
              <MessageCircle className="h-4 w-4" />
              Discussion
            </TabsTrigger>
            {isHost && !canceled && (
              <TabsTrigger value="checkin" className="flex items-center gap-2">
                <QrCode className="h-4 w-4" />
                Check-In
              </TabsTrigger>
            )}
            <TabsTrigger value="badges" className="flex items-center gap-2">
              <Trophy className="h-4 w-4" />
              Badges
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="attendees">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2">
              <EventAttendeeList
                rsvps={attendeeRsvps}
                isLoading={rsvpsLoading}
                attendanceRecords={attendanceRecords || []}
                onRetry={rsvpsFailed ? () => { void retryRsvps(); } : undefined}
              />
            </div>
            <div className="lg:col-span-1">
              {canceled ? (
                <p className="rounded-lg border p-4 text-sm text-muted-foreground">Check-in is closed: this event was canceled.</p>
              ) : (
                <AttendeeCheckIn
                  event={event}
                  eventId={eventId}
                />
              )}
            </div>
          </div>
        </TabsContent>

        {isHost && !canceled && (
          <TabsContent value="checkin">
            <EventCheckIn eventId={eventId} event={event} />
          </TabsContent>
        )}

        <TabsContent value="discussion">
          <EventDiscussion event={event} />
        </TabsContent>

        <TabsContent value="badges">
          <div className="text-center py-12">
            <div className="text-4xl mb-4">🏆</div>
            <h3 className="text-lg font-semibold mb-2">Event Badges</h3>
            <p className="text-muted-foreground">
              Attendance badges will be shown here after the event.
            </p>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** What is still open, in a few words: "2 open roles · 3 items needed". */
function coordinationCounts(summary: EventCoordinationSummary): string {
  const counts: string[] = [];
  const { open } = summary.roles;
  const { needed } = summary.items;
  if (open > 0) counts.push(`${open} open ${open === 1 ? 'role' : 'roles'}`);
  if (needed > 0) counts.push(`${needed} ${needed === 1 ? 'item' : 'items'} needed`);
  if (counts.length > 0) return counts.join(' · ');
  const planned = summary.roles.total + summary.items.total + summary.actions.total + summary.outcomes.total;
  return planned > 0 ? 'Roles and items are covered' : 'Nothing planned yet';
}

/**
 * Coordination as one row, closed until asked for. The row's counts come from the same
 * batched read the tabs use, so opening it fetches nothing more, and the tabs (the only
 * copy of the controls) exist only while it is open. Tribe moderators can manage alongside
 * the organizer.
 */
function EventCoordinationSection({ event, isHost }: { event: NostrEvent; isHost: boolean }) {
  const { user } = useCurrentUser();
  const trusted = useCoordinationTrust(event);
  const { summary, isLoading, isError, isFetching, refetch } = useEventCoordinationSummary(event);
  const [open, setOpen] = useState(false);

  const status = summary
    ? coordinationCounts(summary)
    : isLoading ? 'Loading…' : isError ? 'Could not load' : '';

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border bg-card text-card-foreground">
      <CollapsibleTrigger className="flex w-full items-center gap-3 rounded-lg p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ClipboardList className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Coordination</span>
          {status && <span className="block text-sm text-muted-foreground">{status}</span>}
        </span>
        <ChevronDown className={`h-5 w-5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 border-t p-4">
        {isError && !summary && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm" role="alert">
            <span className="text-muted-foreground">The roles, items and tasks did not load.</span>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              Retry
            </Button>
          </div>
        )}
        <EventCoordinationTabs
          event={event}
          isOrganizer={isHost}
          isModerator={!!user && !isHost && trusted.has(user.pubkey)}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}
