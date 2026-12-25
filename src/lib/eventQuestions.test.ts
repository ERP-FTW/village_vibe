import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';
import { buildEnhancedEventTemplate, type EnhancedEventInput } from '@/hooks/useEvents';
import { patchEvent, changedFields, eventToEditForm } from '@/lib/eventEdit';
import { eventInputOf, eventToForm } from '@/lib/eventForm';
import {
  MAX_OPTIONS, MAX_QUESTIONS, NO, QUESTION_TYPES, YES, eventQuestionsOf, newQuestionId, privateAnswersOf, questionTags,
  questionsProblem, unansweredRequired, type EventQuestion,
} from '@/lib/eventQuestions';
import { buildPrivateRsvpMessage } from '@/lib/privateRsvp';
import { EVENT_PUBLIC_FIELDS, undisclosedTags } from '@/lib/publicFields';

const AUTHOR = 'a'.repeat(64);
const TRIBE = `${AUTHOR}:garden`;
const MARKER = 'ANSWER-MARKER-41c9';

const QUESTIONS: EventQuestion[] = [
  { id: 'q1', type: 'text', required: false, prompt: 'Anything we should know?', options: [] },
  { id: 'q2', type: 'yesno', required: true, prompt: 'Can you bring a ladder?', options: [] },
  { id: 'q3', type: 'choice', required: false, prompt: 'What can you bring?', options: ['Tools', 'Gloves'] },
];

const input = (questions: EventQuestion[]): EnhancedEventInput => ({
  tribe: TRIBE, title: 'Repair café', content: '', start: 1_800_000_000, end: 1_800_003_600, place: 'Near the library',
  etypes: ['meetup'], visibility: 'public', questions,
});
function published(questions: EventQuestion[], extraTags: string[][] = []): NostrEvent {
  const { template } = buildEnhancedEventTemplate(input(questions), 1_790_000_000);
  return { ...template, tags: [...template.tags, ...extraTags], id: '1'.repeat(64), pubkey: AUTHOR, sig: '' };
}

