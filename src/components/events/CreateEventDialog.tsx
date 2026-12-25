import { useEffect, useRef, useState } from "react";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useUploadFile } from "@/hooks/useUploadFile";
import { PublicFieldsNotice } from "@/components/privacy/PublicFieldsNotice";
import { EVENT_PUBLIC_FIELDS } from "@/lib/publicFields";
import { InvitationRecovery } from "./InvitationRecovery";
import { EventAudienceFields } from "./EventAudienceFields";
import { EventQuestionFields } from "./EventQuestionFields";
import { useCreateEnhancedEvent, useSendPrivateEventDetails, useRetryInvitations, buildPrivateDetailsMessage, invitationsComplete, type InvitationOutcome, getEventTypeInfo, EVENT_TYPES } from "@/hooks/useEvents";
import { mergeInvitees, parseInvitees } from "@/lib/invitees";
import { EMPTY_EVENT_FORM, eventInputOf, eventToForm, type EventFormData } from "@/lib/eventForm";
import { changedFields, eventToEditForm, patchEvent, type EventField } from "@/lib/eventEdit";
import {
  MAX_SERIES_DATES, NO_SERIES, formatCalendarDate, localTimeZone, newSeriesToken, seriesOf, seriesPlanOf, seriesZoneOf,
  type SeriesScope, type SeriesSettings,
} from "@/lib/eventSeries";
import {
  newSeriesRun, seriesComplete, useReviseEvents, useSeriesEvents, useSeriesPublisher, type RevisionOutcome, type SeriesRun,
} from "@/hooks/useEventSeries";
import { EventSeriesFields } from "./EventSeriesFields";
import { SeriesProgress } from "./SeriesProgress";
import { SeriesScopeFields } from "./SeriesScopeFields";
import { affectedRecords } from "@/hooks/useEventSeries";
import { RevisionResults } from "./RevisionResults";
import type { NostrEvent } from "@nostrify/nostrify";
import { useInboxRelays } from "@/hooks/useInboxRelays";
import { questionsProblem } from "@/lib/eventQuestions";
import { supportsNip17 } from "@/lib/nip17";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/useToast";
import { Upload, Loader2, Calendar, Clock, Plus, X } from "lucide-react";

interface CreateEventDialogProps {
  /** The element that opens the form. Leave it out to open the form with `open`. */
  children?: React.ReactNode;
  tribeId: string;
  /**
   * An event to copy into the draft each time the form opens (see `eventToForm`). The result
   * is a new event: the source is never changed, and nothing is written until Create Event.
   */
  source?: NostrEvent;
  /**
   * An event of the logged-in organizer to change in place. The form opens with what the
   * event publishes now, and saving rewrites only the fields that were changed, at the same
   * address. For a date of a series the organizer chooses which dates the change applies to.
   */
  editing?: NostrEvent;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}



