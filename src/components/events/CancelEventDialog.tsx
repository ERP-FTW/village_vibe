import { useState } from "react";
import type { NostrEvent } from "@nostrify/nostrify";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useReviseEvents, useSeriesEvents, type RevisionOutcome } from "@/hooks/useEventSeries";
import { useToast } from "@/hooks/useToast";
import { cancelEvent } from "@/lib/eventEdit";
import { localTimeZone, seriesOf, seriesZoneOf, type SeriesScope } from "@/lib/eventSeries";
import { RevisionResults } from "./RevisionResults";
import { SeriesScopeFields } from "./SeriesScopeFields";
import { affectedRecords } from "@/hooks/useEventSeries";

interface CancelEventDialogProps {
  event: NostrEvent;
  onClose: () => void;
}

/**
 * Cancel an event, or dates of its series. Canceling republishes each affected event at its
 * own address with a canceled status; nothing is deleted, and nothing is written until the
 * organizer confirms.
 */
export function CancelEventDialog({ event, onClose }: CancelEventDialogProps) {
  const { toast } = useToast();
  const series = seriesOf(event);
  const zone = seriesZoneOf(event) ?? localTimeZone();
  const [scope, setScope] = useState<SeriesScope>('this');
  const dates = useSeriesEvents(event, !!series);
  const revise = useReviseEvents();
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<RevisionOutcome[] | null>(null);
  const affected = affectedRecords(event, scope, dates.data);
  const title = event.tags.find(([name]) => name === 'title')?.[1] || 'this event';

  const cancel = async (records: NostrEvent[], earlier: RevisionOutcome[] = []) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = [...earlier, ...await revise(records, record => ({ revision: cancelEvent(record) }))];
      if (result.every(outcome => outcome.status === 'saved')) {
        toast({ title: result.length === 1 ? 'Event canceled' : `${result.length} dates canceled`, description: 'It stays listed, marked as canceled.' });
        onClose();
      } else {
        setOutcomes(result);
      }
    } catch (error) {
      toast({ title: 'Error', description: `Nothing was canceled: ${error instanceof Error ? error.message : String(error)}`, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Cancel Event</DialogTitle>
          <DialogDescription>
            “{title}” will be shown as canceled to everyone. It stays listed with its RSVPs and discussion, and new
            RSVPs and check-ins are turned off. Village Vibe has no undo for this.
          </DialogDescription>
        </DialogHeader>

        {outcomes ? (
          <RevisionResults
            outcomes={outcomes}
            zone={zone}
            outcome="canceled"
            busy={busy}
            onClose={onClose}
            onRetry={() => {
              void cancel(
                outcomes.filter(outcome => outcome.status !== 'saved').map(outcome => outcome.record),
                outcomes.filter(outcome => outcome.status === 'saved'),
              );
            }}
          />
        ) : (
          <>
            {series && (
              <SeriesScopeFields event={event} scope={scope} onScopeChange={setScope} dates={dates} zone={zone} outcome="canceled" />
            )}
            <DialogFooter className="gap-2 sm:gap-0">
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Keep event</Button>
              <Button
                type="button"
                variant="destructive"
                disabled={busy || !affected}
                onClick={() => { if (affected) void cancel(affected.map(member => member.event)); }}
              >
                {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />}
                {affected && affected.length > 1 ? `Cancel ${affected.length} dates` : 'Cancel event'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
