import { useRetryDirectMessage, useSendDirectMessage } from './useSendDirectMessage';
import { retryInvitations, sendInvitations, type InvitationOutcome } from '@/lib/invitations';
import { lookupInboxesCached } from '@/lib/dmDelivery';
import { useNostrPublish } from './useNostrPublish';
import { readVillageFeed } from '@/lib/villageFeed';
import { locationTags } from '@/lib/location';
import { villageList } from '@/lib/villages';
import { belongsToTribe, tribeCoordinate, tribeLinkTags, villagesOf, withVillageTags } from '@/lib/contentTags';
import { latestRSVPs } from '@/lib/rsvp';
import { isCheckIn } from '@/lib/attendance';
import { useNostr } from '@nostrify/react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { NostrEvent } from '@nostrify/nostrify';
import { useVillagePreferences } from './useVillagePreferences';
import { useCurrentUser } from './useCurrentUser';
import { useTribe } from './useTribes';
import { MAX_FEED_AUTHORS, tribeEventAuthors, tribeModerators } from '@/lib/tribes';
import { dropHidden } from '@/lib/moderation';
import { seriesTags, type SeriesRef } from '@/lib/eventSeries';
import { questionTags, type EventQuestion } from '@/lib/eventQuestions';
import { eventVisibility, tribesById, visibleEvents, type EventVisibility } from '@/lib/eventVisibility';

// Event types for multi-type support (whitelisted values)
export const EVENT_TYPES = [
  'meetup',
  'gathering',
  'potluck',
  'trivia',
  'game',
  'service-day',
  'cleanup',
  'workshop',
  'skill-swap',
  'celebration',
  'ritual',
  'market',
  'swap',
  'freebie-fair',
  'mixer',
  'matchmaking',
  'council',
  'tribe-meeting'
] as const;

export type EventType = typeof EVENT_TYPES[number];

// Event visibility levels (who the app shows an event to: see lib/eventVisibility)
export type { EventVisibility };

// Optional narrowing of an event list. Who may see an event is not decided here: the
// lists apply that to every result (visibleEvents), whatever filters are given.
export interface EventFilters {
  etypes?: EventType[];
  /** Narrow to events of these visibility settings. */
  visibility?: EventVisibility[];
  dateFrom?: string;
  dateTo?: string;
  distance?: string;
  village?: string;
  search?: string;
  limit?: number;
  /** Village feeds: windows of promotion labels to read (see readVillageFeed). */
  promotionPages?: number;
}

// Hook to get events for a specific tribe
export function useTribeEvents(tribeId: string, filters: EventFilters = {}) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  // Feed authors come from the tribe's member list: refetch whenever that definition changes.
  const tribeQuery = useTribe(tribeId);
  const tribeVersion = tribeQuery.data?.id ?? null;

  // Who sees a restricted event depends on the viewer and on the tribe's member list. Both
  // are part of the cache key, and the rule is applied to whatever the cache holds with the
  // current viewer and member list, so a login, logout, account switch or membership change
  // can never leave the previous answer on screen. Without a member list (the lookup failed)
  // tribe-only events stay hidden, except from their organizer.
  const viewer = user?.pubkey;
  const tribes = tribesById([tribeQuery.data]);

  const { search, ...queryFilters } = filters;
  return useQuery({
    queryKey: ['tribe-events', tribeId, tribeVersion, queryFilters, viewer],
    select: (events: NostrEvent[]) => applyEventFilters(visibleEvents(events, viewer, tribes), { search }),
    staleTime: 60000, // Cache for 1 minute
    enabled: tribeQuery.isFetched,
    queryFn: async (c) => {
      const { signal } = c;

      // Parse tribe coordinates
      const [pubkey, dTag] = tribeId.split(':');
      if (!pubkey || !dTag) return [];

      // Events can be created by the owner, admins, moderators and event creators.
      const tribe = tribeQuery.data ?? null;
      const authors = tribe ? tribeEventAuthors(tribe).slice(0, MAX_FEED_AUTHORS) : [pubkey];

      const allowed = new Set(tribe ? tribeEventAuthors(tribe) : [pubkey]);
      const moderators = tribe ? tribeModerators(tribe) : [pubkey];
      const records = await dropHidden(nostr, await nostr.query([
        // Indexed: events tagged with the tribe coordinate (any size of tribe)
        { kinds: [36959, 31923], '#a': [tribeCoordinate(tribeId)], limit: (filters.limit || 100) + 100 },
        // Legacy: events from before the indexed tag, found through their authors
        { kinds: [36959], authors, limit: filters.limit || 100 },
        { kinds: [31923], authors, limit: 100 },
      ], { signal }), moderators, signal);
      let validEvents = records.filter(event =>
        allowed.has(event.pubkey) && belongsToTribe(event.tags, tribeId)
        && (event.kind === 36959 ? validateEnhancedEvent(event) : validateCalendarEvent(event)));

      validEvents = applyEventFilters(validEvents, queryFilters);

      // Sort by start time (upcoming events first)
      return validEvents.sort((a, b) => {
        const startA = parseInt(a.tags.find(([name]) => name === 'start')?.[1] || '0');
        const startB = parseInt(b.tags.find(([name]) => name === 'start')?.[1] || '0');
        return startA - startB;
      });
    },
  });
}

