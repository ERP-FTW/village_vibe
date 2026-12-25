# Village Vibe - Custom Nostr Implementation

This document describes the custom Nostr event kinds and extensions used by Village Vibe for community stories, events, services, and village aggregation.

## Linking Content to Tribes and Villages

Events (36959, 31923), stories (30023) and services (38857, 30627) are linked to their tribe and villages with relay-indexed single-letter tags. Each link is also written in the legacy multi-letter form, so older clients keep working. Goods (30402) carry the tribe link only; they are not shown in village feeds.

| Link | Indexed tags (query with) | Legacy tag (still written) |
|---|---|---|
| Tribe | `["a", "34550:<tribe-owner-pubkey>:<tribe-d-tag>"]` (`#a`) | `["tribe", "<tribe-d-tag>"]` |
| Village | `["t", "village"]` and `["t", "village-<slug>"]` (`#t`) | `["village", "<slug>"]` |

- Village slugs are lowercase ASCII words joined by `-`, for example `east-side`.
- A tribe feed accepts content tagged with the tribe coordinate only from the tribe's members. Events are accepted only from the owner, admins, moderators and event creators.
- A tribe feed drops content that a tribe moderator has labelled `tribe-hidden` (kind 1985).
- A village feed for village V shows content only when one of these holds:
  - its tribe definition is associated with V (the tribe carries `["village", V]`);
  - its author is a moderator of its tribe;
  - a moderator of its tribe published a `village-promoted` label (kind 1985) that references the content and carries `["village", V]`.

  "Its tribe" is the tribe named by the content's `a` coordinate, with the author as a member. Self-applied village tags from anyone else, and labels from non-moderators, are ignored. `village-featured` labels from the tribe's moderators mark content as featured in the villages they name.
- Legacy content names only the tribe's d tag, which a look-alike tribe can reuse. Such content therefore only gets in through rule 1 (an associated tribe the author belongs to), and never through moderator authority.
- Villages have no owners: any tribe creator can associate a tribe with a village. Readers can hide tribes from their village feed.
- Content from before the indexed tags is found through its authors (tribe feeds) or the legacy `village` tag (village feeds).

### Promotion and feature labels

`village-promoted` and `village-featured` labels (kind 1985, `["L", "promotion"]`) reference the content with `["a", "<kind>:<pubkey>:<d>"]`. They name their villages in both forms: the legacy `["village", "<slug>"]` and, since the indexed tag model, `["t", "village"]` plus `["t", "village-<slug>"]`. Older labels carry only the legacy form.

A village feed finds promotions in three ways:

1. **Indexed:** `{"kinds": [1985], "#l": ["village-promoted", "village-featured"], "#t": ["village-<slug>", …]}`, for labels with village topics.
2. **Legacy:** the same filter with `#village`, for older labels. It is sent in its own subscription, because some relays reject multi-letter tag filters.
3. **Recent window:** the newest labels overall. This is a bounded fallback for older labels when the legacy filter isn't available (the all-villages feed, or a relay that rejects it).

Each read is a window of 200 labels. When a source that decides completeness fills its window, the feed reports that older promotions may exist. "Look further back" then reads further windows, inclusive paging with de-duplication by id, up to 10. The feed never claims complete history from a fixed recent window. Labels found this way still only count when they come from a moderator of the content's tribe, as above.

### Upgrading older content to the indexed tags

Only an author can upgrade their own content. Moderators never re-sign it: a label references the address `kind:pubkey:d`, which stays the same when the author republishes. Village Vibe writes the indexed tags whenever an author republishes through the app, for example:

- promoting their own story, event or service to a village (this republishes it with `["t", "village-<slug>"]` alongside `["village", …]`);
- saving an edit (this writes `["a", "34550:…"]` alongside `["tribe", …]`).

Other clients can upgrade content the same way, by republishing it under the same `d` tag with both tag forms. Until then, legacy content stays readable through the legacy filters and fallbacks above.

## Services (Custom Kinds 38857, 30627, 34871)

### Service Offers (38857) and Requests (30627)

Addressable events. Content is the human-readable description.

| Tag | Required | Meaning |
|---|---|---|
| `["d", "<id>"]` | yes | Identifier |
| `["t", "<category>"]` | yes | One of `yardwork`, `pets`, `eldercare`, `errands`, `oddjobs` (first `t` tag) |
| `["tribe", "<tribe-d-tag>"]`, `["a", "34550:<owner>:<d>"]` | yes | Tribe link (see "Linking Content to Tribes and Villages") |
| `["l", "<lat>,<lon>"]` | yes | Approximate location, rounded to 4 decimals |
| `["area", …]`, `["avail", …]`, `["time", …]`, `["rate", …]`, `["radius", …]` | no | Free-text details |
| `["expiration", "<unix>"]` | no | NIP-40 expiry; relays may drop the event after this time. Clients hide expired services, and also honour the legacy `["expires", "<unix>"]` tag. |
| `["village", "<slug>"]`, `["t", "village-<slug>"]` | no | Village links |
| `["alt", …]` | yes | NIP-31 description |