describe('questions asked with an RSVP', () => {
  it('round-trips every type with either flag through the published event', () => {
    const every: EventQuestion[] = QUESTION_TYPES.flatMap((type, index) => [true, false].map((required, flag) => ({
      id: `q${index * 2 + flag + 1}`, type, required, prompt: `${type} ${required ? 'needed' : 'if you like'}?`,
      options: type === 'choice' ? ['One', 'Two', 'Three'] : [],
    })));
    const event = published(every);
    expect(event.tags.filter(([name]) => name === 'question')).toEqual([
      ['question', 'q1', 'text', 'required', 'text needed?'],
      ['question', 'q2', 'text', 'optional', 'text if you like?'],
      ['question', 'q3', 'yesno', 'required', 'yesno needed?'],
      ['question', 'q4', 'yesno', 'optional', 'yesno if you like?'],
      ['question', 'q5', 'choice', 'required', 'choice needed?', 'One', 'Two', 'Three'],
      ['question', 'q6', 'choice', 'optional', 'choice if you like?', 'One', 'Two', 'Three'],
    ]);
    expect(eventQuestionsOf(event)).toEqual(every);
    // The question tag is one the form tells the organizer is public; nothing else was added.
    expect(undisclosedTags(event.tags, EVENT_PUBLIC_FIELDS)).toEqual([]);
    // An event without questions gains no tag at all.
    expect(published([]).tags.some(([name]) => name === 'question')).toBe(false);
  });

  it('keeps the order it is given and the id of a question that is moved or reworded', () => {
    const moved = [QUESTIONS[2], QUESTIONS[0], { ...QUESTIONS[1], prompt: 'Could you bring a ladder or steps?' }];
    expect(eventQuestionsOf(published(moved)).map(({ id, prompt }) => [id, prompt])).toEqual([
      ['q3', 'What can you bring?'], ['q1', 'Anything we should know?'], ['q2', 'Could you bring a ladder or steps?'],
    ]);
    // A new question never takes the id of one that was removed in between.
    expect(newQuestionId(moved)).toBe('q4');
    expect(newQuestionId([QUESTIONS[0], QUESTIONS[2]])).toBe('q4');
    expect(newQuestionId([])).toBe('q1');
  });

  it('skips tags that are not a complete, known question, without losing the ones around them', () => {
    const event = published([QUESTIONS[0]], [
      ['question'],
      ['question', 'q7', 'rating', 'optional', 'Rate the last one'],
      ['question', 'q8', 'choice', 'optional', 'Pick one', 'Only option'],
      ['question', 'q9', 'text', 'mandatory', 'Bad flag'],
      ['question', 'q1', 'text', 'optional', 'Same id again'],
      ['question', 'has space', 'text', 'optional', 'Bad id'],
      ['question', 'q10', 'text', 'optional', '   '],
      ['question', 'q11', 'yesno', 'required', 'Still read after all that?'],
    ]);
    expect(eventQuestionsOf(event).map(({ id }) => id)).toEqual(['q1', 'q11']);
    // Nothing that is not a question is taken for one.
    expect(eventQuestionsOf({ ...event, tags: [['title', 'x'], ['q', 'q1', 'text', 'optional', 'No']] })).toEqual([]);
  });

  it('bounds how much an event can ask, the same way when writing and when reading', () => {
    const many: EventQuestion[] = Array.from({ length: MAX_QUESTIONS + 3 }, (_, index) => (
      { id: `q${index + 1}`, type: 'choice', required: false, prompt: `Question ${index + 1}`, options: Array.from({ length: MAX_OPTIONS + 4 }, (_, option) => `Option ${option}`) }
    ));
    expect(questionsProblem(many)).toBe(`An event can ask at most ${MAX_QUESTIONS} questions.`);
    expect(questionTags(many)).toHaveLength(MAX_QUESTIONS);
    const read = eventQuestionsOf({ ...published([]), tags: many.map(({ id, prompt, options }) => ['question', id, 'choice', 'optional', prompt, ...options]) });
    expect(read).toHaveLength(MAX_QUESTIONS);
    expect(read[0].options).toHaveLength(MAX_OPTIONS);

    expect(questionsProblem([{ ...QUESTIONS[0], prompt: ' ' }])).toBe('Question 1 has no text.');
    expect(questionsProblem([QUESTIONS[0], { ...QUESTIONS[2], options: ['Tools', ' ', 'Tools'] }])).toBe('Question 2 needs at least two options.');
    expect(questionsProblem(QUESTIONS)).toBeNull();
  });

  it('counts No as an answer, and takes only answers the question allows', () => {
    expect(unansweredRequired(QUESTIONS, {}).map(({ id }) => id)).toEqual(['q2']);
    expect(unansweredRequired(QUESTIONS, { q2: NO })).toEqual([]);
    expect(unansweredRequired(QUESTIONS, { q2: YES })).toEqual([]);
    expect(unansweredRequired(QUESTIONS, { q2: 'maybe' }).map(({ id }) => id)).toEqual(['q2']);
    expect(privateAnswersOf(QUESTIONS, { q1: `  ${MARKER}  `, q2: NO, q3: 'A van', q99: 'ignored' })).toEqual([
      { id: 'q1', prompt: 'Anything we should know?', answer: MARKER },
      { id: 'q2', prompt: 'Can you bring a ladder?', answer: NO },
    ]);
  });

  it('puts ids, wording and answers into the private message, and nowhere a tag could carry them', () => {
    const event = published(QUESTIONS);
    const message = buildPrivateRsvpMessage({
      event, status: 'accepted', note: 'Arriving by bike', viewerZone: 'America/Detroit',
      answers: privateAnswersOf(QUESTIONS, { q1: MARKER, q2: NO, q3: 'Gloves' }),
    });
    expect(message).toBe([
      '🔒 Private RSVP message: Repair café',
      'Date: Fri, Jan 15, 2027, 03:00 (America/Detroit)',
      `Event: 36959:${AUTHOR}:${event.tags.find(([name]) => name === 'd')?.[1]}`,
      'RSVP: Going',
      '',
      'Private note:',
      'Arriving by bike',
      '',
      'Answers:',
      '[q1] Anything we should know?',
      `→ ${MARKER}`,
      '[q2] Can you bring a ladder?',
      '→ No',
      '[q3] What can you bring?',
      '→ Gloves',
      '',
      'Sent with an RSVP in Village Vibe. Only the two of us can read this message.',
    ].join('\n'));
    // The event input has a place for the questions and none for an answer.
    expect(JSON.stringify(eventInputOf({ ...eventToForm(event), date: '2027-01-15', time: '14:00' }, TRIBE, [], 1_800_000_000))).not.toContain(MARKER);
  });

  it('copies the questions into a duplicate, and an edit replaces them in place', () => {
    const event = published(QUESTIONS, [['sponsor', 'Acme']]);
    expect(eventToForm(event).questions).toEqual(QUESTIONS);

    const before = eventToEditForm(event, 'America/Detroit');
    const after = { ...before, questions: [{ ...QUESTIONS[2], prompt: 'What will you bring?' }, QUESTIONS[1]] };
    expect([...changedFields(before, after)]).toEqual(['questions']);
    const patched = patchEvent(event, after, changedFields(before, after), 'America/Detroit', 1_790_000_100);
    if (!('revision' in patched)) throw new Error(patched.problem);
    const at = event.tags.findIndex(([name]) => name === 'question');
    expect(patched.revision.tags.slice(at, at + 2)).toEqual([
      ['question', 'q3', 'choice', 'optional', 'What will you bring?', 'Tools', 'Gloves'],
      ['question', 'q2', 'yesno', 'required', 'Can you bring a ladder?'],
    ]);
    expect(patched.revision.tags.filter(([name]) => name === 'question')).toHaveLength(2);
    expect(patched.revision.tags).toContainEqual(['sponsor', 'Acme']);
    // An edit that does not touch the questions leaves their tags exactly as they were.
    const untouched = patchEvent(event, { ...before, title: 'Repair café II' }, new Set(['title'] as const), 'America/Detroit', 1_790_000_100);
    if (!('revision' in untouched)) throw new Error(untouched.problem);
    expect(untouched.revision.tags.filter(([name]) => name === 'question')).toEqual(event.tags.filter(([name]) => name === 'question'));
  });
});
