import { Check, CircleDashed, Loader2, RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { summarizeDeliveries } from "@/lib/dmDelivery";
import { formatCalendarDate } from "@/lib/eventSeries";
import { invitationsComplete } from "@/lib/invitations";
import { seriesComplete, type SeriesItem, type SeriesRun } from "@/hooks/useEventSeries";

interface SeriesProgressProps {
  run: SeriesRun;
  busy: boolean;
  onRetry: () => void;
  onClose: () => void;
}

function invitationText(item: SeriesItem): string | null {
  if (!item.invitation) return null;
  const { delivered } = summarizeDeliveries(item.invitation.deliveries);
  const total = item.invitation.deliveries.length + item.invitation.unprepared.length;
  return invitationsComplete(item.invitation)
    ? `${total} ${total === 1 ? 'invitation' : 'invitations'} delivered`
    : `${delivered.length} of ${total} invitations delivered`;
}

/**
 * What became of each date of a series while it is being sent, and after a run that did
 * not finish. Retrying sends only what is missing: a date that was acknowledged is not
 * published again, and an invitation that was delivered is not sent again.
 */
export function SeriesProgress({ run, busy, onRetry, onClose }: SeriesProgressProps) {
  const published = run.items.filter(item => item.status === 'published').length;
  const complete = seriesComplete(run);

  return (
    <div className="space-y-4" role="status">
      <div className="space-y-1">
        <h3 className="font-semibold">{busy ? 'Publishing the series…' : complete ? 'Series published' : 'Series not finished'}</h3>
        <p className="text-sm text-muted-foreground">
          {published} of {run.items.length} dates published.
        </p>
      </div>

      <ul aria-label="Dates of the series" className="space-y-1.5 text-sm">
        {run.items.map(item => {
          const invitations = invitationText(item);
          const invitationsMissing = !!item.invitation && !invitationsComplete(item.invitation);
          return (
            <li key={item.ordinal} className="flex items-start gap-2">
              {item.status === 'published' && !invitationsMissing
                ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-hidden="true" />
                : item.status === 'not-sent'
                  ? <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  : <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />}
              <span className="min-w-0">
                <span className="font-medium">{formatCalendarDate(item.date)}</span>
                {': '}
                {item.status === 'published' ? 'published' : item.status === 'failed' ? `not published (${item.error})` : 'not sent yet'}
                {invitations && <span className="text-muted-foreground"> · {invitations}</span>}
              </span>
            </li>
          );
        })}
      </ul>

      {run.stopped && !busy && <p className="text-sm text-destructive" role="alert">{run.stopped}</p>}

      {!complete && !busy && (
        <p className="text-xs text-muted-foreground">
          Retrying sends only what is missing, to the same addresses: a published date is not published again and a
          delivered invitation is not sent again. This list is kept only while this form is open.
        </p>
      )}

      <div className="flex gap-2">
        <Button type="button" variant="outline" className="flex-1" onClick={onClose} disabled={busy}>
          {complete ? 'Close' : 'Stop and close'}
        </Button>
        {!complete && (
          <Button type="button" className="flex-1" onClick={onRetry} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-4 w-4 mr-2" aria-hidden="true" />}
            Retry what's missing
          </Button>
        )}
      </div>
    </div>
  );
}