### Service Responses (34871)

Published when someone responds to a service ("I need this" or "I can help"), or when an admin suggests a match.

| Tag | Required | Meaning |
|---|---|---|
| `["d", "match-<sorted service addresses joined by \|>-<responder pubkey>"]` | yes | One response per person per service pairing; responding again replaces it |
| `["type", "offer_to_request" \| "request_to_offer" \| "admin_suggestion"]` | yes | Kind of response |
| `["a", "<kind>:<pubkey>:<d>"]` | yes | The service(s) responded to |
| `["p", "<service author pubkey>"]` | yes | Notifies the author(s) of the referenced services |
| `["by", "<responder pubkey>"]` | yes | Responder (equals the event pubkey) |
| `["alt", …]` | yes | NIP-31 description |

## Goods (NIP-99 Classified Listings, Kind 30402)

Items that tribe members offer for sale are ordinary NIP-99 listings, linked to the tribe like other tribe content. Village Vibe adds no custom kind for them: a listing made here shows in other NIP-99 clients, and a listing made elsewhere shows here once it carries the tribe link.

Content is the description.

| Tag | Required | Meaning |
|---|---|---|
| `["d", "<id>"]` | yes | Identifier; the listing keeps its address `30402:<pubkey>:<d>` through edits |
| `["title", …]` | yes | Item title |
| `["a", "34550:<owner>:<d>"]`, `["tribe", "<tribe-d-tag>"]` | yes | Tribe link (see "Linking Content to Tribes and Villages") |
| `["price", "<amount>", "<currency>"]` | no | Asking price: a decimal amount and an ISO 4217 code. Other codes such as `BTC` are shown as written. A price this app cannot read is left out of the card |
| `["status", "active" \| "sold"]` | no | Anything other than `sold` is shown as available |
| `["published_at", "<unix>"]` | no | When the listing first went up; edits keep it |
| `["location", …]` | no | A general area in words, never an exact address |
| `["image", "<url>"]` | no | Picture (https) |
| `["r", "<url>"]` | no | Product page where the item can be bought; shown as a link |
| `["summary", …]` | no | Short text, shown when the content is empty |
| `["expiration", "<unix>"]` | no | NIP-40 expiry; expired listings are hidden |

- **Tribe feed:** `{"kinds": [30402], "#a": ["34550:<owner>:<d>"]}`. Listings are accepted from the tribe's members only, and dropped when a tribe moderator labelled them `tribe-hidden` (kind 1985 with `["a", "30402:<pubkey>:<d>"]`).
- **Questions ("Ask about this item"):** NIP-22 comments (kind 1111) whose root is the listing: `["A", "30402:<pubkey>:<d>"]`, `["K", "30402"]`, `["P", "<seller>"]`, and the same values in the lowercase `a`, `k`, `p` tags for a top-level question. They are public. Readers find them with `{"kinds": [1111], "#A": ["30402:<pubkey>:<d>"]}`.
- **Sold:** the seller republishes the listing under the same `d` with `["status", "sold"]`; every other tag is kept.
- Goods are not promoted to villages.

## Stories (NIP-23 Extension)

Village Vibe uses **kind 30023** (Long-form Content from NIP-23) for community stories with the following extensions:

### Required Tags

- `["d", "<stable-story-id>"]` - Parameterized replaceable key for edits
- `["tribe", "<tribe-slug>"]` - Tribe where the story was created
- `["title", "<story-title>"]` - Story title

### Optional Tags

- `["summary", "<one-liner>"]` - Brief description for preview cards
- `["cover", "<img-url>"]` - Cover image URL for story preview
- `["village", "<village-slug>"]` - Added when story is promoted to village
- `["place", "<location-name>"]` - Human-readable location name
- `["g", "<geohash>"]` - Optional approximate location (6-character geohash, a cell of about 0.4 x 0.6 miles). Readers treat it as the whole cell, for example a distance filter matches when any part of the cell is in range. Older events used `["l", "<lat>,<lon>"]`, which clients still read; it collides with NIP-32 label tags, so new events no longer write it.
- `["ref", "<event-id>"]` - Reference to related event (if story is about an event)
- `["alt", "Community story shared with the village"]` - NIP-31 alternative description

### Content

Stories use Markdown content in the `content` field, following NIP-23 guidelines for long-form content.

## Story Moderation (NIP-32 Labels)

Village Vibe uses **kind 1985** (Label from NIP-32) for story moderation with these label values:

### Moderation Labels

- `["l", "tribe-hidden", "moderation"]` - Story hidden from tribe feed
- `["l", "village-promoted", "promotion"]` - Story promoted to village
- `["l", "village-featured", "promotion"]` - Story featured in village hero section

### Required Tags for Labels

- `["a", "30023:<pubkey>:<d-tag>"]` - Reference to the story being labeled
- `["L", "<namespace>"]` - Label namespace ("moderation" or "promotion")

## Village Aggregation