// Hook to get a specific event
export function useEvent(eventId: string) {
  const { nostr } = useNostr();

  return useQuery({
    queryKey: ['event', eventId],
    queryFn: async (c) => {
      const { signal } = c;

      // Parse event coordinates (format: pubkey:d-identifier)
      const [pubkey, dTag] = eventId.split(':');
      if (!pubkey || !dTag) {
        throw new Error('Invalid event ID format');
      }

      const events = await nostr.query([36959, 31923].map(kind => ({
        kinds: [kind], authors: [pubkey], '#d': [dTag], limit: 1,
      })), { signal });
      return events.find(validateEnhancedEvent) ?? events.find(validateCalendarEvent) ?? null;
    },
  });
}

// Hook to get RSVPs for an event
export function useEventRSVPs(eventId: string) {
  const { nostr } = useNostr();

  return useQuery({
    queryKey: ['event-rsvps', eventId],
    queryFn: async (c) => {
      const { signal } = c;

      const [pubkey, dTag] = eventId.split(':');
      if (!pubkey || !dTag) return [];

      // Query RSVPs for both enhanced (36959) and legacy (31923) event kinds
      // in a single request using multiple filters to avoid relay rate limiting
      const rsvps = await nostr.query(
        [
          {
            kinds: [31925], // Calendar Event RSVP (NIP-52)
            '#a': [
              `36959:${pubkey}:${dTag}`,
              `31923:${pubkey}:${dTag}`,
            ],
            limit: 200,
          },
        ],
        { signal },
      );

      return rsvps.filter(validateRSVPEvent);
    },

    retry: 2,
  });
}

// Hook to get self-reported check-ins for an event
export function useEventAttendance(eventId: string) {
  const { nostr } = useNostr();

  return useQuery({
    queryKey: ['event-attendance', eventId],
    queryFn: async (c) => {
      const { signal } = c;

      const [pubkey, dTag] = eventId.split(':');
      if (!pubkey || !dTag) return [];

      const events = await nostr.query([
        {
          kinds: [2073], // Self-reported check-ins
          '#a': [`31923:${pubkey}:${dTag}`, `36959:${pubkey}:${dTag}`],
          limit: 200,
        }
      ], { signal });

      return events.filter(validateAttendanceEvent);
    },
  });
}

/**
 * The viewer's own RSVP for an event, read on its own: the attendee list is capped, so a
 * missing row there says nothing about whether this person has answered.
 *
 * `null` means the relays answered and hold no RSVP from this key. While the read is
 * pending or after it failed the data is `undefined`, which is not the same thing.
 */