// Type-specific fields. Defined at module scope: a component declared inside another
// component is a new type on every render, so React remounts it and inputs lose focus.
function TypeSpecificFields({ formData, setFormData }: {
  formData: EventFormData;
  setFormData: React.Dispatch<React.SetStateAction<EventFormData>>;
}) {
  const addToArray = (field: 'foodSlots' | 'tasks' | 'instructors', value: string) => {
    const item = value.trim();
    if (item) setFormData(prev => prev[field].includes(item) ? prev : { ...prev, [field]: [...prev[field], item] });
  };

  const removeFromArray = (field: 'foodSlots' | 'tasks' | 'instructors', value: string) => {
    setFormData(prev => ({ ...prev, [field]: prev[field].filter(item => item !== value) }));
  };

  const [newFoodSlot, setNewFoodSlot] = useState('');
  const [newTask, setNewTask] = useState('');
  const [newInstructor, setNewInstructor] = useState('');

  const showPotluckFields = formData.etypes.includes('potluck');
  const showServiceFields = formData.etypes.some(type => ['service-day', 'cleanup'].includes(type));
  const showWorkshopFields = formData.etypes.includes('workshop') || formData.etypes.includes('skill-swap');
  const showGameFields = formData.etypes.includes('trivia') || formData.etypes.includes('game');
  const showCelebrationFields = formData.etypes.includes('celebration') || formData.etypes.includes('ritual');

  return (
    <div className="space-y-4">
      <h4 className="font-medium text-sm">Additional Details</h4>

      {/* Potluck Fields */}
      {showPotluckFields && (
        <Card>
          <CardContent className="pt-4 space-y-3">
            <h5 className="font-medium text-sm flex items-center gap-1">
              🍲 Potluck Details
            </h5>

            <div className="space-y-2">
              <Label>Food Slots</Label>
              <div className="flex gap-2">
                <Input
                  placeholder="e.g., main dish, dessert, drinks"
                  value={newFoodSlot}
                  onChange={(e) => setNewFoodSlot(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addToArray('foodSlots', newFoodSlot);
                      setNewFoodSlot('');
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    addToArray('foodSlots', newFoodSlot);
                    setNewFoodSlot('');
                  }}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {formData.foodSlots.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {formData.foodSlots.map((slot, index) => (
                    <Badge key={index} variant="outline" className="gap-1 pr-1">
                      {slot}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-auto p-0 ml-1 hover:bg-transparent"
                        onClick={() => removeFromArray('foodSlots', slot)}
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="diet-notes">Diet Notes</Label>
              <Input
                id="diet-notes"
                placeholder="e.g., vegetarian options available"
                value={formData.dietNotes}
                onChange={(e) => setFormData(prev => ({ ...prev, dietNotes: e.target.value }))}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Service/Cleanup Fields */}
      {showServiceFields && (
        <Card>
          <CardContent className="pt-4 space-y-3">
            <h5 className="font-medium text-sm flex items-center gap-1">
              🧹 Service Details
            </h5>

            <div className="space-y-2">
              <Label>Tasks</Label>
              <div className="flex gap-2">
                <Input
                  placeholder="e.g., trash pickup, weeding, painting"
                  value={newTask}
                  onChange={(e) => setNewTask(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addToArray('tasks', newTask);
                      setNewTask('');
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    addToArray('tasks', newTask);
                    setNewTask('');
                  }}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {formData.tasks.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {formData.tasks.map((task, index) => (
                    <Badge key={index} variant="outline" className="gap-1 pr-1">
                      {task}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-auto p-0 ml-1 hover:bg-transparent"
                        onClick={() => removeFromArray('tasks', task)}
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="tools-needed">Tools Needed</Label>
              <Input
                id="tools-needed"
                placeholder="e.g., gloves, rakes, trash bags"
                value={formData.toolsNeeded}
                onChange={(e) => setFormData(prev => ({ ...prev, toolsNeeded: e.target.value }))}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Workshop/Skill-swap Fields */}
      {showWorkshopFields && (
        <Card>
          <CardContent className="pt-4 space-y-3">
            <h5 className="font-medium text-sm flex items-center gap-1">
              🛠️ Workshop Details
            </h5>

            <div className="space-y-2">
              <Label>Instructors</Label>
              <div className="flex gap-2">
                <Input
                  placeholder="Enter instructor name or npub"
                  value={newInstructor}
                  onChange={(e) => setNewInstructor(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addToArray('instructors', newInstructor);
                      setNewInstructor('');
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    addToArray('instructors', newInstructor);
                    setNewInstructor('');
                  }}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {formData.instructors.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {formData.instructors.map((instructor, index) => (
                    <Badge key={index} variant="outline" className="gap-1 pr-1">
                      {instructor}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-auto p-0 ml-1 hover:bg-transparent"
                        onClick={() => removeFromArray('instructors', instructor)}
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="materials">Materials</Label>
              <Input
                id="materials"
                placeholder="e.g., laptop required, materials provided"
                value={formData.materials}
                onChange={(e) => setFormData(prev => ({ ...prev, materials: e.target.value }))}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Game/Trivia Fields */}
      {showGameFields && (
        <Card>
          <CardContent className="pt-4 space-y-3">
            <h5 className="font-medium text-sm flex items-center gap-1">
              🎮 Game Details
            </h5>

            <div className="space-y-2">
              <Label htmlFor="game-kind">Game Type</Label>
              <Input
                id="game-kind"
                placeholder="e.g., trivia, board games, video games"
                value={formData.gameKind}
                onChange={(e) => setFormData(prev => ({ ...prev, gameKind: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <Label>Teams Mode</Label>
              <div className="flex gap-4">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="teams-auto"
                    checked={formData.teamsMode === 'auto'}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        setFormData(prev => ({ ...prev, teamsMode: 'auto' }));
                      }
                    }}
                  />
                  <label htmlFor="teams-auto" className="text-sm cursor-pointer">
                    Auto-assign teams
                  </label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="teams-custom"
                    checked={formData.teamsMode === 'custom'}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        setFormData(prev => ({ ...prev, teamsMode: 'custom' }));
                      }
                    }}
                  />
                  <label htmlFor="teams-custom" className="text-sm cursor-pointer">
                    Custom teams
                  </label>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Celebration/Ritual Fields */}
      {showCelebrationFields && (
        <Card>
          <CardContent className="pt-4 space-y-3">
            <h5 className="font-medium text-sm flex items-center gap-1">
              🎉 Celebration Details
            </h5>

            <div className="space-y-2">
              <Label htmlFor="occasion">Occasion</Label>
              <Input
                id="occasion"
                placeholder="e.g., birthday, harvest, solstice"
                value={formData.occasion}
                onChange={(e) => setFormData(prev => ({ ...prev, occasion: e.target.value }))}
              />
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Moves keyboard focus to what replaced the form, so it is announced and can be acted on. */
function FocusOnMount({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return <div ref={ref} tabIndex={-1} className="outline-none">{children}</div>;
}

export function CreateEventDialog({ children, tribeId, source, editing, open: controlledOpen, onOpenChange }: CreateEventDialogProps) {
  const { user } = useCurrentUser();
  const { mutateAsync: createEnhancedEvent, isPending: isCreating } = useCreateEnhancedEvent();
  const { mutateAsync: sendPrivateDetails, isPending: isSendingInvites } = useSendPrivateEventDetails();
  const { mutateAsync: uploadFile, isPending: isUploading } = useUploadFile();
  const { toast } = useToast();

  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };

  const [formData, setFormData] = useState<EventFormData>(EMPTY_EVENT_FORM);
  // The zone local times are read and written in: a series keeps the one it was created in.
  const zone = (editing && seriesZoneOf(editing)) || localTimeZone();

  // Repeat: the pattern chosen in the form and, once confirmed, what became of each date.
  const [series, setSeries] = useState<SeriesSettings>(NO_SERIES);
  const [seriesRun, setSeriesRun] = useState<SeriesRun | null>(null);
  const [seriesBusy, setSeriesBusy] = useState(false);
  const advanceSeries = useSeriesPublisher();
  const plan = seriesPlanOf(series, formData.date, formData.time, zone);
  const repeats = !editing && series.repeat !== 'none';

  // Editing: which dates of a series the change applies to, and a result that was not complete.
  const editingSeries = editing ? seriesOf(editing) : null;
  const [scope, setScope] = useState<SeriesScope>('this');
  const seriesDates = useSeriesEvents(editing, open && !!editingSeries);
  const reviseEvents = useReviseEvents();
  const [revisions, setRevisions] = useState<{ outcomes: RevisionOutcome[]; form: EventFormData; changed: Set<EventField> } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const affected = editing ? affectedRecords(editing, scope, seriesDates.data) : null;

  // A copy starts from its source every time the form opens, never from an earlier draft.
  // Only on opening: the source being read again must not replace what is being typed.
  const wasOpen = useRef(false);
  // What the form showed when an edit was opened: saving rewrites only what differs from it.
  const openedWith = useRef<EventFormData>(EMPTY_EVENT_FORM);

  // Private answers reach the organizer only through an advertised NIP-17 inbox. It is
  // looked up only once the form has a question.
  const ownInbox = useInboxRelays(user?.pubkey, open && formData.questions.length > 0);
  const canReceiveAnswers = supportsNip17(user?.signer) && !!ownInbox.data?.length;
  useEffect(() => {
    if (open && !wasOpen.current && (source || editing)) {
      const initial = editing ? eventToEditForm(editing, zone) : eventToForm(source!);
      openedWith.current = initial;
      setFormData(initial);
      setInviteeEntry('');
      setInviteeProblems([]);
      setSeries(NO_SERIES);
      setScope('this');
      setRevisions(null);
    }
    wasOpen.current = open;
  }, [open, source, editing, zone]);

  // Set when the event was published but some invitations didn't go through
  const [invitationRecovery, setInvitationRecovery] = useState<InvitationOutcome | null>(null);
  const { mutateAsync: retryInvitations, isPending: isRetryingInvites } = useRetryInvitations();

  // The invite field: what is typed and not added yet, and what was wrong with it
  const [inviteeEntry, setInviteeEntry] = useState('');
  const [inviteeProblems, setInviteeProblems] = useState<string[]>([]);
  const inviteInputRef = useRef<HTMLTextAreaElement>(null);
  // One submission at a time: the event must be published once, whatever is clicked meanwhile
  const submitting = useRef(false);

  const finish = () => {
    setOpen(false);
    setInvitationRecovery(null);
    setFormData(EMPTY_EVENT_FORM);
    setInviteeEntry('');
    setInviteeProblems([]);
    setSeries(NO_SERIES);
    setSeriesRun(null);
    setRevisions(null);
    setScope('this');
  };

  /**
   * Close without publishing. The listing draft stays for when the form is reopened; what
   * was written only for invitees does not outlive the form it was typed into.
   */
  const dismiss = () => {
    setOpen(false);
    setFormData(prev => ({ ...prev, privateDetails: '', exactLocation: '' }));
  };

  /**
   * Move what is typed in the invite field into the invitee list. Valid people are added
   * (each once, whatever form they were given in); anything else stays in the field with the
   * reason shown. Returns the resulting list and whether the whole entry was usable.
   */
  const addInvitees = (): { invitees: string[]; clean: boolean } => {
    const { pubkeys, rejected } = parseInvitees(inviteeEntry);
    const self = !!user && pubkeys.includes(user.pubkey);
    const invitees = mergeInvitees(formData.invitees, pubkeys.filter(pubkey => pubkey !== user?.pubkey));
    setFormData(prev => ({ ...prev, invitees: mergeInvitees(prev.invitees, invitees) }));
    setInviteeEntry(rejected.map(({ entry }) => entry).filter(Boolean).join(' '));
    setInviteeProblems([
      ...rejected.map(({ value, reason }) => `“${value}” ${reason}.`),
      ...(self ? ['You are the organizer, so you are not added as an invitee.'] : []),
    ]);
    return { invitees, clean: rejected.length === 0 };
  };



  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;

    if (!user) {
      toast({
        title: "Error",
        description: "You must be logged in to create an event",
        variant: "destructive",
      });
      return;
    }

    if (!formData.title.trim() || !formData.date || !formData.time || !formData.place.trim()) {
      toast({
        title: "Error",
        description: "Title, date, time, and location are required",
        variant: "destructive",
      });
      return;
    }

    if (formData.etypes.length === 0) {
      toast({
        title: "Error",
        description: "Please select at least one event type",
        variant: "destructive",
      });
      return;
    }

    const questionProblem = questionsProblem(formData.questions);
    if (questionProblem) {
      toast({ title: "Check the questions", description: questionProblem, variant: "destructive" });
      return;
    }
    // A required answer only makes sense if it can reach the organizer. Checked when the
    // questions are being set, not on an edit that leaves them as they were.
    const questionsTouched = !editing || JSON.stringify(openedWith.current.questions) !== JSON.stringify(formData.questions);
    if (questionsTouched && !canReceiveAnswers && formData.questions.some(question => question.required)) {
      toast({
        title: "Check the questions",
        description: "Set up a private inbox before requiring answers, or make the questions optional.",
        variant: "destructive",
      });
      return;
    }

    // Invitees are checked before anything is signed: whatever is still typed in the field is
    // read too, and one entry that is not a person's key stops the submission.
    let invitees: string[] = [];
    if (formData.visibility === 'private') {
      const added = addInvitees();
      invitees = added.invitees;
      if (!added.clean) {
        inviteInputRef.current?.focus();
        return;
      }
      if (invitees.length === 0) {
        setInviteeProblems(['Add at least one person to invite.']);
        inviteInputRef.current?.focus();
        return;
      }
    }

    submitting.current = true;
    try {
      if (editing) {
        await saveEdit(invitees);
      } else if (repeats) {
        await publishSeries(invitees);
      } else {
        await publishOne(Math.floor(new Date(`${formData.date}T${formData.time}`).getTime() / 1000), invitees);
      }
    } catch (error) {
      console.error('Error saving event:', error);
      toast({
        title: "Error",
        description: `Failed to ${editing ? 'save' : 'create'} event: ${error instanceof Error ? error.message : String(error)}`,
        variant: "destructive",
      });
    } finally {
      submitting.current = false;
    }
  };

  /** The ordinary path: one event, then its invitations. */
  const publishOne = async (start: number, invitees: string[]) => {
    if (!user) return;
    // Use full tribeId for the tribe link (format: pubkey:dTag)
    const result = await createEnhancedEvent(eventInputOf(formData, tribeId, invitees, start));
    if (formData.visibility === 'private' && formData.sendDMs && invitees.length) {
      const invitation = {
        eventId: result.eventId, eventTitle: formData.title.trim(), invitees,
        privateDetails: formData.privateDetails.trim() || 'See you there!',
        exactLocation: formData.exactLocation.trim() || formData.place.trim(), organizer: user.pubkey,
      };
      // The event is published from here on. Whatever happens to the invitations, the form
      // must end in "done" or "retry the invitations", never in a state that publishes again.
      const outcome = await sendPrivateDetails(invitation).catch((error): InvitationOutcome => ({
        eventId: result.eventId,
        message: buildPrivateDetailsMessage(invitation),
        deliveries: [],
        unprepared: invitees.map(recipient => ({ recipient, error: error instanceof Error ? error.message : String(error) })),
      }));
      if (!invitationsComplete(outcome)) {
        // Keep the dialog (and the draft) open so only the missing invitations are retried
        setInvitationRecovery(outcome);
        toast({ title: 'Event published', description: 'Some invitations did not go through. You can retry them.', variant: 'destructive' });
        return;
      }
      toast({ title: 'Event published', description: `Private details delivered to all ${outcome.deliveries.length} invitee(s).` });
    } else {
      toast({ title: 'Event published', description: 'Your event has been published.' });
    }
    finish();
  };

  /**
   * A series: the previewed dates are frozen with one token and one address each, then sent
   * one after the other. Nothing is written when the plan has a problem.
   */
  const publishSeries = async (invitees: string[]) => {
    if (!user) return;
    const { proposal, planned } = plan;
    const refuse = (description: string) => toast({ title: 'Check the dates', description, variant: 'destructive' });
    if (proposal.problem) return refuse(proposal.problem);
    if (proposal.tooMany) return refuse(`A series can have at most ${MAX_SERIES_DATES} dates.`);
    if (planned.length === 0) return refuse('Select at least one date.');
    const shifted = planned.find(date => date.shifted);
    if (shifted) return refuse(`${formData.time} does not exist on ${formatCalendarDate(shifted.date)} in ${zone}. Skip that date or choose another time.`);
    // One date left is an ordinary event.
    if (planned.length === 1) return publishOne(planned[0].start, invitees);

    const run = newSeriesRun({
      author: user.pubkey, tribe: tribeId, token: newSeriesToken(), zone, form: { ...formData }, invitees, planned,
    });
    await runSeries(run);
  };

  const runSeries = async (run: SeriesRun) => {
    setSeriesRun(run);
    setSeriesBusy(true);
    try {
      const result = await advanceSeries(run, setSeriesRun);
      if (seriesComplete(result)) {
        toast({ title: 'Series published', description: `All ${result.items.length} dates are published.` });
        finish();
      } else {
        toast({ title: 'Series not finished', description: 'Some dates or invitations are missing. You can retry them.', variant: 'destructive' });
      }
    } finally {
      setSeriesBusy(false);
    }
  };

  /** Save an edit: only the fields that differ from what the form opened with, on each affected date. */
  const saveEdit = async (invitees: string[]) => {
    if (!editing) return;
    const form = { ...formData, invitees };
    const changed = changedFields(openedWith.current, form);
    if (changed.size === 0) {
      toast({ title: 'Nothing changed', description: 'The event is as it was.' });
      finish();
      return;
    }
    if (!affected) {
      toast({ title: 'Error', description: 'The dates of this series are not loaded yet.', variant: 'destructive' });
      return;
    }
    if (changed.has('date') && affected.length > 1) {
      toast({ title: 'Error', description: 'A new date can only be given to one date at a time. Choose "This date".', variant: 'destructive' });
      return;
    }
    await applyEdit(affected.map(member => member.event), form, changed);
  };

  const applyEdit = async (records: NostrEvent[], form: EventFormData, changed: Set<EventField>, earlier: RevisionOutcome[] = []) => {
    setSavingEdit(true);
    try {
      const outcomes = [...earlier, ...await reviseEvents(records, record => patchEvent(record, form, changed, zone))];
      if (outcomes.every(outcome => outcome.status === 'saved')) {
        toast({ title: 'Changes saved', description: outcomes.length === 1 ? 'The event was updated.' : `${outcomes.length} dates were updated.` });
        finish();
      } else {
        setRevisions({ outcomes, form, changed });
        toast({ title: 'Not every date was changed', description: 'See which dates were saved, and retry the rest.', variant: 'destructive' });
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const [[, url]] = await uploadFile(file);
      setFormData(prev => ({ ...prev, image: url }));
      toast({
        title: "Success",
        description: "Image uploaded successfully",
      });
    } catch (error) {
      console.error('Error uploading image:', error);
      toast({
        title: "Error",
        description: "Failed to upload image",
        variant: "destructive",
      });
    }
  };

  // Get minimum date (today, in the user's own timezone)
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;




  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return setOpen(true);
        // A series that is being sent, or was left unfinished, is closed only with its own button.
        if (seriesBusy || savingEdit || seriesRun) return;
        if (invitationRecovery || revisions || editing) finish();
        else dismiss();
      }}
    >
      {children && (
        <DialogTrigger asChild>
          {children}
        </DialogTrigger>
      )}
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit Event' : source ? 'Duplicate Event' : 'Create New Event 📅'}</DialogTitle>
          {editing && (
            <DialogDescription>
              Saving rewrites only what you change, at the same address, so RSVPs, sign-ups and discussion stay with the
              event. No invitation is sent.
            </DialogDescription>
          )}
          {source && (
            <DialogDescription>
              A new event copied from “{source.tags.find(([name]) => name === 'title')?.[1] ?? 'this event'}”. Choose its
              date. Invitees, private details, RSVPs and sign-ups are not copied, and nothing is published until you
              press Create Event.
            </DialogDescription>
          )}
        </DialogHeader>

        {seriesRun ? (
          <FocusOnMount>
            <SeriesProgress run={seriesRun} busy={seriesBusy} onRetry={() => { void runSeries(seriesRun); }} onClose={finish} />
          </FocusOnMount>
        ) : revisions ? (
          <FocusOnMount>
            <RevisionResults
              outcomes={revisions.outcomes}
              zone={zone}
              outcome="changed"
              busy={savingEdit}
              onClose={finish}
              onRetry={() => {
                const saved = revisions.outcomes.filter(outcome => outcome.status === 'saved');
                const rest = revisions.outcomes.filter(outcome => outcome.status !== 'saved').map(outcome => outcome.record);
                void applyEdit(rest, revisions.form, revisions.changed, saved).catch((error) => {
                  toast({ title: 'Error', description: error instanceof Error ? error.message : String(error), variant: 'destructive' });
                });
              }}
            />
          </FocusOnMount>
        ) : invitationRecovery ? (
          <FocusOnMount>
            <InvitationRecovery
              outcome={invitationRecovery}
              retrying={isRetryingInvites}
              onClose={finish}
              onRetry={async () => {
                const next = await retryInvitations(invitationRecovery);
                if (invitationsComplete(next)) {
                  toast({ title: 'Invitations delivered', description: 'Every invitee now has the private details.' });
                  finish();
                } else {
                  setInvitationRecovery(next);
                }
              }}
            />
          </FocusOnMount>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Basic Info */}
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="event-title">Event Title *</Label>
              <Input
                id="event-title"
                value={formData.title}
                onChange={(e) => setFormData(prev => ({ ...prev, title: e.target.value }))}
                placeholder="e.g., Vibe Coders Meetup #3"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="event-summary">Short Summary</Label>
              <Input
                id="event-summary"
                value={formData.summary}
                onChange={(e) => setFormData(prev => ({ ...prev, summary: e.target.value }))}
                placeholder="One-line description of your event"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="event-description" className="flex items-center justify-between">
                <span>Description</span>
                <span className={`text-xs ${formData.description.length > 2000 ? 'text-red-500' : formData.description.length > 1800 ? 'text-orange-500' : 'text-muted-foreground'}`}>
                  {formData.description.length}/2000
                </span>
              </Label>
              <Textarea
                id="event-description"
                value={formData.description}
                onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                placeholder="What will happen at this event?"
                rows={3}
                maxLength={2000}
              />
              {formData.description.length > 1800 && (
                <p className="text-xs text-orange-600">
                  Warning: Content is close to the 2000 character limit
                </p>
              )}
            </div>
          </div>

          {/* Event Types */}
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Event Types *</Label>
              <p className="text-sm text-muted-foreground">Select one or more types that describe your event</p>
              <div className="grid grid-cols-2 gap-2">
                {EVENT_TYPES.map((type) => {
                  const { emoji, label } = getEventTypeInfo(type);
                  const isSelected = formData.etypes.includes(type);

                  return (
                    <div key={type} className="flex items-center space-x-2">
                      <Checkbox
                        id={`etype-${type}`}
                        checked={isSelected}
                        onCheckedChange={(checked) => {
                          if (checked) {
                            setFormData(prev => ({
                              ...prev,
                              etypes: [...prev.etypes, type]
                            }));
                          } else {
                            setFormData(prev => ({
                              ...prev,
                              etypes: prev.etypes.filter(t => t !== type)
                            }));
                          }
                        }}
                      />
                      <label
                        htmlFor={`etype-${type}`}
                        className="text-sm cursor-pointer flex items-center gap-1"
                      >
                        <span>{emoji}</span>
                        <span>{label}</span>
                      </label>
                    </div>
                  );
                })}
              </div>

              {/* Show selected types as chips */}
              {formData.etypes.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-2">
                  {formData.etypes.map((type) => {
                    const { emoji, label } = getEventTypeInfo(type);
                    return (
                      <Badge
                        key={type}
                        variant="secondary"
                        className="gap-1 pr-1"
                      >
                        <span>{emoji}</span>
                        <span>{label}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-auto p-0 ml-1 hover:bg-transparent"
                          onClick={() => {
                            setFormData(prev => ({
                              ...prev,
                              etypes: prev.etypes.filter(t => t !== type)
                            }));
                          }}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </Badge>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Type-specific fields */}
            {formData.etypes.length > 0 && (
              <>
                <Separator />
                <TypeSpecificFields formData={formData} setFormData={setFormData} />
              </>
            )}
          </div>

          {/* Date & Time */}
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="event-date">Date *</Label>
                <div className="relative">
                  <Calendar className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="event-date"
                    type="date"
                    value={formData.date}
                    onChange={(e) => setFormData(prev => ({ ...prev, date: e.target.value }))}
                    min={editing ? undefined : today}
                    disabled={!!editing && scope !== 'this'}
                    aria-describedby={editing && scope !== 'this' ? 'event-date-hint' : undefined}
                    className="pl-10"
                    required
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="event-time">Time *</Label>
                <div className="relative">
                  <Clock className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="event-time"
                    type="time"
                    value={formData.time}
                    onChange={(e) => setFormData(prev => ({ ...prev, time: e.target.value }))}
                    className="pl-10"
                    required
                  />
                </div>
              </div>
            </div>

            {editing && scope !== 'this' && (
              <p id="event-date-hint" className="text-xs text-muted-foreground">
                Each date keeps its own day. A new time applies to every affected date at that local time. To move one
                date, choose "This date".
              </p>
            )}
            {editing && editingSeries && (
              <p className="text-xs text-muted-foreground">Times are local to {zone}, the zone this series was created in.</p>
            )}

            <div className="space-y-2">
              <Label htmlFor="event-duration">Duration (minutes)</Label>
              <Input
                id="event-duration"
                type="number"
                value={formData.duration}
                onChange={(e) => setFormData(prev => ({ ...prev, duration: e.target.value }))}
                placeholder="60"
                min="15"
                max="480"
              />
            </div>

            {!editing && (
              <EventSeriesFields
                value={series}
                onChange={(patch) => setSeries(prev => ({ ...prev, ...patch }))}
                anchor={formData.date}
                time={formData.time}
                zone={zone}
                proposal={plan.proposal}
                planned={plan.planned}
                inviteesPerDate={formData.visibility === 'private' && formData.sendDMs ? formData.invitees.length : 0}
              />
            )}
            {editing && editingSeries && (
              <SeriesScopeFields event={editing} scope={scope} onScopeChange={setScope} dates={seriesDates} zone={zone} outcome="changed" />
            )}
          </div>

          {/* Location */}
          <div className="space-y-2">
            <Label htmlFor="event-location">Location (public)</Label>
            <Input
              id="event-location"
              value={formData.place}
              onChange={(e) => setFormData(prev => ({ ...prev, place: e.target.value }))}
              placeholder="e.g., Tech Hub Downtown"
              aria-describedby="event-location-hint"
            />
            <p id="event-location-hint" className="text-xs text-muted-foreground">
              Anyone can read this. Share a home address or entry instructions by direct message instead.
            </p>
          </div>

          {/* Image Upload */}
          <div className="space-y-2">
            <Label>Event Image</Label>
            <div className="space-y-3">
              {formData.image && (
                <div className="aspect-video rounded-lg overflow-hidden bg-muted">
                  <img
                    src={formData.image}
                    alt="Event"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              <Label htmlFor="image-upload" className="cursor-pointer">
                <Card className="border-dashed border-2 hover:border-primary/50 transition-colors">
                  <CardContent className="py-4 px-6 text-center">
                    {isUploading ? (
                      <div className="flex items-center justify-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span className="text-sm">Uploading...</span>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center gap-2">
                        <Upload className="h-4 w-4" />
                        <span className="text-sm">Upload Event Image</span>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </Label>
              <input
                id="image-upload"
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
                disabled={isUploading}
              />
            </div>
          </div>

          <Separator />

          <EventAudienceFields
            value={formData}
            onChange={(patch) => setFormData(prev => ({ ...prev, ...patch }))}
            entry={inviteeEntry}
            onEntryChange={(entry) => { setInviteeEntry(entry); setInviteeProblems([]); }}
            onAdd={() => { addInvitees(); inviteInputRef.current?.focus(); }}
            problems={inviteeProblems}
            inviteInputRef={inviteInputRef}
            messaging={!editing}
          />

          <Separator />

          <EventQuestionFields
            value={formData.questions}
            onChange={(questions) => setFormData(prev => ({ ...prev, questions }))}
            canReceiveAnswers={canReceiveAnswers}
          />

          <PublicFieldsNotice
            subject="this event"
            fields={EVENT_PUBLIC_FIELDS}
            note={formData.visibility === 'private'
              ? 'The exact location and the details for invitees are not in this list: they are only sent by encrypted direct message.'
              : formData.visibility === 'tribe-only'
                ? 'Showing it to tribe members only is a Village Vibe setting. It hides nothing on Nostr.'
                : undefined}
          />

          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={editing ? finish : dismiss} className="flex-1" disabled={savingEdit}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isCreating || isSendingInvites || isUploading || savingEdit || (!!editing && !affected)}
              className="flex-1"
            >
              {savingEdit ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : isCreating ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Creating...
                </>
              ) : isSendingInvites ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Sending invitations...
                </>
              ) : editing ? (
                affected && affected.length > 1 ? `Save ${affected.length} dates` : 'Save changes'
              ) : repeats && plan.planned.length > 1 ? (
                `Create ${plan.planned.length} events`
              ) : (
                'Create Event'
              )}
            </Button>
          </div>
        </form>
        )}
      </DialogContent>
    </Dialog>
  );
}