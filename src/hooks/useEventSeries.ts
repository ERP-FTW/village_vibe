import { useCallback, useRef } from 'react';
import { useNostr } from '@nostrify/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NostrEvent } from '@nostrify/nostrify';
import { useCurrentUser } from './useCurrentUser';
import { useNostrPublish } from './useNostrPublish';
import { useTribe } from './useTribes';
import {
  useCreateEnhancedEvent, useRetryInvitations, useSendPrivateEventDetails, validateEnhancedEvent, buildPrivateDetailsMessage,
} from './useEvents';
import { eventInputOf, type EventFormData } from '@/lib/eventForm';
import type { EventRevision } from '@/lib/eventEdit';
import { eventAccess, eventTribeId } from '@/lib/eventVisibility';
import { invitationsComplete, type InvitationOutcome } from '@/lib/invitations';
import { describeError } from '@/lib/dmDelivery';
import { dropHidden } from '@/lib/moderation';
import { tribeModerators } from '@/lib/tribes';
import { shortNpub } from '@/lib/npub';
import {
  formatCalendarDate, scopeMembers, seriesDTag, seriesDTags, seriesMembers, seriesOf,
  type PlannedDate, type SeriesMember, type SeriesScope,
} from '@/lib/eventSeries';

// A publish goes to several relays; say why the first one refused, not "All promises were rejected".
const describe = describeError;
const dTagOf = (event: NostrEvent) => event.tags.find(([name]) => name === 'd')?.[1] ?? '';

// --- reading the other dates ---------------------------------------------------------------------

export interface SeriesDates {
  /** Every date that was found and belongs to the series, by start time. For the organizer. */
  all: SeriesMember[];
  /** The dates the viewer is shown: `all` after the visibility rule and tribe moderation. */
  shown: SeriesMember[];
  /** Ordinals no record was found for on the current relays. */
  missing: number[];
  /** Ordinals whose newest record does not belong to the series. */
  conflicting: number[];
}

/**
 * The dates of the series `event` belongs to. Nothing is read until `enabled`; then one
 * author-scoped lookup of the addresses the event's own metadata implies (plus the
 * moderation labels for what it returns). No tag other than `d` is queried.
 */
export function useSeriesEvents(event: NostrEvent | null | undefined, enabled: boolean) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const series = event ? seriesOf(event) : null;
  const tribeId = (event && eventTribeId(event)) || '';
  const tribe = useTribe(enabled && series ? tribeId : '');
  const viewer = user?.pubkey;

  return useQuery({
    queryKey: ['event-series', event?.pubkey, series?.token, series?.total, viewer ?? null, tribe.data?.id ?? null],
    enabled: enabled && !!event && !!series && (!tribeId || !tribe.isLoading),
    queryFn: async ({ signal }): Promise<SeriesDates> => {
      if (!event || !series) return { all: [], shown: [], missing: [], conflicting: [] };
      const found = await nostr.query(
        [{ kinds: [36959], authors: [event.pubkey], '#d': seriesDTags(series), limit: series.total }],
        { signal },
      );
      const { members, missing, conflicting } = seriesMembers(event, found, validateEnhancedEvent);
      // The same rules as every list: who the event is shown to, then what moderators hid.
      const allowed = members.filter(member => eventAccess(member.event, viewer, tribeId ? tribe.data ?? undefined : null) === 'visible');
      const kept = tribe.data
        ? new Set((await dropHidden(nostr, allowed.map(member => member.event), tribeModerators(tribe.data), signal)).map(kept => kept.id))
        : null;
      return { all: members, shown: kept ? allowed.filter(member => kept.has(member.event.id)) : allowed, missing, conflicting };
    },
  });
}

// --- publishing the dates one by one ---------------------------------------------------------------

export interface SeriesItem extends PlannedDate {
  ordinal: number;
  dTag: string;
  /**
   * `not-sent`: nothing was tried. `published`: a relay acknowledged it. `failed`: the attempt
   * did not come back acknowledged, which does not prove that nothing arrived.
   */
  status: 'not-sent' | 'published' | 'failed';
  error?: string;
  /** Set once invitations for this date were attempted. */
  invitation?: InvitationOutcome;
}

