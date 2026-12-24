import { Link } from "react-router-dom";
import type { NostrEvent } from "@nostrify/nostrify";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useJoinTribe } from "@/hooks/useTribesActions";
import { useQueryClient } from '@tanstack/react-query';
import type { TribeCardRequestState } from "@/hooks/useTribes";
import { tribeIdOf, tribeMembers, tribeRoleLabel } from "@/lib/tribes";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Calendar, MapPin, Users, UserPlus, Loader2, Clock, RefreshCw, X } from "lucide-react";

interface TribeCardProps {
  tribe: NostrEvent;
  /** From the page's one batched useTribesCardStatuses read: never a guess while it loads or fails. */
  requestStatus: TribeCardRequestState;
  /** Read the statuses again, offered when the read failed. */
  onRetryStatus?: () => void;
}

export function TribeCard({ tribe, requestStatus, onRetryStatus }: TribeCardProps) {
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();
  const { joinTribe, isPending: isJoining, hasRequested } = useJoinTribe();

  const dTag = tribe.tags.find(([name]) => name === 'd')?.[1] || '';
  const tribeId = tribeIdOf(tribe);

  const nameTag = tribe.tags.find(([name]) => name === 'name')?.[1];
  const descriptionTag = tribe.tags.find(([name]) => name === 'description')?.[1];
  const imageTag = tribe.tags.find(([name]) => name === 'image')?.[1];
  const locationTag = tribe.tags.find(([name]) => name === 'location')?.[1];

  const tribeName = nameTag || dTag;

  // Computed from the definition: no extra query. The creator counts even without a `p` tag.
  const memberCount = tribeMembers(tribe).size;

  // Check if tribe is public/private and open/closed
  const isPublic = tribe.tags.some(([name]) => name === 'public');
  const isOpen = tribe.tags.some(([name]) => name === 'open');

  // The viewer's role, if any. A member is never offered Join, whatever old requests exist.
  const roleLabel = tribeRoleLabel(tribe, user?.pubkey);

  const hasBeenRejected = requestStatus === 'rejected';
  const hasExistingRequest = !hasBeenRejected && (requestStatus === 'pending' || hasRequested(tribe));
  const isChecking = requestStatus === 'checking';
  const statusUnknown = requestStatus === 'unknown' && !hasExistingRequest;

  // Seed the tribe page cache with the definition we already have, so it opens instantly.
  const prefetchTribe = () => {
    queryClient.setQueryData<NostrEvent | null>(['tribe', tribeId], current =>
      current && current.created_at >= tribe.created_at ? current : tribe);
  };

  const getJoinButtonContent = () => {
    if (isJoining) {
      return (
        <>
          <Loader2 className="h-3 w-3 mr-1 animate-spin" />
          Joining...
        </>
      );
    }

    if (hasBeenRejected) {
      return (
        <>
          <X className="h-3 w-3 mr-1" />
          Rejected
        </>
      );
    }

    if (hasExistingRequest) {
      return (
        <>
          <Clock className="h-3 w-3 mr-1" />
          Pending
        </>
      );
    }

    if (isChecking) {
      return (
        <>
          <Loader2 className="h-3 w-3 mr-1 animate-spin" />
          Checking…
        </>
      );
    }

    if (statusUnknown) {
      return (
        <>
          <RefreshCw className="h-3 w-3 mr-1" />
          Retry
        </>
      );
    }

    return (
      <>
        <UserPlus className="h-3 w-3 mr-1" />
        Join
      </>
    );
  };

  return (
    <Card className="hover:shadow-lg transition-shadow">
      <CardHeader className="pb-3">
        <div className="flex items-center space-x-3">
          <Avatar className="h-12 w-12">
            <AvatarImage src={imageTag} alt={tribeName} />
            <AvatarFallback>
              {tribeName.slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="flex-1 min-w-0">
            <h3 className="font-semibold truncate">{tribeName}</h3>
            <div className="flex items-center gap-2 mt-1">
              <Badge variant={isPublic ? "default" : "secondary"} className="text-xs">
                {isPublic ? "Listed" : "Unlisted"}
              </Badge>
              <Badge variant={isOpen ? "default" : "outline"} className="text-xs">
                {isOpen ? "Open" : "Closed"}
              </Badge>
              {roleLabel && (
                <Badge variant="secondary" className="text-xs">
                  {roleLabel}
                </Badge>
              )}
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {descriptionTag && (
          <p className="text-sm text-muted-foreground line-clamp-2">
            {descriptionTag}
          </p>
        )}

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1">
              <Users className="h-3 w-3" />
              <span>{memberCount} {memberCount === 1 ? 'member' : 'members'}</span>
            </div>
            {locationTag && (
              <div className="flex items-center gap-1">
                <MapPin className="h-3 w-3" />
                <span className="truncate max-w-20">{locationTag}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex gap-2">
          <Button
            asChild
            size="sm"
            variant="outline"
            className="flex-1"
            onMouseEnter={prefetchTribe}
            onFocus={prefetchTribe}
          >
            <Link to={`/tribe/${tribeId}`}>
              <Calendar className="h-3 w-3 mr-1" />
              View
            </Link>
          </Button>

          {user && !roleLabel && (
            <Button
              size="sm"
              onClick={() => (statusUnknown ? onRetryStatus?.() : joinTribe(tribe))}
              disabled={isJoining || isChecking || hasExistingRequest || hasBeenRejected}
              variant={hasExistingRequest ? "secondary" : hasBeenRejected ? "destructive" : statusUnknown ? "outline" : "default"}
              className="flex-1"
              title={statusUnknown ? "Could not check whether you already asked to join" : undefined}
            >
              {getJoinButtonContent()}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
