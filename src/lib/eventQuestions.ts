import type { NostrEvent } from '@nostrify/nostrify';
import type { PrivateAnswer } from '@/lib/privateRsvp';

/**
 * Questions an organizer asks with the RSVP.
 *
 * The question itself is public: one `question` tag per item on the event,
 *
 *   ["question", <id>, <type>, "optional" | "required", <prompt>, ...options]
 *
 * The answers are never published. They go to the organizer in one encrypted message (see
 * lib/privateRsvp), so nothing in this file is given an answer to write anywhere.
 */

/** The types, defined once for the form that writes them and the RSVP card that renders them. */
export const QUESTION_TYPES = ['text', 'yesno', 'choice'] as const;
export type QuestionType = typeof QUESTION_TYPES[number];

export const QUESTION_TYPE_LABEL: Record<QuestionType, string> = {
  text: 'Short text',
  yesno: 'Yes / No',
  choice: 'Multiple choice',
};

/** The fourth element of the tag. */
export const QUESTION_REQUIRED = 'required';
export const QUESTION_OPTIONAL = 'optional';

/** The two answers to a yes/no question. "No" is an answer like any other. */
export const YES = 'Yes';
export const NO = 'No';

export const MAX_QUESTIONS = 8;
export const MAX_PROMPT = 200;
export const MAX_OPTIONS = 8;
export const MAX_OPTION = 80;
export const MAX_ANSWER = 500;

export interface EventQuestion {
  /** Stays the same when the question is moved or reworded. */
  id: string;
  type: QuestionType;
  required: boolean;
  prompt: string;
  /** For `choice` only. */
  options: string[];
}

const ID = /^[a-z0-9][a-z0-9_-]{0,15}$/i;
const isType = (value: string | undefined): value is QuestionType => (QUESTION_TYPES as readonly string[]).includes(value ?? '');

/** Options as they are written: trimmed, without blanks or repeats, bounded. */
export function cleanOptions(options: string[]): string[] {
  return [...new Set(options.map(option => option.trim().slice(0, MAX_OPTION)).filter(Boolean))].slice(0, MAX_OPTIONS);
}

/** An id for one more question: one past the highest number in use, so a gap is never refilled. */
export function newQuestionId(existing: EventQuestion[]): string {
  const numbers = existing.map(({ id }) => Number(/^q(\d+)$/.exec(id)?.[1] ?? 0));
  return `q${Math.max(0, ...numbers) + 1}`;
}

/** Why the questions cannot be published as they are, or null. */
export function questionsProblem(questions: EventQuestion[]): string | null {
  if (questions.length > MAX_QUESTIONS) return `An event can ask at most ${MAX_QUESTIONS} questions.`;
  for (const [index, question] of questions.entries()) {
    if (!question.prompt.trim()) return `Question ${index + 1} has no text.`;
    if (question.type === 'choice' && cleanOptions(question.options).length < 2) return `Question ${index + 1} needs at least two options.`;
  }
  return null;
}

/** The public tags for `questions`, in order. Questions that are not complete are left out. */
export function questionTags(questions: EventQuestion[]): string[][] {
  return questions.slice(0, MAX_QUESTIONS).flatMap(({ id, type, required, prompt, options }) => {
    const text = prompt.trim().slice(0, MAX_PROMPT);
    const choices = type === 'choice' ? cleanOptions(options) : [];
    if (!ID.test(id) || !text || (type === 'choice' && choices.length < 2)) return [];
    return [['question', id, type, required ? QUESTION_REQUIRED : QUESTION_OPTIONAL, text, ...choices]];
  });
}

/**
 * The questions an event asks, in its order. A tag that is not a complete, known question
 * (an unknown type, no prompt, a choice without two options, an id already used) is skipped:
 * it never breaks the event or the questions around it.
 */
export function eventQuestionsOf(event: NostrEvent): EventQuestion[] {
  const questions: EventQuestion[] = [];
  const seen = new Set<string>();
  for (const [name, id, type, flag, prompt, ...options] of event.tags) {
    if (name !== 'question' || questions.length >= MAX_QUESTIONS) continue;
    if (!id || !ID.test(id) || seen.has(id) || !isType(type)) continue;
    if (flag !== QUESTION_REQUIRED && flag !== QUESTION_OPTIONAL) continue;
    const text = prompt?.trim().slice(0, MAX_PROMPT);
    const choices = type === 'choice' ? cleanOptions(options.filter(option => typeof option === 'string')) : [];
    if (!text || (type === 'choice' && choices.length < 2)) continue;
    seen.add(id);
    questions.push({ id, type, required: flag === QUESTION_REQUIRED, prompt: text, options: choices });
  }
  return questions;
}

/** The answer to one question if it is one the question allows, otherwise ''. */
function validAnswer(question: EventQuestion, answer: string | undefined): string {
  const text = (answer ?? '').trim();
  if (question.type === 'yesno') return text === YES || text === NO ? text : '';
  if (question.type === 'choice') return question.options.includes(text) ? text : '';
  return text.slice(0, MAX_ANSWER);
}

/** Required questions that have no answer yet. */
export function unansweredRequired(questions: EventQuestion[], answers: Record<string, string>): EventQuestion[] {
  return questions.filter(question => question.required && !validAnswer(question, answers[question.id]));
}

/** The answered questions, in the event's order, with the id and wording each answer was given to. */
export function privateAnswersOf(questions: EventQuestion[], answers: Record<string, string>): PrivateAnswer[] {
  return questions.flatMap((question) => {
    const answer = validAnswer(question, answers[question.id]);
    return answer ? [{ id: question.id, prompt: question.prompt, answer }] : [];
  });
}