export function useUserRSVP(eventId: string, userPubkey?: string) {
  const { nostr } = useNostr();
  const client = useQueryClient();

  return useQuery({
    queryKey: ['user-rsvp', eventId, userPubkey],
    queryFn: async (c): Promise<NostrEvent | null> => {
      if (!userPubkey) return null;

      const { signal } = c;

      const [pubkey, dTag] = eventId.split(':');
      if (!pubkey || !dTag) return null;

      // Query both enhanced (36959) and legacy (31923) event kinds in one request
      const events = await nostr.query(
        [
          {
            kinds: [31925],
            authors: [userPubkey],
            '#a': [
              `36959:${pubkey}:${dTag}`,
              `31923:${pubkey}:${dTag}`,
            ],
            limit: 5,
          },
        ],
        { signal },
      );

      // An answer a relay already acknowledged in this session (useNostrPublish stores it
      // here) is not replaced by a read from a relay that has not caught up with it.
      const known = client.getQueryData<NostrEvent | null>(c.queryKey);

      // The user's own latest RSVP (they may have several d tags across clients)
      return latestRSVPs([...events.filter(validateRSVPEvent), ...(known ? [known] : [])])[0] ?? null;
    },
    enabled: !!userPubkey,
  });
}

// Hook to get events by village
export function useVillageEvents(villageSlugOrList: string | string[], filters: EventFilters = {}) {
  const { nostr } = useNostr();
  const { preferences } = useVillagePreferences();
  const { user } = useCurrentUser();

  const { search, ...queryFilters } = filters;
  const villages = villageList(villageSlugOrList);
  // The same rule as the tribe list, applied for the current viewer every time the list is
  // read from the cache. The feed is read together with the definitions of the tribes its
  // events name. A definition this app has read or published since then (a member added or
  // removed here updates it at once) replaces the feed's own copy when it is newer, so a
  // membership change never waits for the feed to be read again.
  const viewer = user?.pubkey;
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ['village-events', villages, queryFilters, preferences.hiddenTribes, viewer],
    select: ({ events, tribes }: { events: NostrEvent[]; tribes: NostrEvent[] }) => {
      const known = queryClient.getQueriesData<NostrEvent | null>({ queryKey: ['tribe'] }).map(([, tribe]) => tribe);
      return applyEventFilters(visibleEvents(events, viewer, tribesById([...tribes, ...known])), { search });
    },
    staleTime: 30000, // Consider data fresh for 30 seconds
    queryFn: async (c) => {
      const { signal } = c;


      const { events: villageEvents, tribes } = await readVillageFeed(nostr, villages,
        [{ kinds: [36959], limit: filters.limit || 150 }, { kinds: [31923], limit: 50 }], signal, { promotionPages: filters.promotionPages });

      // Validate events
      const validEvents = villageEvents.filter(event =>
        event.kind === 36959 ? validateEnhancedEvent(event) : validateCalendarEvent(event)
      );

      let filteredEvents = applyEventFilters(validEvents, queryFilters);

      // Filter out events from hidden tribes
      filteredEvents = filteredEvents.filter(event => {
        const tribeTag = event.tags.find(([name]) => name === 'tribe')?.[1];
        return !tribeTag || !preferences.hiddenTribes.includes(tribeTag);
      });


      // Sort by start time (upcoming events first)
      filteredEvents.sort((a, b) => {
        const startA = parseInt(a.tags.find(([name]) => name === 'start')?.[1] || '0');
        const startB = parseInt(b.tags.find(([name]) => name === 'start')?.[1] || '0');
        return startA - startB;
      });
      return { events: filteredEvents, tribes };
    },
  });
}

