import { Check, CircleDashed, Loader2, RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RevisionOutcome } from "@/hooks/useEventSeries";
import { formatCalendarDate, localDateTimeIn } from "@/lib/eventSeries";

interface RevisionResultsProps {
  outcomes: RevisionOutcome[];
  zone: string;
  /** "changed" or "canceled". */
  outcome: string;
  busy: boolean;
  onRetry: () => void;
  onClose: () => void;
}

/** Shown when a change reached only some of the dates it was meant for. */
export function RevisionResults({ outcomes, zone, outcome, busy, onRetry, onClose }: RevisionResultsProps) {
  const saved = outcomes.filter(entry => entry.status === 'saved').length;
  return (
    <div className="space-y-4" role="status">
      <div className="space-y-1">
        <h3 className="font-semibold">Not every date was {outcome}</h3>
        <p className="text-sm text-muted-foreground">{saved} of {outcomes.length} dates {outcome}.</p>
      </div>
      <ul aria-label="Result for each date" className="space-y-1.5 text-sm">
        {outcomes.map(entry => {
          const start = Number(entry.record.tags.find(([name]) => name === 'start')?.[1]) || 0;
          return (
            <li key={entry.dTag} className="flex items-start gap-2">
              {entry.status === 'saved'
                ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-hidden="true" />
                : entry.status === 'failed'
                  ? <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                  : <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
              <span className="min-w-0">
                <span className="font-medium">{formatCalendarDate(localDateTimeIn(zone, start).date)}</span>
                {': '}
                {entry.status === 'saved' ? outcome : entry.status === 'failed' ? `not ${outcome} (${entry.error})` : `not attempted${entry.error ? ` (${entry.error})` : ''}`}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="flex-1" onClick={onClose} disabled={busy}>Close</Button>
        <Button type="button" className="flex-1" onClick={onRetry} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-4 w-4 mr-2" aria-hidden="true" />}
          Retry the rest
        </Button>
      </div>
    </div>
  );
}
