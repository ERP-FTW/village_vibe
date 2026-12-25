import { useState } from "react";
import { format } from "date-fns";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MAX_SERIES_DATES, SERIES_REPEATS, describeRepeat, formatCalendarDate, isCalendarDate, isClockTime,
  type PlannedDate, type SeriesProposal, type SeriesRepeat, type SeriesSettings,
} from "@/lib/eventSeries";

interface EventSeriesFieldsProps {
  value: SeriesSettings;
  onChange: (patch: Partial<SeriesSettings>) => void;
  /** The form's own date and time: the first date, and the local time of every date. */
  anchor: string;
  time: string;
  /** The IANA zone the local times are in. */
  zone: string;
  proposal: SeriesProposal;
  planned: PlannedDate[];
  /** How many people get an invitation for each date (0 when none are sent). */
  inviteesPerDate: number;
}

const SELECT = "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 md:text-sm";

/** "2:00 PM" for "14:00". */
function clockLabel(time: string): string {
  if (!isClockTime(time)) return '';
  const [hour, minute] = time.split(':').map(Number);
  return format(new Date(2000, 0, 1, hour, minute), 'p');
}

/**
 * The Repeat section of the event form: the pattern, where it ends, and a preview of every
 * date it would publish. Each date becomes its own event; the preview is what gets sent.
 */
export function EventSeriesFields({ value, onChange, anchor, time, zone, proposal, planned, inviteesPerDate }: EventSeriesFieldsProps) {
  const [customEntry, setCustomEntry] = useState('');
  const repeats = value.repeat !== 'none';
  const pattern = repeats && value.repeat !== 'custom';
  const shifted = new Set(planned.filter(date => date.shifted).map(date => date.date));
  const count = planned.length;

  const addCustom = () => {
    if (isCalendarDate(customEntry) && customEntry !== anchor && !value.customDates.includes(customEntry)) {
      onChange({ customDates: [...value.customDates, customEntry].sort() });
    }
    setCustomEntry('');
  };

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="event-repeat">Repeat</Label>
        <select
          id="event-repeat"
          className={SELECT}
          value={value.repeat}
          onChange={(e) => onChange({ repeat: e.target.value as SeriesRepeat, skipped: [] })}
        >
          {SERIES_REPEATS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        {pattern && isCalendarDate(anchor) && (
          <p className="text-xs text-muted-foreground">{describeRepeat(value.repeat, anchor)}, starting on the date above.</p>
        )}
      </div>

      {pattern && (
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="event-series-end">Ends</Label>
            <select
              id="event-series-end"
              className={SELECT}
              value={value.endType}
              onChange={(e) => onChange({ endType: e.target.value as SeriesSettings['endType'], skipped: [] })}
            >
              <option value="count">After a number of dates</option>
              <option value="until">On a day</option>
            </select>
          </div>
          {value.endType === 'count' ? (
            <div className="space-y-2">
              <Label htmlFor="event-series-count">Number of dates</Label>
              <Input
                id="event-series-count"
                type="number"
                inputMode="numeric"
                min={1}
                value={value.count}
                onChange={(e) => onChange({ count: e.target.value, skipped: [] })}
              />
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="event-series-until">Last day (included)</Label>
              <Input
                id="event-series-until"
                type="date"
                min={anchor || undefined}
                value={value.until}
                onChange={(e) => onChange({ until: e.target.value, skipped: [] })}
              />
            </div>
          )}
        </div>
      )}

      {value.repeat === 'custom' && (
        <div className="space-y-2">
          <Label htmlFor="event-series-custom">Add another date</Label>
          <div className="flex gap-2">
            <Input
              id="event-series-custom"
              type="date"
              value={customEntry}
              onChange={(e) => setCustomEntry(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addCustom();
                }
              }}
            />
            <Button type="button" variant="outline" onClick={addCustom} className="shrink-0">
              <Plus className="h-4 w-4 sm:mr-1" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Add date</span>
            </Button>
          </div>
        </div>
      )}

      {repeats && (
        <div className="space-y-2 rounded-md border p-3" role="group" aria-labelledby="event-series-preview">
          <p id="event-series-preview" className="text-sm font-medium">
            {proposal.problem ? 'Dates' : `Dates (${count} of ${proposal.dates.length} selected)`}
          </p>
          {proposal.problem ? (
            <p className="text-sm text-muted-foreground">{proposal.problem}</p>
          ) : (
            <ul aria-label="Proposed dates" className="space-y-1.5">
              {proposal.dates.map(date => {
                const included = !value.skipped.includes(date);
                const custom = value.repeat === 'custom' && date !== anchor;
                return (
                  <li key={date} className="flex items-start gap-2 text-sm">
                    <Checkbox
                      id={`event-series-date-${date}`}
                      checked={included}
                      onCheckedChange={(checked) => onChange({
                        skipped: checked === true ? value.skipped.filter(other => other !== date) : [...value.skipped, date],
                      })}
                      className="mt-0.5"
                    />
                    <label htmlFor={`event-series-date-${date}`} className={`min-w-0 flex-1 cursor-pointer leading-tight ${included ? '' : 'text-muted-foreground line-through'}`}>
                      {formatCalendarDate(date)}{clockLabel(time) && ` · ${clockLabel(time)}`}
                      {included && shifted.has(date) && (
                        <span className="block text-xs text-destructive no-underline" role="alert">
                          {clockLabel(time)} does not exist on this date in {zone} (the clocks change). Skip it or choose another time.
                        </span>
                      )}
                    </label>
                    {custom && (
                      <Button
                        type="button" variant="ghost" size="sm" className="h-6 w-6 shrink-0 p-0"
                        aria-label={`Remove ${formatCalendarDate(date)}`}
                        onClick={() => onChange({ customDates: value.customDates.filter(other => other !== date), skipped: value.skipped.filter(other => other !== date) })}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {proposal.gaps.length > 0 && (
            <p className="text-xs text-muted-foreground">Not included: {proposal.gaps.join('; ')}.</p>
          )}
          {proposal.tooMany && (
            <p className="text-sm text-destructive" role="alert">
              That is more than {MAX_SERIES_DATES} dates. Shorten the series; nothing is published until it fits.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Times are local to <strong className="font-medium text-foreground">{zone}</strong> and stay at the same clock time when the clocks change.
            A series can have up to {MAX_SERIES_DATES} dates.
          </p>
          {!proposal.problem && (
            <p className="text-sm" aria-live="polite">
              {count === 0
                ? 'No date is selected.'
                : `Publishes ${count} separate ${count === 1 ? 'event' : 'events'}`}
              {count > 0 && inviteesPerDate > 0 && ` and sends ${count * inviteesPerDate} ${count * inviteesPerDate === 1 ? 'invitation' : 'invitations'} (${inviteesPerDate} ${inviteesPerDate === 1 ? 'person' : 'people'} × ${count} ${count === 1 ? 'date' : 'dates'})`}
              {count > 0 && '.'}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Each date is its own event with its own RSVPs. That they belong to one series, and their order in it, is public.
          </p>
        </div>
      )}
    </div>
  );
}