// Hook to promote an event to villages (creates label AND updates event with village tags)
export function usePromoteEventToVillages() {
  const queryClient = useQueryClient();
  const { user } = useCurrentUser();
  const { mutateAsync: publish } = useNostrPublish();
  return useMutation({
    mutationFn: async (data: {
      event: NostrEvent;
      villages: string[];
      reason?: string;
    }) => {
      const { event, villages, reason } = data;

      // Parse event data
      const dTag = event.tags.find(([name]) => name === 'd')?.[1];
      if (!dTag) {
        throw new Error('Event missing d tag');
      }

      const eventId = `${event.pubkey}:${dTag}`;

      // Get existing village tags
      const existingVillageTags = villagesOf(event.tags);
      const newVillages = villages.filter(v => !existingVillageTags.includes(v));
      const allVillages = [...existingVillageTags, ...newVillages];

      // Create updated event with village tags
      const updatedTags = withVillageTags(event.tags, allVillages);

      const updatedEvent = {
        kind: event.kind,
        content: event.content,
        tags: updatedTags,
        created_at: Math.floor(Date.now() / 1000),
      };

      // Create promotion label
      const labelTags: string[][] = [
        ['a', `${event.kind}:${event.pubkey}:${dTag}`],
        ['l', 'village-promoted', 'promotion'],
        ['L', 'promotion'],
        ['alt', `Event promoted to villages: ${villages.join(', ')}`],
      ];

      // Add village context to label
      // Legacy `village` tags plus indexed `t` village topics, so readers can find this
      // promotion by village (relays only index single-letter tags)
      labelTags.splice(0, labelTags.length, ...withVillageTags(labelTags, villages));

      const promotionLabel = {
        kind: 1985,
        content: reason || `Promoted to ${villages.join(', ')}`,
        tags: labelTags,
        created_at: Math.floor(Date.now() / 1000),
      };

      // Only the author can replace their own event; anyone else promoting it would
      // publish a copy under their own key. The label alone carries the promotion.
      const target = data.event;
      if (user?.pubkey === target.pubkey) await publish(updatedEvent);
      await publish(promotionLabel);
      return {
        eventId,
        updatedEvent,
        promotionLabel,
        villages: allVillages,
      };
    },
    onSuccess: (result) => {
      // Invalidate relevant queries
      queryClient.invalidateQueries({
        queryKey: ['event', result.eventId]
      });
      queryClient.invalidateQueries({
        queryKey: ['tribe-events']
      });
      queryClient.invalidateQueries({
        queryKey: ['village-events']
      });

      // Invalidate specific village queries
      result.villages.forEach(village => {
        queryClient.invalidateQueries({
          queryKey: ['village-events', village]
        });
      });
    },
  });
}

/**
 * Everything an enhanced event publishes. All of it is public on Nostr: `visibility` and the
 * invitee `p` tags are display and invitation hints for apps, not access control. Exact
 * addresses and confidential instructions are not accepted here; they only travel in the
 * encrypted invitation message (see `buildPrivateDetailsMessage`).
 */
export interface EnhancedEventInput {
  tribe: string;
  title: string;
  summary?: string;
  content: string;
  start: number;
  end?: number;
  place: string;
  lat?: number;
  lon?: number;
  image?: string; // Event image URL
  etypes: EventType[];
  visibility: EventVisibility;
  villages?: string[];
  invitees?: string[];
  typeSpecificData?: Record<string, string | string[]>;
  dTag?: string; // For updates
  /** One date of a series: its place in it and the zone its local time was chosen in (all public). */
  series?: SeriesRef & { zone: string };
  /** Questions asked with the RSVP (public). Answers are never part of an event. */
  questions?: EventQuestion[];
}