Villages aggregate content using the `village` tag (and the indexed `t` village topics; see Linking Content to Tribes and Villages):

- **Stories**: `["village", "<village-slug>"]` tag added when promoted
- **Services**: `["village", "<village-slug>"]` tag for village-wide services
- **Events**: `["village", "<village-slug>"]` tag for village-wide events

## Enhanced Events (Custom Kind 36959)

Village Vibe uses **kind 36959** (addressable events) for enhanced community events with multi-type support and invitations. Every tag and the content are public, whatever the event's visibility setting.

### Required Tags

- `["d", "<stable-event-id>"]` - Parameterized replaceable key for edits
- `["tribe", "<tribe-slug>"]` - Tribe where the event was created
- `["title", "<event-title>"]` - Event title
- `["start", "<unix-timestamp>"]` - Event start time (Unix timestamp)
- `["place", "<location-name>"]` - Human-readable location name
- `["g", "<geohash>"]` - Optional approximate location (6-character geohash, a cell of about 0.4 x 0.6 miles). Readers treat it as the whole cell, for example a distance filter matches when any part of the cell is in range. Older events used `["l", "<lat>,<lon>"]`, which clients still read; it collides with NIP-32 label tags, so new events no longer write it.

### Event Type Tags (Multi-select, Additive)

Events can carry multiple types stored and indexed via tags. Whitelisted values:

- `["etype", "meetup"]` - General meetup
- `["etype", "gathering"]` - General gathering
- `["etype", "potluck"]` - Community potluck
- `["etype", "trivia"]` - Trivia night
- `["etype", "game"]` - Game night
- `["etype", "service-day"]` - Community service day
- `["etype", "cleanup"]` - Cleanup activity
- `["etype", "workshop"]` - Workshop
- `["etype", "skill-swap"]` - Skill sharing/swap
- `["etype", "celebration"]` - Celebration
- `["etype", "ritual"]` - Ritual or ceremony
- `["etype", "market"]` - Market
- `["etype", "swap"]` - Swap meet
- `["etype", "freebie-fair"]` - Freebie fair
- `["etype", "mixer"]` - Social mixer
- `["etype", "matchmaking"]` - Matchmaking event
- `["etype", "council"]` - Council meeting
- `["etype", "tribe-meeting"]` - Tribe meeting

**Multi-type Support**: Events can include multiple `etype` tags for combined event types (e.g., a potluck + cleanup event would have both `["etype", "potluck"]` and `["etype", "cleanup"]` tags).

### Optional Tags

- `["end", "<unix-timestamp>"]` - Event end time
- `["summary", "<brief-description>"]` - Brief description for preview cards
- `["village", "<village-slug>"]` - Added when event is promoted to village
- `["visibility", "public|tribe-only|private"]` - Display and invitation hint for apps (not access control; see Restricted events)
- `["p", "<invitee-pubkey>"]` - Invitees of invite-only events (repeated; the invitee list is public)
- `["alt", "Community event for local participation"]` - NIP-31 alternative description
- `["series", "<token>", "<ordinal>", "<total>"]` and `["start_tzid", "<IANA zone>"]` - One date of a series (see Series of dates)
- `["status", "canceled"]` - The event was canceled (see Editing and canceling)
- `["supersedes", "<event-id>"]` - Ids of earlier revisions at this address (repeated; see Editing and canceling)
- `["question", "<id>", "text|yesno|choice", "optional|required", "<prompt>", ...options]` - A question asked with the RSVP (repeated; see RSVP questions)

### Type-Specific Enhancement Tags

**Potluck Events:**
- `["food", "main|side|dessert|drinks"]` - Food contribution slots (multiple allowed)
- `["diet_notes", "<notes>"]` - Dietary restrictions/notes

**Service-Day/Cleanup Events:**
- `["task", "trash-pickup|tree-planting|paint"]` - Available tasks (multiple allowed)
- `["tools_needed", "<tool-list>"]` - Required tools and equipment

**Workshop/Skill-Swap Events:**
- `["instructors", "<name-or-npub>"]` - Workshop instructors (multiple allowed)
- `["materials", "<material-list>"]` - Required materials

**Trivia/Game Events:**
- `["game_kind", "<game-type>"]` - Type of game (e.g., trivia, board games)
- `["teams_mode", "auto|custom"]` - Team assignment method

**Celebration/Ritual Events:**
- `["occasion", "<occasion-type>"]` - Celebration type (e.g., birthday, harvest, holiday)

### Content

Events use a short description (≤500 chars) in the `content` field. Longer details should be in linked NIP-23 stories or sent via DMs for private events.

## Series of dates

NIP-52 leaves recurrence to clients. Village Vibe publishes a repeating event as a bounded set of **independent kind 36959 events**, one per date. There is no parent event, no recurrence rule on the relays and no new kind, so every date keeps its own RSVPs, check-ins, discussion and coordination, and a client that knows nothing about series simply sees separate events.

Each date of a series carries:

