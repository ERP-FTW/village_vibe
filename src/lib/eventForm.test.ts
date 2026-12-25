import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';
import { buildEnhancedEventTemplate } from '@/hooks/useEvents';
import { EMPTY_EVENT_FORM, eventInputOf, eventToForm, typeSpecificDataOf } from './eventForm';

const HOST = 'a'.repeat(64);
const GUEST = 'b'.repeat(64);
const TRIBE = `${HOST}:garden`;
// 14:30 local time, whatever zone the test runs in.
const START = Math.floor(new Date(2020, 4, 9, 14, 30).getTime() / 1000);

const source = (tags: string[][], kind = 36959, content = 'Bring a dish.'): NostrEvent => ({
  id: 'f'.repeat(64), pubkey: HOST, kind, created_at: START - 1000, content, sig: '0'.repeat(128), tags,
});

const potluck = source([
  ['d', 'event-1-abc'], ['a', `34550:${TRIBE}`], ['tribe', 'garden'], ['title', 'Harvest potluck'],
  ['summary', 'Autumn table'], ['start', String(START)], ['end', String(START + 90 * 60)],
  ['place', 'Near the library'], ['image', 'https://images.example/table.jpg'], ['visibility', 'private'],
  ['etype', 'potluck'], ['etype', 'celebration'], ['food', 'Salad'], ['food', 'Dessert'], ['food', 'Bread'],
  ['diet_notes', 'Nut free'], ['occasion', 'Harvest'], ['village', 'riverside'], ['p', GUEST],
  ['sponsor', 'Acme'], ['status', 'canceled'], ['series', 'abc12345', '2', '6'], ['client', 'example.org'],
]);

describe('copying an event into a draft', () => {
  it('copies the public listing and leaves the date empty', () => {
    const form = eventToForm(potluck);
    expect(form).toMatchObject({
      title: 'Harvest potluck', summary: 'Autumn table', description: 'Bring a dish.', place: 'Near the library',
      image: 'https://images.example/table.jpg', date: '', time: '14:30', duration: '90',
      etypes: ['potluck', 'celebration'], visibility: 'private', villages: ['riverside'],
      foodSlots: ['Salad', 'Dessert', 'Bread'], dietNotes: 'Nut free', occasion: 'Harvest',
    });
  });

  it('copies no invitee, private text or identity', () => {
    const form = eventToForm(potluck);
    expect(form.invitees).toEqual([]);
    expect(form.privateDetails).toBe('');
    expect(form.exactLocation).toBe('');
    expect(JSON.stringify(form)).not.toContain(GUEST);
    expect(JSON.stringify(form)).not.toContain('event-1-abc');
  });

  it('publishes as a new event that carries none of the source tags the form does not know', () => {
    const form = { ...eventToForm(potluck), date: '2031-06-07' };
    const start = Math.floor(new Date('2031-06-07T14:30').getTime() / 1000);
    const { template } = buildEnhancedEventTemplate(eventInputOf(form, TRIBE, [], start));
    const names = new Set(template.tags.map(([name]) => name));
    for (const absent of ['sponsor', 'status', 'series', 'client']) expect(names.has(absent)).toBe(false);
    expect(template.tags.filter(([name]) => name === 'p')).toEqual([]);
    expect(template.tags.find(([name]) => name === 'd')?.[1]).not.toBe('event-1-abc');
    expect(template.tags).toContainEqual(['start', String(start)]);
    expect(template.tags).toContainEqual(['end', String(start + 90 * 60)]);
    expect(template.tags.filter(([name]) => name === 'food')).toEqual([['food', 'Salad'], ['food', 'Dessert'], ['food', 'Bread']]);
    expect(template.tags).toContainEqual(['visibility', 'private']);
  });

  it('suggests Meetup for a calendar event that names no type, and reads its location', () => {
    const calendar = source([
      ['d', 'odoo-42'], ['title', 'Board meeting'], ['start', String(START)], ['location', 'Town hall'],
    ], 31923, 'Agenda attached.');
    const form = eventToForm(calendar);
    expect(form.etypes).toEqual(['meetup']);
    expect(form.place).toBe('Town hall');
    expect(form.visibility).toBe('public');
    expect(form.duration).toBe('60');
    expect(form.time).toBe('14:30');
  });

  it('keeps only the event types this form supports', () => {
    const form = eventToForm(source([['d', 'x'], ['title', 'T'], ['start', String(START)], ['etype', 'rave'], ['etype', 'workshop']]));
    expect(form.etypes).toEqual(['workshop']);
  });

  it('ignores an image that is not a web address', () => {
    expect(eventToForm(source([['d', 'x'], ['image', 'javascript:alert(1)']])).image).toBe('');
  });
});

describe('what the form publishes', () => {
  it('publishes the details of the selected types only', () => {
    const form = { ...EMPTY_EVENT_FORM, etypes: ['meetup' as const], foodSlots: ['Salad'], dietNotes: 'Vegan', occasion: 'Birthday' };
    expect(typeSpecificDataOf(form)).toEqual({});
    expect(typeSpecificDataOf({ ...form, etypes: ['potluck'] })).toEqual({ food: ['Salad'], diet_notes: 'Vegan' });
  });

  it('never reads what is sent privately', () => {
    const form = {
      ...EMPTY_EVENT_FORM, title: 'T', place: 'P', etypes: ['meetup' as const],
      privateDetails: 'SECRET-DETAILS', exactLocation: 'SECRET-ADDRESS',
    };
    expect(JSON.stringify(eventInputOf(form, TRIBE, [], START))).not.toMatch(/SECRET/);
  });
});