/** The unsigned kind 36959 event for `data` (pure; every field in it is public). */
export function buildEnhancedEventTemplate(data: EnhancedEventInput, now = Math.floor(Date.now() / 1000)) {
  // Generate a unique d tag if not provided (for updates)
  const dTag = data.dTag || `event-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

  // Build tags array
  const tags: string[][] = [
    ['d', dTag],
    // Indexed tribe coordinate plus the legacy d-tag reference
    ...tribeLinkTags(data.tribe),
    ['title', data.title],
    ...(data.summary ? [['summary', data.summary]] : []),
    ['start', data.start.toString()],
    ['place', data.place],
    // Optional, coarse location (geohash cell of about 1 km)
    ...locationTags(data.lat, data.lon),
    ['visibility', data.visibility],
    ['alt', 'Community event for local participation'],
  ];

  // Add image tag if provided
  if (data.image) {
    tags.push(['image', data.image]);
  }

  // Add end time if provided
  if (data.end) {
    tags.push(['end', data.end.toString()]);
  }

  // Add event types
  data.etypes.forEach(etype => {
    tags.push(['etype', etype]);
  });

  // Add village tags (legacy + indexed)
  tags.splice(0, tags.length, ...withVillageTags(tags, data.villages ?? []));

  // Invitees of invite-only events (public: anyone can read who was invited)
  if (data.visibility === 'private' && data.invitees && data.invitees.length > 0) {
    data.invitees.forEach(invitee => {
      tags.push(['p', invitee]);
    });
  }

  // One date of a series: the tags its other dates are found by
  if (data.series) {
    tags.push(...seriesTags(data.series, data.series.zone));
  }

  // The questions asked with the RSVP: public, one tag each, in order
  if (data.questions?.length) {
    tags.push(...questionTags(data.questions));
  }

  // Add type-specific tags
  if (data.typeSpecificData) {
    Object.entries(data.typeSpecificData).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        value.forEach(v => tags.push([key, v]));
      } else {
        tags.push([key, value]);
      }
    });
  }

  return { dTag, template: { kind: 36959, content: data.content, tags, created_at: now } };
}

// Hook to create or update an enhanced event
export function useCreateEnhancedEvent() {
  const { mutateAsync: publish } = useNostrPublish();
  return useMutation({
    mutationFn: async (data: EnhancedEventInput) => {
      const { dTag, template } = buildEnhancedEventTemplate(data);
      const published = await publish(template);
      return {
        ...data,
        dTag,
        eventData: published,
        eventId: `${published.pubkey}:${dTag}`,
      };
    },
  });
}

/**
 * The invitation sent to each invitee as an encrypted direct message. This is the only place
 * private details and an exact location go; the published event never contains them.
 */
export function buildPrivateDetailsMessage(data: {
  eventId: string;
  eventTitle: string;
  privateDetails: string;
  exactLocation?: string;
  organizer: string;
}): string {
  return `🔒 Private Event Details: ${data.eventTitle}

${data.privateDetails}

${data.exactLocation ? `📍 Exact Location: ${data.exactLocation}` : ''}

Event ID: ${data.eventId}
Organizer: ${data.organizer}

The organizer shared these details with you in an encrypted message. The event listing itself is public; please don't repost these details.`;
}

export { invitationsComplete, type InvitationOutcome } from '@/lib/invitations';

// Hook to send private event details via DM, reporting what reached whom
export function useSendPrivateEventDetails() {
  const { nostr } = useNostr();
  const { mutateAsync: send } = useSendDirectMessage();
  return useMutation({
    mutationFn: async (data: {
      eventId: string;
      eventTitle: string;
      invitees: string[];
      privateDetails: string;
      exactLocation?: string;
      organizer: string;
    }): Promise<InvitationOutcome> => {
      const message = buildPrivateDetailsMessage(data);
      // One inbox lookup for the whole batch (every invitee and the organizer's own copies)
      await lookupInboxesCached(nostr, [...new Set(data.invitees), data.organizer]);
      return sendInvitations(send, data.eventId, data.invitees, message);
    },
  });
}

// Retry only the invitations (or the organizer's copies) that didn't go through
export function useRetryInvitations() {
  const { mutateAsync: send } = useSendDirectMessage();
  const { mutateAsync: retry } = useRetryDirectMessage();
  return useMutation({
    mutationFn: (outcome: InvitationOutcome): Promise<InvitationOutcome> => retryInvitations(outcome, send, retry),
  });
}