| Tag | Meaning |
|---|---|
| `["d", "vv-<token>-<NNN>"]` | The address of this date. `<NNN>` is the ordinal, zero-padded to three digits. It contains no colon (event ids in this app are `<pubkey>:<d>`) |
| `["series", "<token>", "<ordinal>", "<total>"]` | The series token (6–32 lowercase letters and digits, random), this date's place in the series (from 1) and the number of dates when it was published |
| `["start_tzid", "<IANA zone>"]` | The zone the organizer chose the local time in, e.g. `America/Detroit` |
| `["a", "34550:<owner>:<d>"]` | The tribe, in full, as on any event |

- **Bound:** a series has 2 to 26 dates. The form refuses a larger plan before anything is written, and a reader ignores a `series` tag whose total is outside that range, whose ordinal is outside 1..total, or whose `d` value is not the one the token and ordinal give.
- **Local time:** `start` and `end` are ordinary unix timestamps. Each date's `start` is the same local clock time in `start_tzid`, so dates on either side of a daylight-saving change are 167 or 169 hours apart, not 168. Monthly dates are derived from the first date: a series on the 31st skips months without one, and "fifth Friday" skips months that have four.
- **Finding the other dates:** a client derives every `d` value from the `series` tag and reads them with one filter, `{"kinds":[36959],"authors":[<organizer>],"#d":[...]}`. `series` is not a single-letter tag and is never used in a filter. A result is taken as part of the series only if it has the same author, the same tribe coordinate, the same token and total, and the `d` value its ordinal gives. The app then applies the visibility rule and tribe moderation to each date separately: someone who is shown one date is not thereby shown the others.
- **Public:** that an event belongs to a series, its ordinal, the total and the organizer's time zone are public, like the rest of the listing.
- **Publishing:** dates are published one after the other. If one fails, the dates before it stay published and the form names the ones that are missing; a retry writes only those, at their original addresses, after checking each address for an event that arrived without its acknowledgment. Invitations for an invite-only series are sent per date, and a date that is published is only ever sent its missing invitations.

### Editing and canceling

