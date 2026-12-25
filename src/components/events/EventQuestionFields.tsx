import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PrivateInboxSetup } from '@/components/events/PrivateInboxSetup';
import {
  MAX_OPTION, MAX_OPTIONS, MAX_PROMPT, MAX_QUESTIONS, QUESTION_TYPES, QUESTION_TYPE_LABEL, newQuestionId,
  type EventQuestion, type QuestionType,
} from '@/lib/eventQuestions';

interface EventQuestionFieldsProps {
  value: EventQuestion[];
  onChange: (questions: EventQuestion[]) => void;
  /** Whether the organizer can receive the private answers (see CreateEventDialog). */
  canReceiveAnswers: boolean;
}

/**
 * The questions an organizer asks with the RSVP: add, remove, reorder. Nothing here reads
 * or shows an answer. With no questions it is one button, and looks nothing up.
 */
export function EventQuestionFields({ value, onChange, canReceiveAnswers }: EventQuestionFieldsProps) {
  const patch = (index: number, change: Partial<EventQuestion>) =>
    onChange(value.map((question, at) => (at === index ? { ...question, ...change } : question)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...value];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onChange(next);
  };
  const add = () => onChange([...value, { id: newQuestionId(value), type: 'text', required: false, prompt: '', options: [] }]);

  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">Questions for guests (optional)</legend>
      {value.length > 0 && (
        <p className="text-xs text-muted-foreground">
          The questions and their options are public, like the rest of the listing, so ask nothing that is itself confidential: message that person directly instead.
          Each guest's answers come to you in one private message (NIP-17) in Messages, and a changed answer arrives as a new message.
          People who RSVP from another app will not see these questions.
        </p>
      )}

      <ol className="space-y-3">
        {value.map((question, index) => {
          const number = index + 1;
          return (
            <li key={question.id} className="space-y-2 rounded-md border p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <Label htmlFor={`question-${question.id}`}>Question {number}</Label>
                  <Input
                    id={`question-${question.id}`}
                    value={question.prompt}
                    onChange={(e) => patch(index, { prompt: e.target.value })}
                    placeholder="e.g., What can you bring?"
                    maxLength={MAX_PROMPT}
                  />
                </div>
                <div className="flex shrink-0 gap-1 pt-6">
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={index === 0}
                    onClick={() => move(index, -1)} aria-label={`Move question ${number} up`}>
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={index === value.length - 1}
                    onClick={() => move(index, 1)} aria-label={`Move question ${number} down`}>
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8"
                    onClick={() => onChange(value.filter((_, at) => at !== index))} aria-label={`Remove question ${number}`}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex items-center gap-2">
                  <Label htmlFor={`question-type-${question.id}`} className="text-xs">Answer type</Label>
                  <select
                    id={`question-type-${question.id}`}
                    className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                    value={question.type}
                    onChange={(e) => patch(index, { type: e.target.value as QuestionType })}
                    aria-label={`Answer type of question ${number}`}
                  >
                    {QUESTION_TYPES.map(type => <option key={type} value={type}>{QUESTION_TYPE_LABEL[type]}</option>)}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={`question-required-${question.id}`}
                    checked={question.required}
                    // Requiring an answer you cannot receive would only block your guests.
                    disabled={!canReceiveAnswers && !question.required}
                    onCheckedChange={(checked) => patch(index, { required: checked === true })}
                    aria-label={`Question ${number} is required`}
                  />
                  <Label htmlFor={`question-required-${question.id}`} className="text-xs">Required for Going or Maybe</Label>
                </div>
              </div>

              {question.type === 'choice' && (
                <div className="space-y-1">
                  <Label htmlFor={`question-options-${question.id}`} className="text-xs">Options (one per line, up to {MAX_OPTIONS})</Label>
                  <Textarea
                    id={`question-options-${question.id}`}
                    rows={3}
                    value={question.options.join('\n')}
                    onChange={(e) => patch(index, { options: e.target.value.split('\n').map(option => option.slice(0, MAX_OPTION)) })}
                    aria-label={`Options of question ${number}`}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {value.length < MAX_QUESTIONS && (
        <Button type="button" variant="outline" size="sm" onClick={add}>
          <Plus className="mr-1 h-4 w-4" /> Add a question
        </Button>
      )}

      {value.length > 0 && (
        <div className="space-y-1">
          <PrivateInboxSetup purpose="send you their answers" />
          {!canReceiveAnswers && (
            <p className="text-xs text-muted-foreground">
              A question can be marked required once you can receive private messages.
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}
