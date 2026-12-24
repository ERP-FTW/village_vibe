import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Users, Package, ListChecks, Trophy, Info, Bug } from "lucide-react";
import { EventRolesTab } from "./coordination/EventRolesTab";
import { EventItemsTab } from "./coordination/EventItemsTab";
import { EventActionsTab } from "./coordination/EventActionsTab";
import { EventOutcomesTab } from "./coordination/EventOutcomesTab";
import { DebugCoordinationDialog } from "./coordination/DebugCoordinationDialog";
import { type EventCoordinationSummary, useEventCoordinationSummary } from "@/hooks/useEventCoordination";
import type { NostrEvent } from "@nostrify/nostrify";

interface EventCoordinationTabsProps {
  event: NostrEvent;
  isOrganizer: boolean;
  isModerator: boolean;
}

export function EventCoordinationTabs({ event, isOrganizer, isModerator }: EventCoordinationTabsProps) {
  const { summary, isLoading } = useEventCoordinationSummary(event);

  const canManage = isOrganizer || isModerator;

  // On a phone each tab is an icon (with its count) above a small label; from `sm` up it is
  // one row: icon, label, count. The label comes first in the markup so a tab is announced
  // as "Roles 2", and is placed with CSS.
  const tab = "flex min-w-0 flex-col-reverse items-center gap-1 px-0.5 py-1.5 sm:flex-row sm:gap-2 sm:px-3";
  // As tall as a count, so icons and labels line up whether or not a tab has one.
  const top = "flex h-[22px] items-center gap-1 sm:contents";
  const label = "max-w-full truncate text-[11px] leading-none sm:text-sm sm:leading-5";
  const count = "px-1.5 sm:order-last sm:ml-1 sm:px-2.5";

  return (
    <Tabs defaultValue="overview" className="space-y-6">
      <TabsList className="grid h-auto w-full grid-cols-5">
        <TabsTrigger value="overview" className={tab}>
          <span className={label}>Overview</span>
          <span className={top}>
            <Info className="h-4 w-4 shrink-0 sm:order-first" />
          </span>
        </TabsTrigger>
        <TabsTrigger value="roles" className={tab}>
          <span className={label}>Roles</span>
          <span className={top}>
            <Users className="h-4 w-4 shrink-0 sm:order-first" />
            {!isLoading && summary && summary.roles.open > 0 && (
              <Badge variant="secondary" className={count}>
                {summary.roles.open}
              </Badge>
            )}
          </span>
        </TabsTrigger>
        <TabsTrigger value="items" className={tab}>
          <span className={label}>Items</span>
          <span className={top}>
            <Package className="h-4 w-4 shrink-0 sm:order-first" />
            {!isLoading && summary && summary.items.needed > 0 && (
              <Badge variant="secondary" className={count}>
                {summary.items.needed}
              </Badge>
            )}
          </span>
        </TabsTrigger>
        <TabsTrigger value="actions" className={tab}>
          <span className={label}>Tasks</span>
          <span className={top}>
            <ListChecks className="h-4 w-4 shrink-0 sm:order-first" />
            {!isLoading && summary && summary.actions.pending > 0 && (
              <Badge variant="secondary" className={count}>
                {summary.actions.pending}
              </Badge>
            )}
          </span>
        </TabsTrigger>
        <TabsTrigger value="outcomes" className={tab}>
          <span className={label}>Outcomes</span>
          <span className={top}>
            <Trophy className="h-4 w-4 shrink-0 sm:order-first" />
            {!isLoading && summary && summary.outcomes.total > 0 && (
              <Badge variant="secondary" className={count}>
                {summary.outcomes.total}
              </Badge>
            )}
          </span>
        </TabsTrigger>
      </TabsList>

      <TabsContent value="overview">
        <EventOverviewTab event={event} summary={summary} isLoading={isLoading} />
      </TabsContent>

      <TabsContent value="roles">
        <EventRolesTab event={event} canManage={canManage} />
      </TabsContent>

      <TabsContent value="items">
        <EventItemsTab event={event} canManage={canManage} />
      </TabsContent>

      <TabsContent value="actions">
        <EventActionsTab event={event} canManage={canManage} />
      </TabsContent>

      <TabsContent value="outcomes">
        <EventOutcomesTab event={event} canManage={canManage} />
      </TabsContent>
    </Tabs>
  );
}