/** A confirmed plan and what became of each date. Held in memory only, while the form is open. */
export interface SeriesRun {
  /** The account that confirmed the plan. Nobody else continues it. */
  author: string;
  tribe: string;
  token: string;
  zone: string;
  /** The form as confirmed, including what is only ever sent in encrypted invitations. */
  form: EventFormData;
  invitees: string[];
  items: SeriesItem[];
  /** Why the run stopped before the last date, worded for the organizer. */
  stopped?: string;
}

/** A plan frozen for sending: one token, and a stable address per date. */
export function newSeriesRun(input: {
  author: string; tribe: string; token: string; zone: string; form: EventFormData; invitees: string[]; planned: PlannedDate[];
}): SeriesRun {
  const { planned, ...rest } = input;
  return {
    ...rest,
    items: planned.map((date, index) => ({ ...date, ordinal: index + 1, dTag: seriesDTag(input.token, index + 1), status: 'not-sent' as const })),
  };
}

const wantsInvitations = (run: SeriesRun) => run.form.visibility === 'private' && run.form.sendDMs && run.invitees.length > 0;

const itemDone = (run: SeriesRun, item: SeriesItem) =>
  item.status === 'published' && (!wantsInvitations(run) || (!!item.invitation && invitationsComplete(item.invitation)));

/** Every date is acknowledged, and every invitation that was asked for is delivered. */
export function seriesComplete(run: SeriesRun): boolean {
  return run.items.every(item => itemDone(run, item));
}

/**
 * Sends what is still missing of a series, one date after the other, and reports each step.
 *
 * - A date that was acknowledged is never published again; only its invitations are retried.
 * - A date whose earlier attempt failed is looked up at its address first, and is written
 *   again only if it is not there.
 * - The run stops at the first date that cannot be published, and at once if the logged-in
 *   account is no longer the one that confirmed the plan.
 */
export function useSeriesPublisher() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { mutateAsync: createEnhancedEvent } = useCreateEnhancedEvent();
  const { mutateAsync: sendPrivateDetails } = useSendPrivateEventDetails();
  const { mutateAsync: retryInvitations } = useRetryInvitations();
  // Read at each step, not captured: the account can change while a run is under way.
  const current = useRef(user?.pubkey);
  current.current = user?.pubkey;

  return useCallback(async (start: SeriesRun, onProgress: (run: SeriesRun) => void): Promise<SeriesRun> => {
    let run: SeriesRun = { ...start, stopped: undefined };
    const update = (ordinal: number, patch: Partial<SeriesItem>) => {
      run = { ...run, items: run.items.map(item => (item.ordinal === ordinal ? { ...item, ...patch } : item)) };
      onProgress(run);
    };
    const stop = (reason: string) => {
      run = { ...run, stopped: reason };
      onProgress(run);
      return run;
    };

    for (const { ordinal } of start.items) {
      const item = () => run.items.find(entry => entry.ordinal === ordinal)!;
      if (itemDone(run, item())) continue;
      if (current.current !== run.author) {
        return stop(`The account changed. Switch back to ${shortNpub(run.author)} to send the rest.`);
      }

      if (item().status !== 'published') {
        const series = { token: run.token, ordinal, total: run.items.length };
        if (item().status === 'failed') {
          // The failed attempt may still have reached a relay: look before writing again.
          try {
            const found = await nostr.query(
              [{ kinds: [36959], authors: [run.author], '#d': [item().dTag], limit: 1 }],
              { signal: AbortSignal.timeout(5000) },
            );
            const there = found.some(event => event.pubkey === run.author && seriesOf(event)?.token === run.token && seriesOf(event)?.ordinal === ordinal);
            if (there) update(ordinal, { status: 'published', error: undefined });
          } catch (error) {
            return stop(`Could not check whether ${formatCalendarDate(item().date)} was already published (${describe(error)}). Nothing was sent again.`);
          }
        }
        if (item().status !== 'published') {
          try {
            const published = await createEnhancedEvent({
              ...eventInputOf(run.form, run.tribe, run.invitees, item().start),
              dTag: item().dTag,
              series: { ...series, zone: run.zone },
            });
            if (published.eventData.pubkey !== run.author) {
              update(ordinal, { status: 'failed', error: 'it was signed by another account' });
              return stop(`The account changed. Switch back to ${shortNpub(run.author)} to send the rest.`);
            }
            update(ordinal, { status: 'published', error: undefined });
          } catch (error) {
            update(ordinal, { status: 'failed', error: describe(error) });
            return stop(`${formatCalendarDate(item().date)} was not published, so the dates after it were not sent.`);
          }
        }
      }

      if (wantsInvitations(run)) {
        const eventId = `${run.author}:${item().dTag}`;
        const earlier = item().invitation;
        if (earlier) {
          const invitation = await retryInvitations(earlier).catch(() => earlier);
          update(ordinal, { invitation });
        } else {
          const details = {
            eventId,
            eventTitle: `${run.form.title.trim()} (${formatCalendarDate(item().date)}, ${run.form.time})`,
            invitees: run.invitees,
            privateDetails: run.form.privateDetails.trim() || 'See you there!',
            exactLocation: run.form.exactLocation.trim() || run.form.place.trim(),
            organizer: run.author,
          };
          // The date is published from here on: a failed invitation is recorded, never a reason to publish again.
          const invitation = await sendPrivateDetails(details).catch((error): InvitationOutcome => ({
            eventId, message: buildPrivateDetailsMessage(details), deliveries: [],
            unprepared: run.invitees.map(recipient => ({ recipient, error: describe(error) })),
          }));
          update(ordinal, { invitation });
        }
      }
    }
    onProgress(run);
    return run;
  }, [nostr, createEnhancedEvent, sendPrivateDetails, retryInvitations]);
}

