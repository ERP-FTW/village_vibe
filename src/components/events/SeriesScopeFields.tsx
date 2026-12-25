import type { NostrEvent } from "@nostrify/nostrify";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { SeriesDates } from "@/hooks/useEventSeries";
import {
  formatCalendarDate, isEventCanceled, localDateTimeIn, scopeMembers, seriesOf, type SeriesMember, type SeriesScope,
} from "@/lib/eventSeries";

const SCOPES: Array<{ value: SeriesScope; label: string }> = [
  { value: 'this', label: 'This date' },
  { value: 'future', label: 'This and future dates' },
  { value: 'all', label: 'Entire series' },
];

interface SeriesScopeFieldsProps {
  /** The date the organizer opened. */
  event: NostrEvent;
  scope: SeriesScope;
  onScopeChange: (scope: SeriesScope) => void;
  /** The series lookup (see useSeriesEvents). */
  dates: { data?: SeriesDates; isLoading: boolean; isError: boolean; refetch: () => unknown };
  zone: string;
  /** "changed" or "canceled": what will happen to the affected dates. */
  outcome: string;
}

/** The records a change with `scope` applies to, or null while the series is not known. */
export function affectedRecords(event: NostrEvent, scope: SeriesScope, dates: SeriesDates | undefined): SeriesMember[] | null {
  if (scope === 'this' || !seriesOf(event)) return scopeMembers(event, dates?.all ?? [], 'this');
  return dates ? scopeMembers(event, dates.all, scope) : null;
}

/**
 * Which dates of a series a change applies to, with the list of those dates. Dates that
 * could not be read, or whose record does not belong to the series, are named: they are
 * left as they are and never counted as done.
 */
export function SeriesScopeFields({ event, scope, onScopeChange, dates, zone, outcome }: SeriesScopeFieldsProps) {
  const series = seriesOf(event);
  if (!series) return null;
  const affected = affectedRecords(event, scope, dates.data);
  const unread = scope === 'this' ? [] : [
    ...(dates.data?.missing ?? []).map(ordinal => `Date ${ordinal} of ${series.total} was not found on the current relays`),
    ...(dates.data?.conflicting ?? []).map(ordinal => `Date ${ordinal} of ${series.total} has a record that does not match this series`),
  ];

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="space-y-2">
        <Label id="series-scope-label">Apply to</Label>
        <RadioGroup value={scope} onValueChange={(next) => onScopeChange(next as SeriesScope)} aria-labelledby="series-scope-label" className="gap-2">
          {SCOPES.map(option => (
            <div key={option.value} className="flex items-center gap-2">
              <RadioGroupItem id={`series-scope-${option.value}`} value={option.value} />
              <label htmlFor={`series-scope-${option.value}`} className="cursor-pointer text-sm">{option.label}</label>
            </div>
          ))}
        </RadioGroup>
        <p className="text-xs text-muted-foreground">This is date {series.ordinal} of {series.total} in a series.</p>
      </div>

      {affected ? (
        <div className="space-y-1">
          <p className="text-sm font-medium">{affected.length} {affected.length === 1 ? 'date' : 'dates'} will be {outcome}</p>
          <ul aria-label="Affected dates" className="space-y-0.5 text-sm text-muted-foreground">
            {affected.map(({ ordinal, event: record }) => {
              const start = Number(record.tags.find(([name]) => name === 'start')?.[1]) || 0;
              return (
                <li key={ordinal}>
                  {formatCalendarDate(localDateTimeIn(zone, start).date)}
                  {isEventCanceled(record) && ' (canceled)'}
                </li>
              );
            })}
          </ul>
        </div>
      ) : dates.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm" role="alert">
          <span className="text-muted-foreground">The dates of this series could not be read, so only this date can be {outcome}.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => dates.refetch()}>Try again</Button>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading the dates of this series…
        </p>
      )}

      {unread.length > 0 && (
        <div role="alert">
          <ul className="space-y-0.5 text-xs text-destructive" aria-label="Dates that will not be changed">
            {unread.map(text => <li key={text}>{text}. It will be left as it is.</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