// Hook to create an event label (for moderation)
export function useCreateEventLabel() {
  const queryClient = useQueryClient();
  const { mutateAsync: publish } = useNostrPublish();
  return useMutation({
    mutationFn: async (data: {
      eventId: string;
      eventKind: 36959 | 31923;
      label: string;
      /** Villages a promotion or feature label applies to. */
      villages?: string[];
      namespace?: string;
      content?: string;
    }) => {
      // Parse event coordinates
      const [pubkey, dTag] = data.eventId.split(':');
      if (!pubkey || !dTag) {
        throw new Error('Invalid event ID format');
      }

      // Build tags array
      const tags: string[][] = [
        ['a', `${data.eventKind}:${pubkey}:${dTag}`],
        ['l', data.label, data.namespace || 'ugc'],
        ['alt', `Event moderation label: ${data.label}`],
      ];

      // Legacy `village` tags plus indexed `t` village topics (see promotion discovery)
      if (data.villages?.length) tags.splice(0, tags.length, ...withVillageTags(tags, data.villages));

      // Add namespace tag if provided
      if (data.namespace) {
        tags.push(['L', data.namespace]);
      }

      // Create the event
      const eventData = {
        kind: 1985,
        content: data.content || '',
        tags,
        created_at: Math.floor(Date.now() / 1000),
      };

      await publish(eventData);
      return { ...data, eventData };
    },
    onSuccess: (_, variables) => {
      // Invalidate labels for this event
      queryClient.invalidateQueries({
        queryKey: ['event-labels', variables.eventId]
      });

      // If this is a village promotion, invalidate village events
      if (variables.label === 'village-promoted') {
        queryClient.invalidateQueries({
          queryKey: ['village-events']
        });
      }
    },
  });
}

// Validate calendar event structure
export function validateCalendarEvent(event: NostrEvent): boolean {
  if (event.kind !== 31923) return false;

  const dTag = event.tags.find(([name]) => name === 'd')?.[1];
  const titleTag = event.tags.find(([name]) => name === 'title')?.[1];
  const startTag = event.tags.find(([name]) => name === 'start')?.[1];

  if (!dTag || !titleTag || !startTag) return false;

  // Validate start timestamp
  const timestamp = parseInt(startTag);
  if (isNaN(timestamp) || timestamp <= 0) return false;

  return true;
}

// Validate RSVP event structure
export function validateRSVPEvent(event: NostrEvent): boolean {
  if (event.kind !== 31925) return false;

  const dTag = event.tags.find(([name]) => name === 'd')?.[1];
  const aTag = event.tags.find(([name]) => name === 'a')?.[1];
  const statusTag = event.tags.find(([name]) => name === 'status')?.[1];

  if (!dTag || !aTag || !statusTag) return false;
  if (!['accepted', 'declined', 'tentative'].includes(statusTag)) return false;

  return true;
}

// Validate enhanced event structure
export function validateEnhancedEvent(event: NostrEvent): boolean {
  if (event.kind !== 36959) {
    return false;
  }

  const dTag = event.tags.find(([name]) => name === 'd')?.[1];
  const tribeTag = event.tags.find(([name]) => name === 'tribe')?.[1];
  const titleTag = event.tags.find(([name]) => name === 'title')?.[1];
  const startTag = event.tags.find(([name]) => name === 'start')?.[1];
  const placeTag = event.tags.find(([name]) => name === 'place')?.[1];

  // Required tags (coordinates are optional)
  if (!dTag || !tribeTag || !titleTag || !startTag || !placeTag) {
    return false;
  }

  // Validate start timestamp
  const timestamp = parseInt(startTag);
  if (isNaN(timestamp) || timestamp <= 0) {
    return false;
  }


  // Validate event types (OPTIONAL for backward compatibility with old events)
  const etypeTags = event.tags.filter(([name]) => name === 'etype');
  if (etypeTags.length > 0) {
    // If event has etype tags, validate them
    for (const [, etype] of etypeTags) {
      if (!EVENT_TYPES.includes(etype as EventType)) return false;
    }
  }
  // If no etype tags, event is still valid (backward compatibility)

  // Validate visibility
  const visibilityTag = event.tags.find(([name]) => name === 'visibility')?.[1];
  if (visibilityTag && !['public', 'tribe-only', 'private'].includes(visibilityTag)) return false;

  // Validate content length (increased to 2000 for detailed descriptions)
  if (event.content.length > 2000) {
    return false;
  }


  return true;
}

