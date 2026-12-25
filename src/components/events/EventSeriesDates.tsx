import { useState } from "react";
import { Link } from "react-router-dom";
import type { NostrEvent } from "@nostrify/nostrify";
import { CalendarDays, ChevronDown, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useSeriesEvents } from "@/hooks/useEventSeries";
import { isEventCanceled, seriesOf } from "@/lib/eventSeries";

const startOf = (event: NostrEvent) => Number(event.tags.find(([name]) => name === 'start')?.[1]) || 0;
const dTagOf = (event: NostrEvent) => event.tags.find(([name]) => name === 'd')?.[1] ?? '';

/**
 * "Other dates" of the series an event belongs to. Renders nothing, and reads nothing, for
 * an event that is not part of a series. The dates are looked up only when it is opened,
 * and only those this viewer is shown are listed.
 */
export function EventSeriesDates({ event }: { event: NostrEvent }) {
  const series = seriesOf(event);
  const [open, setOpen] = useState(false);
  const { data, isLoading, isError, refetch } = useSeriesEvents(event, open && !!series);
  if (!series) return null;

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-md border">
      <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="font-medium">Other dates</span>
          <span className="text-muted-foreground"> · date {series.ordinal} of {series.total} in a series</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t px-3 py-2 text-sm">
        {data ? (
          <>
            <ul aria-label="Dates of this series" className="space-y-1">
              {data.shown.map(({ ordinal, event: date }) => {
                const current = dTagOf(date) === dTagOf(event);
                const label = new Date(startOf(date) * 1000).toLocaleString('en-US', {
                  weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
                });
                return (
                  <li key={ordinal} className="flex flex-wrap items-center gap-2">
                    {current
                      ? <span className="font-medium" aria-current="true">{label}</span>
                      : <Link to={`/event/${date.pubkey}:${dTagOf(date)}`} className="underline underline-offset-2 hover:text-primary">{label}</Link>}
                    {current && <Badge variant="secondary" className="text-xs">This date</Badge>}
                    {isEventCanceled(date) && <Badge variant="destructive" className="text-xs">Canceled</Badge>}
                  </li>
                );
              })}
            </ul>
            {data.shown.length < series.total && (
              <p className="mt-2 text-xs text-muted-foreground">
                Showing {data.shown.length} of {series.total} dates. The others were not found on the current relays or are not shown to you.
              </p>
            )}
          </>
        ) : isError ? (
          <div className="flex flex-wrap items-center justify-between gap-2" role="alert">
            <span className="text-muted-foreground">The other dates did not load.</span>
            <Button variant="outline" size="sm" onClick={() => refetch()}>Retry</Button>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-muted-foreground" role="status">
            {isLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Loading the other dates…
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