// Overview tab showing summary and gaps
function EventOverviewTab({ event, summary, isLoading }: { event: NostrEvent; summary: EventCoordinationSummary | undefined; isLoading: boolean }) {
  if (isLoading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24 w-full" />)}
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <p className="text-muted-foreground">No coordination data yet</p>
          {import.meta.env.DEV && <DebugCoordinationDialog event={event} />}
        </div>
      </div>
    );
  }

  const gaps: string[] = [];

  // Calculate unfilled spots across all roles
  const unfilledSpots = summary.roles.items.reduce((sum, r) => {
    const spotsLeft = r.slots - r.filled;
    return sum + (spotsLeft > 0 ? spotsLeft : 0);
  }, 0);

  if (unfilledSpots > 0) {
    gaps.push(`${unfilledSpots} volunteer spot${unfilledSpots > 1 ? 's' : ''} unfilled`);
  }

  // Calculate unclaimed item quantities
  const unclaimedQty = summary.items.items.reduce((sum, i) => {
    const qtyLeft = i.quantity - i.claimed;
    return sum + (qtyLeft > 0 ? qtyLeft : 0);
  }, 0);

  if (unclaimedQty > 0) {
    gaps.push(`${unclaimedQty} item${unclaimedQty > 1 ? 's' : ''} still needed`);
  }

  if (summary.actions.pending > 0) {
    gaps.push(`${summary.actions.pending} task${summary.actions.pending > 1 ? 's' : ''} pending`);
  }
  if (summary.actions.blocked > 0) {
    gaps.push(`${summary.actions.blocked} task${summary.actions.blocked > 1 ? 's' : ''} blocked`);
  }

  return (
    <div className="space-y-6">
      {/* Header with Debug - development builds only */}
      {import.meta.env.DEV && <div className="flex items-center justify-end">
        <DebugCoordinationDialog event={event}>
          <Button variant="outline" size="sm">
            <Bug className="h-4 w-4 mr-2" />
            Debug
          </Button>
        </DebugCoordinationDialog>
      </div>}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-card border rounded-lg p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground mb-1">
            <Users className="h-4 w-4" />
            Roles
          </div>
          <div className="text-2xl font-bold">
            {summary.roles.items.reduce((sum, r) => sum + r.filled, 0)}/
            {summary.roles.items.reduce((sum, r) => sum + r.slots, 0)}
          </div>
          <div className="text-xs text-muted-foreground">
            spots filled ({summary.roles.filled} of {summary.roles.total} roles full)
          </div>
        </div>

        <div className="bg-card border rounded-lg p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground mb-1">
            <Package className="h-4 w-4" />
            Items
          </div>
          <div className="text-2xl font-bold">
            {summary.items.items.reduce((sum, i) => sum + i.claimed, 0)}/
            {summary.items.items.reduce((sum, i) => sum + i.quantity, 0)}
          </div>
          <div className="text-xs text-muted-foreground">
            items claimed ({summary.items.claimed} of {summary.items.total} complete)
          </div>
        </div>

        <div className="bg-card border rounded-lg p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground mb-1">
            <ListChecks className="h-4 w-4" />
            Tasks
          </div>
          <div className="text-2xl font-bold">{summary.actions.done}/{summary.actions.total}</div>
          <div className="text-xs text-muted-foreground">completed</div>
        </div>

        <div className="bg-card border rounded-lg p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground mb-1">
            <Trophy className="h-4 w-4" />
            Outcomes
          </div>
          <div className="text-2xl font-bold">{summary.outcomes.total}</div>
          <div className="text-xs text-muted-foreground">recorded</div>
        </div>
      </div>

      {/* Gaps Alert */}
      {gaps.length > 0 && (
        <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-lg p-4">
          <h3 className="font-semibold text-sm mb-2">⚠️ Needs Attention</h3>
          <ul className="list-disc list-inside space-y-1 text-sm text-muted-foreground">
            {gaps.map((gap, i) => (
              <li key={i}>{gap}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Event Description */}
      <div>
        <h3 className="font-semibold mb-2">About This Event</h3>
        <p className="text-sm text-muted-foreground whitespace-pre-wrap">{event.content}</p>
      </div>
    </div>
  );
}