// Validate attendance event structure (self-reported check-ins; see lib/attendance)
export function validateAttendanceEvent(event: NostrEvent): boolean {
  return isCheckIn(event);
}

// Narrow a list by the optional filters. This never decides who may see an event.
export function applyEventFilters(events: NostrEvent[], filters: EventFilters): NostrEvent[] {
  let filteredEvents = events;

  // Filter by event types
  if (filters.etypes && filters.etypes.length > 0) {
    filteredEvents = filteredEvents.filter(event => {
      const eventTypes = event.tags.filter(([name]) => name === 'etype').map(([, value]) => value);
      return filters.etypes!.some(filterType => eventTypes.includes(filterType));
    });
  }

  // Narrow by visibility setting
  if (filters.visibility && filters.visibility.length > 0) {
    filteredEvents = filteredEvents.filter(event => filters.visibility!.includes(eventVisibility(event)));
  }

  // Filter by date range
  if (filters.dateFrom || filters.dateTo) {
    filteredEvents = filteredEvents.filter(event => {
      const startTime = parseInt(event.tags.find(([name]) => name === 'start')?.[1] || '0');

      if (filters.dateFrom) {
        const fromTime = new Date(filters.dateFrom).getTime() / 1000;
        if (startTime < fromTime) return false;
      }

      if (filters.dateTo) {
        const toTime = new Date(filters.dateTo).getTime() / 1000;
        if (startTime > toTime) return false;
      }

      return true;
    });
  }

  // Filter by search term
  if (filters.search) {
    const searchLower = filters.search.toLowerCase();
    filteredEvents = filteredEvents.filter(event => {
      const title = event.tags.find(([name]) => name === 'title')?.[1] || '';
      const summary = event.tags.find(([name]) => name === 'summary')?.[1] || '';
      const place = event.tags.find(([name]) => name === 'place')?.[1] || '';
      const eventTypes = event.tags.filter(([name]) => name === 'etype').map(([, value]) => value).join(' ');

      return title.toLowerCase().includes(searchLower) ||
             summary.toLowerCase().includes(searchLower) ||
             place.toLowerCase().includes(searchLower) ||
             eventTypes.toLowerCase().includes(searchLower) ||
             event.content.toLowerCase().includes(searchLower);
    });
  }

  return filteredEvents;
}

// Helper function to get event type display info
export function getEventTypeInfo(etype: EventType) {
  const typeInfo = {
    meetup: { emoji: '👥', label: 'Meetup' },
    gathering: { emoji: '👥', label: 'Gathering' },
    potluck: { emoji: '🍲', label: 'Potluck' },
    trivia: { emoji: '🧠', label: 'Trivia' },
    game: { emoji: '🎮', label: 'Game' },
    'service-day': { emoji: '🧹', label: 'Service Day' },
    cleanup: { emoji: '🧹', label: 'Cleanup' },
    workshop: { emoji: '🛠️', label: 'Workshop' },
    'skill-swap': { emoji: '🤝', label: 'Skill Swap' },
    celebration: { emoji: '🎉', label: 'Celebration' },
    ritual: { emoji: '🕯️', label: 'Ritual' },
    market: { emoji: '🛒', label: 'Market' },
    swap: { emoji: '🔄', label: 'Swap' },
    'freebie-fair': { emoji: '🎁', label: 'Freebie Fair' },
    mixer: { emoji: '💫', label: 'Mixer' },
    matchmaking: { emoji: '💕', label: 'Matchmaking' },
    council: { emoji: '🏛️', label: 'Council' },
    'tribe-meeting': { emoji: '🏛️', label: 'Tribe Meeting' },
  };

  return typeInfo[etype] || { emoji: '📅', label: etype };
}