// --- editing and canceling ---------------------------------------------------------------------------

export interface RevisionOutcome {
  dTag: string;
  /** The record the change was applied to (the newest one found). */
  record: NostrEvent;
  status: 'saved' | 'failed' | 'not-attempted';
  error?: string;
}

/**
 * Replaces events of the logged-in organizer, one after the other, each at its own address.
 *
 * The newest signed record of every address is read first and the change is built from that,
 * so tags written since the page was loaded are kept. It stops at the first record that
 * cannot be saved and reports every record, so a partial result is never shown as complete.
 */
export function useReviseEvents() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  const queryClient = useQueryClient();
  const current = useRef(user?.pubkey);
  current.current = user?.pubkey;

  return useCallback(async (
    records: NostrEvent[],
    build: (latest: NostrEvent) => { revision: EventRevision } | { problem: string },
  ): Promise<RevisionOutcome[]> => {
    if (!records.length) return [];
    const author = records[0].pubkey;
    if (current.current !== author || records.some(record => record.pubkey !== author || record.kind !== 36959)) {
      throw new Error('Only the organizer can change these events.');
    }

    // Throws when no relay answers: nothing is changed from a copy that may be out of date.
    const fresh = await nostr.query(
      [{ kinds: [36959], authors: [author], '#d': records.map(dTagOf), limit: records.length }],
      { signal: AbortSignal.timeout(5000) },
    );
    const newest = (record: NostrEvent) => [record, ...fresh.filter(event => event.pubkey === author && event.kind === record.kind && dTagOf(event) === dTagOf(record))]
      .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0];

    const outcomes: RevisionOutcome[] = records.map(record => ({ dTag: dTagOf(record), record: newest(record), status: 'not-attempted' }));
    // Every change is worked out before the first write, so a date that cannot take it stops all of them.
    const revisions: EventRevision[] = [];
    for (const outcome of outcomes) {
      const built = build(outcome.record);
      if ('problem' in built) throw new Error(built.problem);
      revisions.push(built.revision);
    }

    for (const [index, outcome] of outcomes.entries()) {
      if (current.current !== author) {
        outcome.error = 'the account changed';
        break;
      }
      try {
        const signed = await publish(revisions[index]);
        outcome.status = 'saved';
        queryClient.setQueryData(['event', `${author}:${outcome.dTag}`], signed);
      } catch (error) {
        outcome.status = 'failed';
        outcome.error = describe(error);
        break;
      }
    }
    return outcomes;
  }, [nostr, publish, queryClient]);
}

/** The records a change with `scope` applies to, or null while the series is not known. */
export function affectedRecords(event: NostrEvent, scope: SeriesScope, dates: SeriesDates | undefined): SeriesMember[] | null {
  if (scope === 'this' || !seriesOf(event)) return scopeMembers(event, dates?.all ?? [], 'this');
  return dates ? scopeMembers(event, dates.all, scope) : null;
}
