import { useState } from "react";
import type { NostrEvent } from "@nostrify/nostrify";
import { Ban, Copy, Loader2, Pencil, Settings2 } from "lucide-react";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useMyTribes, useTribe } from "@/hooks/useTribes";
import { eventTribeId } from "@/lib/eventVisibility";
import { canCreateTribeEvents, tribeIdOf } from "@/lib/tribes";
import { shortNpub } from "@/lib/npub";
import { isEventCanceled } from "@/lib/eventSeries";
import { CreateEventDialog } from "./CreateEventDialog";
import { CancelEventDialog } from "./CancelEventDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** What the organizer can do with their event. Rendered only for the organizer. */
export function EventHostActions({ event }: { event: NostrEvent }) {
  const { user } = useCurrentUser();
  const [duplicating, setDuplicating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [canceling, setCanceling] = useState(false);

  if (!user || user.pubkey !== event.pubkey) return null;
  // Only this app's own event kind is changed in place. A calendar record written elsewhere
  // (kind 31923) can be copied, never edited or canceled from here.
  const editable = event.kind === 36959;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <Settings2 className="h-4 w-4 mr-2" aria-hidden="true" />
            Manage
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {editable && (
            <DropdownMenuItem onSelect={() => setEditing(true)}>
              <Pencil className="h-4 w-4 mr-2" aria-hidden="true" />
              Edit event
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setDuplicating(true)}>
            <Copy className="h-4 w-4 mr-2" aria-hidden="true" />
            Duplicate event
          </DropdownMenuItem>
          {editable && !isEventCanceled(event) && (
            <DropdownMenuItem onSelect={() => setCanceling(true)} className="text-destructive focus:text-destructive">
              <Ban className="h-4 w-4 mr-2" aria-hidden="true" />
              Cancel event
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {editing && (
        <CreateEventDialog tribeId={eventTribeId(event) ?? ''} editing={event} open onOpenChange={(open) => { if (!open) setEditing(false); }} />
      )}
      {canceling && <CancelEventDialog event={event} onClose={() => setCanceling(false)} />}

      {/* Mounted only while in use, so nothing is read for it until Duplicate is chosen. */}
      {duplicating && <DuplicateEvent source={event} onClose={() => setDuplicating(false)} />}
    </>
  );
}

/**
 * Opens the event form with a copy of `source`, for a tribe the organizer can publish to:
 * the source's own tribe when they still may, otherwise one they choose. The tribe is
 * identified by its full address, never by a name.
 */
function DuplicateEvent({ source, onClose }: { source: NostrEvent; onClose: () => void }) {
  const { user } = useCurrentUser();
  const sourceTribeId = eventTribeId(source);
  const { data: sourceTribe, isLoading, isError, refetch } = useTribe(sourceTribeId ?? '');
  const [chosen, setChosen] = useState<string | null>(null);

  const sameTribe = sourceTribeId && sourceTribe && canCreateTribeEvents(sourceTribe, user?.pubkey) ? sourceTribeId : null;
  const destination = chosen ?? sameTribe;

  if (destination) {
    return <CreateEventDialog tribeId={destination} source={source} open onOpenChange={(open) => { if (!open) onClose(); }} />;
  }

  const checking = !!sourceTribeId && isLoading;
  const reason = !sourceTribeId
    ? 'This event does not name its tribe by address, so choose the tribe the copy belongs to.'
    : isError
      ? 'The tribe this event belongs to could not be read, so your right to add events there is unknown.'
      : sourceTribe
        ? 'You can no longer create events in this event’s tribe. Choose another tribe for the copy.'
        : 'The tribe this event belongs to was not found. Choose a tribe for the copy.';

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Duplicate Event</DialogTitle>
          <DialogDescription>
            {checking ? 'Checking where you can publish the copy…' : reason}
          </DialogDescription>
        </DialogHeader>
        {checking ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Checking the tribe…
          </p>
        ) : (
          <div className="space-y-3">
            {sourceTribeId && isError && (
              <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
            )}
            <TribeChoices onChoose={setChosen} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The tribes the logged-in account may create events in, one button each. */
function TribeChoices({ onChoose }: { onChoose: (tribeId: string) => void }) {
  const { user } = useCurrentUser();
  const { data: tribes, isLoading, isError, refetch } = useMyTribes(user?.pubkey);

  if (isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading your tribes…
      </p>
    );
  }
  if (isError || !tribes) {
    return (
      <div className="space-y-2 text-sm" role="alert">
        <p className="text-muted-foreground">Your tribes could not be loaded.</p>
        <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
      </div>
    );
  }

  const allowed = tribes.filter(tribe => canCreateTribeEvents(tribe, user?.pubkey));
  if (allowed.length === 0) {
    return <p className="text-sm text-muted-foreground">You cannot create events in any tribe with this account.</p>;
  }

  return (
    <ul aria-label="Tribes you can publish to" className="space-y-2">
      {allowed.map(tribe => {
        const id = tribeIdOf(tribe);
        const name = tribe.tags.find(([key]) => key === 'name')?.[1] || tribe.tags.find(([key]) => key === 'd')?.[1] || 'Unnamed tribe';
        return (
          <li key={id}>
            <Button variant="outline" className="h-auto w-full justify-start py-2 text-left" onClick={() => onChoose(id)}>
              <span className="min-w-0">
                <span className="block truncate font-medium">{name}</span>
                <span className="block truncate text-xs text-muted-foreground">created by {shortNpub(tribe.pubkey)}</span>
              </span>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