Only the organizer (the event's author) edits or cancels, and only kind 36959 events: NIP-52 calendar events (31923), such as those imported from Odoo, are read and can be copied into a new draft, never rewritten.

- **Edit:** the newest signed record at each affected address is rewritten at the same address with a newer `created_at`. Only the fields the organizer changed are replaced; the kind, `d`, tribe, `series` tag, tags this app does not know and fields changed earlier on a single date are kept. For a series the organizer chooses *this date*, *this and future dates* or *the entire series*. A new time of day is applied to each date on its own calendar day in the series zone (`start_tzid`), not as one timestamp. Editing does not send invitations.
- **`supersedes`:** each rewrite lists the ids of the revisions it replaced (the most recent 20). RSVPs, check-ins and coordination records point at the address (`a`) and are unaffected by an edit. Older discussion notes and coordination records that only carry an `e` tag are looked up under the current id and the superseded ids. Revisions made by a client that does not write `supersedes` cannot be traced this way.
- **Cancel:** `["status", "canceled"]` on the same address. Nothing is deleted: the listing, its RSVPs and its discussion stay readable. Village Vibe shows the event as canceled and offers no new RSVP or check-in. `cancelled` is read as the same value.
- **Partial results:** a batch edit stops at the first date that fails and reports each date as changed, not changed or not attempted. Dates the relays did not return are listed as not found and left alone.

## RSVP questions and private replies

### The RSVP note is public

A kind 31925 RSVP is a public event. Its `content` (the *public note* in Village Vibe) and its `status` are readable by anyone, whatever the event's `visibility` says.

### Private note to the organizer

An attendee can also send the organizer a private note with their RSVP. It is a NIP-17 direct message (kind 14 rumor, sealed and gift-wrapped) to the event's author, and it carries everything that says what it is about inside the encrypted text: the event title, the date of the occurrence with its time zone, the full address `<kind>:<pubkey>:<d>`, the RSVP and the note. Nothing about it is added to the RSVP or to any public tag.

Private RSVP messages are stricter than ordinary chat in this app:

- **NIP-17 only.** A signer without NIP-44 cannot send one; it is not sent as NIP-04.
- **Advertised inboxes only.** The organizer's copy is published to the relays in the organizer's kind 10050 list, and the sender's copy to the relays in the sender's own list. If the organizer has no kind 10050 list, nothing is sent (ordinary chat would fall back to the app's relays). A lookup that failed is reported as such and is not treated as "no inbox".
- **Order:** the public RSVP is published first. If it fails, no message is sent. If the message fails after the RSVP succeeded, only the message is retried, with the same signed gift wraps; when only the sender's copy is missing, only that copy is sent.
- The message appears in the ordinary conversation between the two people, where the organizer can reply. Nothing is decrypted on the event page.

An organizer who has no inbox list can publish one from Village Vibe by pressing a button: it adds the app's current relay as a `["relay", "wss://…"]` tag to their kind 10050 list, keeping every tag the list already had. Nothing is published without that press, and nothing is published if the current list cannot be read.

### Questions

An organizer can ask up to 8 questions with the RSVP, one `question` tag each, in the order they are asked:

```json
["question", "q1", "choice", "optional", "What can you bring?", "Tools", "Gloves"]
```

| Position | Value |
|---|---|
| 1 | An id that is stable for the life of the question (letters, digits, `_`, `-`; at most 16 characters). Rewording or moving a question keeps its id |
| 2 | `text` (short text), `yesno` or `choice` (pick one option) |
| 3 | `optional` or `required` |
| 4 | The prompt, at most 200 characters |
| 5… | For `choice`: 2 to 8 options, at most 80 characters each |

- **Questions are public; answers are not.** The prompt and options are part of the public listing, so a question that is itself confidential should be asked in a direct message instead. Answers are never written to the event, the RSVP or any tag: they are sent to the organizer in the same single private message as the private note, each with its question id and the wording it was answered under.
- **Required** is enforced by Village Vibe only, before someone's first *Going* or *Maybe*, never for declining, and only when the answers can actually be delivered (see above). "No" is an answer. Another client can publish an RSVP without ever showing the questions.
- **Updates:** changing an answer sends a new message; earlier messages stay as they were. Changing only the public RSVP sends no message.
- **Unknown or malformed tags** (another type, no prompt, a `choice` with fewer than two options, a repeated id) are ignored without affecting the other questions.

## Restricted Events (visibility)

`tribe-only` and `private` (invite-only) events use the same kind 36959. The visibility value is a display and invitation rule for apps, not confidentiality:

1. **Everything published is public.** Title, summary, content, times, place, geohash, image, event types and their details, tribe and village tags, the visibility value and the invitee `p` tags can be read by anyone on the relays, including people using other Nostr clients. Apps may choose not to list a restricted event, but they cannot hide it.
2. **Invitee list:** `["p", "<invitee-pubkey>"]` for each invitee. This list is public.
3. **Private details:** an exact address, entry instructions and anything confidential go only in encrypted direct messages to each invitee (NIP-17 gift wraps; NIP-04 for signers without NIP-44). They must never appear in the event's content or tags.
4. **Write the public fields accordingly:** use a general place (e.g. "near the library") and keep confidential information in the message.

### Who Village Vibe shows a restricted event to

The same rule is applied in tribe lists, village lists, the event page and NIP-19 links (`naddr`, `nevent`, `note`), for the account that is logged in at that moment:

| `visibility` | Shown to |
|---|---|
| missing, empty or `public` | everyone, logged in or not |
| `tribe-only` | the organizer, and current members of the tribe the event names, including its owner, admins and moderators |
| `private` | the organizer, and the pubkeys in the event's `p` tags. A tribe role is not an invitation |

- **Which tribe:** the one named by the event's author-qualified coordinate, `["a", "34550:<owner>:<d>"]`, read from that tribe's current definition. The legacy `["tribe", "<d>"]` tag alone names no tribe, because any tribe can reuse a d tag: a `tribe-only` event without the coordinate is shown to its organizer only.
- **Unknown membership:** while the member list is loading, a `tribe-only` event is not shown. If the list cannot be read, the event page says so and offers to check again; lists leave the event out. Public events, the viewer's own events and invitations do not depend on a member list and keep working.
- **Unrecognized value:** a visibility value other than the three above is treated like `private`.
- Everyone else gets a notice that the event is shown only to its tribe's members or its invitees, with none of the event's fields. This is a presentation rule in this app. It hides nothing on the relays (see 1).

### Creating a restricted event in Village Vibe

The event form asks who Village Vibe shows the event to: everyone (the default), members of the tribe, or the people the organizer invites. Beside that choice it says that the listing and the invitee list are public on Nostr and that only direct messages are encrypted.

For an invited-people event:

- Invitees are entered as `npub`, `nprofile` or 64-character hex keys (a `nostr:` prefix is accepted), several at once. They are normalized to hex and listed once each, whatever form they were given in. Anything else (a secret key, a post, a malformed key) is rejected before anything is signed, and at least one invitee other than the organizer is required.
- The exact location and the details for invitees are separate fields from the public place and description. They are never put in the event: with *send invitations* on, they are sent to each invitee as a NIP-17 direct message (NIP-04 for signers without NIP-44). They are held only in memory while the form is open.
- The event is published once. If an invitation cannot be delivered, the form shows who was reached and offers to retry: the retry re-sends only the missing deliveries, with the same signed messages, to the same event. Nobody who already has the invitation is sent it again.

## Event Moderation (NIP-32 Labels)

Enhanced events use **kind 1985** labels for moderation:

### Event Labels

- `["l", "tribe-hidden", "moderation"]` - Event hidden from tribe feed
- `["l", "village-promoted", "promotion"]` - Event promoted to village
- `["l", "village-featured", "promotion"]` - Event featured in village hero section
- `["l", "private-meta", "moderation"]` - Reserved; Village Vibe neither writes nor reads it

### Required Tags for Event Labels

- `["a", "36959:<pubkey>:<d-tag>"]` - Reference to the event being labeled
- `["L", "<namespace>"]` - Label namespace ("moderation" or "promotion")

## Event Type Filtering

Events can be filtered by one or multiple types using the `etype` parameter:

- Single type: `?etype=potluck`
- Multiple types: `?etype=potluck,service-day,workshop`

Filtering is additive - events matching any of the specified types will be returned.

## Event Coordination System (Kinds 38401-38409)

Village Vibe implements a flexible coordination system for managing people, resources, and tasks for any event type.

### Coordination Event Kinds

- **Kind 38401**: Event Role (volunteer position/shift)
- **Kind 38402**: Role Claim (user signs up for role)
- **Kind 38403**: Event Item (resource to bring/provide)
- **Kind 38404**: Item Claim (user commits to bringing item)
- **Kind 38405**: Event Action (task or milestone)
- **Kind 38406**: Action Update (status change)
- **Kind 38407**: Event Outcome (results/impact record)
- **Kind 38408**: Alert Rule (notification configuration)
- **Kind 38409**: Alert Trigger (notification fired)

### Event Role (Kind 38401)

Addressable event defining a volunteer position or shift.

**Required Tags:**
- `["d", "<role-id>"]` - Unique role identifier
- `["a", "<parent-event-coordinate>"]` - Reference to parent event
- `["e", "<parent-event-id>"]` - Event ID with marker `root`
- `["title", "<role-title>"]` - Role name
- `["slots", "<number>"]` - How many people needed
- `["status", "open|claimed|filled|canceled"]` - Current status

**Optional Tags:**
- `["time_start", "<unix-timestamp>"]` - Shift start time
- `["time_end", "<unix-timestamp>"]` - Shift end time
- `["requirements", "<text>"]` - Required skills/qualifications
- `["external_ref", "<id>"]` - Link to external system

**Content:** Role description and details

### Role Claim (Kind 38402)

Addressable event representing a user claiming a role.

**Required Tags:**
- `["d", "<claim-id>"]` - Unique claim identifier
- `["e", "<role-event-id>"]` - Role being claimed (marker: `reply`)
- `["e", "<parent-event-id>"]` - Root event (marker: `root`)
- `["role", "<role-id>"]` - Role d-tag being claimed
- `["status", "active|withdrawn"]` - Claim status

**Optional Tags:**
- `["notes", "<text>"]` - User notes about availability

### Event Item (Kind 38403)

Addressable event defining a resource needed for the event.

**Required Tags:**
- `["d", "<item-id>"]` - Unique item identifier
- `["a", "<parent-event-coordinate>"]` - Reference to parent event
- `["e", "<parent-event-id>"]` - Event ID with marker `root`
- `["title", "<item-name>"]` - Item name
- `["quantity", "<number>"]` - Amount needed
- `["status", "needed|claimed|confirmed|canceled"]` - Current status

**Optional Tags:**
- `["category", "<category>"]` - Item category (food, tools, supplies)
- `["unit", "<unit>"]` - Unit of measurement (servings, pieces, hours)
- `["external_ref", "<id>"]` - Link to external system

**Content:** Item description and details

### Item Claim (Kind 38404)

Addressable event representing a user claiming an item.

**Required Tags:**
- `["d", "<claim-id>"]` - Unique claim identifier
- `["e", "<item-event-id>"]` - Item being claimed (marker: `reply`)
- `["e", "<parent-event-id>"]` - Root event (marker: `root`)
- `["item", "<item-id>"]` - Item d-tag being claimed
- `["quantity", "<number>"]` - Amount being brought
- `["status", "active|withdrawn"]` - Claim status

**Optional Tags:**
- `["notes", "<text>"]` - User notes

### Event Action (Kind 38405)

Addressable event defining a task or milestone.

**Required Tags:**
- `["d", "<action-id>"]` - Unique action identifier
- `["a", "<parent-event-coordinate>"]` - Reference to parent event
- `["e", "<parent-event-id>"]` - Event ID with marker `root`
- `["title", "<action-title>"]` - Action name
- `["status", "pending|in-progress|done|blocked|canceled"]` - Current status

**Optional Tags:**
- `["p", "<pubkey>"]` - Assigned to user (marker: `assigned`)
- `["due_date", "<unix-timestamp>"]` - Deadline
- `["priority", "low|medium|high|urgent"]` - Priority level
- `["depends", "<action-id>"]` - Dependency (repeatable)
- `["external_ref", "<id>"]` - Link to external system

**Content:** Action description

### Action Update (Kind 38406)

Addressable event updating an action's status.

**Required Tags:**
- `["d", "<update-id>"]` - Unique update identifier
- `["e", "<action-event-id>"]` - Action being updated (marker: `reply`)
- `["e", "<parent-event-id>"]` - Root event (marker: `root`)
- `["action", "<action-id>"]` - Action d-tag being updated
- `["status", "<new-status>"]` - New status value

**Optional Tags:**
- `["notes", "<text>"]` - Update notes

**Content:** Update message

### Event Outcome (Kind 38407)

Addressable event recording event results and impact.

**Required Tags:**
- `["d", "<outcome-id>"]` - Unique outcome identifier
- `["a", "<parent-event-coordinate>"]` - Reference to parent event
- `["e", "<parent-event-id>"]` - Event ID with marker `root`
- `["type", "metric|story|photo|feedback"]` - Outcome type
- `["title", "<outcome-title>"]` - Outcome name

**Optional Tags:**
- `["value", "<number>"]` - Metric value
- `["unit", "<unit>"]` - Metric unit
- `["media", "<url>"]` - Photo or media URL
- `["external_ref", "<id>"]` - Link to external system

**Content:** Outcome description or story

### Coordination Trust Rules

- Roles (38401), items (38403), actions (38405) and outcomes (38407) count only when authored by the event organizer or by a moderator of the event's tribe. The tribe must be named by the event's `a` coordinate (`34550:<owner>:<d>`), and the organizer must be a member of it. A bare `tribe` d tag never grants moderator trust.
- Role and item claims (38402, 38404) use the d tag `claim-<role-or-item-id>-<claimer-pubkey>`, so each person has one claim per role or item. To withdraw, republish the claim with `["status", "withdrawn"]`.
- Fills count distinct people with an active claim. An item claim's `quantity` is the claimer's total for that item, and item totals sum those per person.
- Legacy item claims (any other d tag) were published once per submission with only the added quantity. Until a person publishes their canonical `claim-<item-id>-<pubkey>` claim, their legacy claims for that item are summed. Once it exists, the canonical claim replaces them, so clients must fold any legacy quantity into the first canonical total.
- An action update (38406) counts only when authored by the organizer, a trusted tribe moderator, the action's creator or its assignee. The newest one wins.

## Implementation Notes

1. **Privacy**: Location coordinates are rounded to 4 decimal places (~11m precision) for privacy
2. **Moderation**: All moderation is additive (labels) and non-destructive
3. **Promotion**: Events start in tribes and can be promoted to villages by tribe admins
4. **Editability**: Events use parameterized replaceable events for editing capability
5. **Multi-Type**: Events can have multiple `etype` tags for combined event types
6. **Restricted Events**: Visibility is an app display rule; the whole event stays public. Sensitive details go only in encrypted DMs
7. **Interoperability**: Based on existing NIPs (52, 23, 32, 04) for maximum compatibility
8. **Coordination**: Roles, Items, Actions, and Outcomes use addressable events (kinds 38401-38407)
9. **External References**: All coordination objects support `external_ref` tags for linking with external systems (Cooking with Grace, etc.)

## Example Enhanced Event

```json
{
  "kind": 36959,
  "created_at": 1704067200,
  "content": "Join us for our monthly community potluck and garden cleanup! Bring a dish to share and help us maintain our beautiful community garden space.",
  "tags": [
    ["d", "potluck-cleanup-2024-01"],
    ["tribe", "green-thumbs"],
    ["title", "Community Potluck & Garden Cleanup"],
    ["start", "1704124800"],
    ["end", "1704135600"],
    ["place", "Community Center Garden"],
    ["g", "dr5reg"],
    ["etype", "potluck"],
    ["etype", "cleanup"],
    ["food", "main"],
    ["food", "side"],
    ["food", "dessert"],
    ["diet_notes", "vegetarian options available"],
    ["task", "weeding"],
    ["task", "composting"],
    ["tools_needed", "gloves, rakes, compost bins"],
    ["village", "brooklyn-heights"],
    ["visibility", "public"],
    ["alt", "Community event for local participation"]
  ],
  "pubkey": "...",
  "id": "..."
}
```

## Example Date of a Series, with Questions

The second of six monthly dates (second Saturdays, 2 pm in Detroit). Every tag is public, including the questions; the answers are not on any relay in readable form.

```json
{
  "kind": 36959,
  "created_at": 1798000000,
  "content": "Bring what is broken.",
  "tags": [
    ["d", "vv-4f9c1e07a2b3-002"],
    ["a", "34550:<tribe-owner-pubkey>:green-thumbs"],
    ["tribe", "green-thumbs"],
    ["title", "Repair café"],
    ["start", "1802545200"],
    ["end", "1802552400"],
    ["place", "Near the library"],
    ["etype", "meetup"],
    ["visibility", "public"],
    ["series", "4f9c1e07a2b3", "2", "6"],
    ["start_tzid", "America/Detroit"],
    ["question", "q1", "yesno", "required", "Can you bring a ladder?"],
    ["question", "q2", "choice", "optional", "What can you bring?", "Tools", "Gloves"],
    ["alt", "Community event for local participation"]
  ],
  "pubkey": "...",
  "id": "..."
}
```

## Example Invite-Only Event

Everything below is public. The exact address and instructions were sent to the invitees in encrypted messages.

```json
{
  "kind": 36959,
  "created_at": 1704067200,
  "content": "Small gathering for tribe members. Details will be shared privately.",
  "tags": [
    ["d", "private-gathering-2024-01"],
    ["tribe", "green-thumbs"],
    ["title", "Private Tribe Gathering"],
    ["start", "1704124800"],
    ["place", "Private Location"],
    ["g", "dr5reg"],
    ["etype", "meetup"],
    ["visibility", "private"],
    ["p", "abc123..."],
    ["p", "def456..."],
    ["alt", "Private community event"]
  ],
  "pubkey": "...",
  "id": "..."
}
```

## Example Story Event

```json
{
  "kind": 30023,
  "created_at": 1704067200,
  "content": "# Community Garden Success\n\nOur tribe's community garden project has been thriving! We've harvested over 200 pounds of vegetables this season and shared them with local families in need.\n\n## What We Learned\n\n- Collaboration makes everything better\n- Fresh vegetables taste amazing\n- Community building happens naturally around shared goals\n\nThanks to everyone who participated!",
  "tags": [
    ["d", "garden-success-2024"],
    ["tribe", "green-thumbs"],
    ["title", "Community Garden Success Story"],
    ["summary", "Our tribe's garden project harvested 200+ pounds of vegetables for local families"],
    ["cover", "https://example.com/garden-photo.jpg"],
    ["place", "Community Center Garden"],
    ["g", "dr5reg"],
    ["village", "brooklyn-heights"],
    ["alt", "Community story shared with the village"]
  ],
  "pubkey": "...",
  "id": "..."
}
```

## Example Moderation Label

```json
{
  "kind": 1985,
  "created_at": 1704067800,
  "content": "Promoting this inspiring story to the village feed",
  "tags": [
    ["a", "30023:abc123...:garden-success-2024"],
    ["L", "promotion"],
    ["l", "village-promoted", "promotion"],
    ["alt", "Story moderation label: village-promoted"]
  ],
  "pubkey": "...",
  "id": "..."
}
```
## Tribes (NIP-72 Communities, Kind 34550)

Tribes are NIP-72 community definitions. Only the creator's key can replace the definition. Clients must refuse to publish one from another key: that would create a separate community under that key.

| Tag | Meaning |
|---|---|
| `["d", "<id>"]` | Identifier; the tribe id used in URLs is `<creator-pubkey>:<d>` |
| `["name", …]`, `["description", …]`, `["image", …]`, `["location", …]` | Display fields |
| `["t", "tribe"]` | Discovery tag |
| `["public"]` / `["private"]` | Listed or unlisted. Unlisted tribes are left out of discovery lists and non-members' profile views; the definition, member list and every other tag stay public |
| `["open"]` / `["closed"]` | Informational; joining always goes through a request |
| `["p", "<pubkey>", "<relay>", "<role>"]` | Member, one tag per member. Role is `admin`, `moderator`, `event_creator` or `member`. The creator is always treated as an admin. |
| `["village", "<slug>"]` | Villages the tribe is associated with (see village feed rules) |

Before republishing, clients fetch the newest definition and write a `created_at` later than it, so concurrent changes don't overwrite each other.

### Join Requests (Kind 9021) and Rejections (Kind 9022)

- **Join request (9021):** published by the requester, with `["h", "<creator-pubkey>:<d>"]` and `["p", "<creator-pubkey>"]`. The creator approves by adding the requester's `p` tag to the tribe definition.
- **Rejection (9022):** published by a tribe moderator, with `["h", …]`, `["p", "<requester>"]` and `["e", "<request-id>"]`. Only rejections from the tribe's admins and moderators count.

Note that NIP-29 defines kind 9022 as a "leave request". Village Vibe's tribes are NIP-72 communities, not NIP-29 groups, so the two don't interact, but the kind number overlaps.

## Event Check-ins (Kind 2073)

Published by an attendee to say they checked in, usually after entering the 13-digit code shown on the host's screen.

| Tag | Meaning |
|---|---|
| `["a", "<event-kind>:<host-pubkey>:<d>"]` | The event (36959 or 31923). The only tag readers require |
| `["e", "<event-id>"]`, `["p", "<host-pubkey>"]` | Event revision and host |
| `["nonce", "<13-digit code>"]` | The code the attendee entered. Not checked by anyone; carries no proof |
| `["verified_at", "<unix>"]` | Legacy name for the time the attendee says they checked in. It is not a verification; readers use `created_at` |
| `["location", …]` | Optional, as typed by the attendee |

Check-ins are self-reported. The code is generated in the host's browser and nobody validates it, so any 13-digit number produces an equally valid-looking check-in. Clients must label check-ins as self-reported, must not treat `nonce` or `verified_at` as evidence of attendance, and must not award badges or "verified" status from them. Organizer-attested attendance would need a separate, signed record from the host.

## Profile Privacy (Kind 30078, NIP-78)

Addressable app data with `["d", "profile-privacy"]`. The content is JSON: `{"showBasicInfo": boolean, "showTribes": boolean, "showBadges": boolean}`. These settings only control what Village Vibe shows on its own profile page. Kind 0 metadata, badge awards and tribe membership remain public on Nostr.
