import { useMemo, useRef, useState } from "react";
import type { NostrEvent } from "@nostrify/nostrify";
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useNostrPublish } from "@/hooks/useNostrPublish";
import { useUpdateTribe } from "@/hooks/useTribesActions";
import { useAuthor } from "@/hooks/useAuthor";
import {
  JOIN_REJECTION_KIND, JOIN_REQUEST_KIND, dedupeMemberTags, isTribeCreator, isTribeModerator, joinRequestQueue,
  tribeMembers, tribeRoleOf, withMemberRole, type RejectedApplicant,
} from "@/lib/tribes";
import { shortNpub } from "@/lib/npub";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/useToast";
import { genUserName } from "@/lib/genUserName";
import { generateTribeServicesQR, generateTribeServicesPoster, downloadQRCode, downloadSVGPoster } from "@/lib/qrGenerator";
import { AdminServicesPanel } from "../services/AdminServicesPanel";
import { VillageAssociationDialog } from "./VillageAssociationDialog";
import { Settings, UserCheck, UserX, Users, Loader2, QrCode, Download, MapPin, RefreshCw } from "lucide-react";

interface TribeAdminPanelProps {
  tribe: NostrEvent;
  tribeId: string;
}

interface JoinRequestCardProps {
  request: NostrEvent;
  onApprove: (request: NostrEvent) => void;
  onReject: (request: NostrEvent) => void;
  isProcessing: boolean;
  canApprove: boolean;
}

/** The name a person publishes. Names are not unique, so it is always shown with their key. */
function useApplicantName(pubkey: string) {
  const author = useAuthor(pubkey);
  const metadata = author.data?.metadata;
  return { metadata, displayName: metadata?.name || metadata?.display_name || genUserName(pubkey) };
}

function ApplicantIdentity({ pubkey }: { pubkey: string }) {
  const { displayName } = useApplicantName(pubkey);
  return (
    <span className="font-medium text-foreground">
      {displayName} <span className="font-mono text-xs font-normal">({shortNpub(pubkey)})</span>
    </span>
  );
}

function JoinRequestCard({ request, onApprove, onReject, isProcessing, canApprove }: JoinRequestCardProps) {
  const { metadata, displayName } = useApplicantName(request.pubkey);

  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar className="h-10 w-10">
              <AvatarImage src={metadata?.picture} alt={displayName} />
              <AvatarFallback>
                {displayName.slice(0, 2).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <h4 className="font-medium truncate">{displayName}</h4>
              <p className="font-mono text-xs text-muted-foreground">{shortNpub(request.pubkey)}</p>
              <p className="text-sm text-muted-foreground">
                {new Date(request.created_at * 1000).toLocaleDateString()}
              </p>
              {request.content && (
                <p className="text-sm text-muted-foreground mt-1 break-words">
                  "{request.content}"
                </p>
              )}
            </div>
          </div>
          <div className="flex gap-2">
            {canApprove && (
              <Button
                size="sm"
                onClick={() => onApprove(request)}
                disabled={isProcessing}
                aria-label={`Approve ${displayName}`}
              >
                {isProcessing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UserCheck className="h-4 w-4" />
                )}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => onReject(request)}
              disabled={isProcessing}
              aria-label={`Reject ${displayName}`}
            >
              <UserX className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

interface RejectedApplicantCardProps {
  applicant: RejectedApplicant;
  onApprove: (applicant: RejectedApplicant) => void;
  isProcessing: boolean;
}

function RejectedApplicantCard({ applicant, onApprove, isProcessing }: RejectedApplicantCardProps) {
  const { metadata, displayName } = useApplicantName(applicant.pubkey);

  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar className="h-10 w-10">
              <AvatarImage src={metadata?.picture} alt={displayName} />
              <AvatarFallback>
                {displayName.slice(0, 2).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <h4 className="font-medium truncate">{displayName}</h4>
              <p className="font-mono text-xs text-muted-foreground">{shortNpub(applicant.pubkey)}</p>
              <p className="text-sm text-muted-foreground">
                Rejected {new Date(applicant.rejection.created_at * 1000).toLocaleDateString()}
              </p>
              {applicant.request ? (
                applicant.request.content && (
                  <p className="text-sm text-muted-foreground mt-1 break-words">
                    "{applicant.request.content}"
                  </p>
                )
              ) : (
                <p className="text-sm text-muted-foreground mt-1">
                  The original request is no longer available from the relays. You can still approve this key.
                </p>
              )}
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onApprove(applicant)}
            disabled={isProcessing}
            aria-label={`Approve ${displayName} after rejection`}
          >
            <UserCheck className="h-4 w-4 mr-2" />
            Approve
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function TribeAdminPanel({ tribe, tribeId }: TribeAdminPanelProps) {
  const { user } = useCurrentUser();
  const { nostr } = useNostr();
  const { mutateAsync: createEvent, isPending: isRejecting } = useNostrPublish();
  const { mutateAsync: updateTribe, isPending: isUpdating } = useUpdateTribe();
  const isProcessing = isRejecting || isUpdating;
  const { toast } = useToast();

  const [processingRequest, setProcessingRequest] = useState<string | null>(null);
  const [isCleaningDuplicates, setIsCleaningDuplicates] = useState(false);
  const [isGeneratingQR, setIsGeneratingQR] = useState(false);
  // The request or rejected applicant a confirmation is open for. Nothing is published
  // until that confirmation is accepted.
  const [rejecting, setRejecting] = useState<NostrEvent | null>(null);
  const [approvingRejected, setApprovingRejected] = useState<RejectedApplicant | null>(null);
  // Set at once on confirm, so a second tap cannot publish a second event.
  const confirmInFlight = useRef(false);

  // Only the creator's key can change the tribe definition (approve, clean up members).
  // Moderators can review and reject requests.
  const isCreator = isTribeCreator(tribe, user?.pubkey);
  const isModerator = isTribeModerator(tribe, user?.pubkey);
  const tribeName = tribe.tags.find(([name]) => name === 'name')?.[1]
    || tribe.tags.find(([name]) => name === 'd')?.[1]
    || 'this tribe';

  // One request for the tribe's join requests and their rejections
  const { data: requestEvents, isLoading: requestsLoading, isError: requestsFailed, isFetching: requestsFetching, refetch } = useQuery({
    queryKey: ['join-requests', tribeId],
    queryFn: (c) => nostr.query([
      { kinds: [JOIN_REQUEST_KIND], '#h': [tribeId], limit: 100 }, // Join request (NIP-29)
      { kinds: [JOIN_REJECTION_KIND], '#h': [tribeId], limit: 100 }, // Join rejection (custom kind)
    ], { signal: c.signal }),
    enabled: isModerator,
  });

  // Sorted against the definition as it is now: members are in neither list, and only
  // rejections signed by a current moderator count.
  const queue = useMemo(
    () => (requestEvents ? joinRequestQueue(tribe, requestEvents, user?.pubkey) : undefined),
    [tribe, requestEvents, user?.pubkey],
  );
  const joinRequests = queue?.pending;
  const rejectedApplicants = isCreator ? queue?.rejected ?? [] : [];

  const addMember = (pubkey: string) => updateTribe({
    tribe,
    // Keeps every other tag, and any higher role the person already holds.
    update: latest => ({ tags: withMemberRole(latest.tags, pubkey, tribeMembers(latest).get(pubkey) ?? 'member') }),
  });

  const handleApprove = async (request: NostrEvent) => {
    setProcessingRequest(request.id);

    try {
      // Check if user is already a member
      if (tribeRoleOf(tribe, request.pubkey)) {
        toast({
          title: "Already a Member",
          description: "This user is already a member of the tribe",
          variant: "destructive",
        });
        refetch();
        return;
      }

      await addMember(request.pubkey);
      await refetch();

      toast({
        title: "✅ Member Approved!",
        description: "User has been added to the tribe",
      });

    } catch (error) {
      console.error('Error approving member:', error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to approve member",
        variant: "destructive",
      });
    } finally {
      setProcessingRequest(null);
    }
  };

  // Publishes the rejection the open confirmation is for: once, and only for a moderator.
  const confirmReject = async () => {
    const request = rejecting;
    if (!request || confirmInFlight.current) return;
    if (!user || !isTribeModerator(tribe, user.pubkey)) {
      toast({
        title: "Not allowed",
        description: "Only this tribe's moderators can reject join requests",
        variant: "destructive",
      });
      setRejecting(null);
      return;
    }
    confirmInFlight.current = true;
    setProcessingRequest(request.id);

    try {
      // Create a rejection event to track rejected users
      await createEvent({
        kind: JOIN_REJECTION_KIND, // Join rejection (custom kind)
        content: `Join request rejected for tribe ${tribeId}`,
        tags: [
          ['h', tribeId], // Group identifier
          ['p', request.pubkey], // Rejected user
          ['e', request.id], // Original request event
        ],
      });

      setRejecting(null);
      toast({
        title: "❌ Request Rejected",
        description: isCreator
          ? "The request moved to Rejected requests, where you can still approve it"
          : "The tribe creator can still approve it later",
      });
      await refetch();

    } catch (error) {
      // The confirmation stays open, so the rejection can be tried again or cancelled.
      console.error('Error rejecting member:', error);
      toast({
        title: "Error",
        description: "Failed to reject request",
        variant: "destructive",
      });
    } finally {
      confirmInFlight.current = false;
      setProcessingRequest(null);
    }
  };

  // Grants membership to someone who was rejected earlier. The rejection stays on the
  // relays as history; membership in the definition outranks it everywhere.
  const confirmApproveRejected = async () => {
    const applicant = approvingRejected;
    if (!applicant || confirmInFlight.current) return;
    confirmInFlight.current = true;
    setProcessingRequest(applicant.rejection.id);

    try {
      await addMember(applicant.pubkey);
      setApprovingRejected(null);
      toast({
        title: "✅ Member Approved!",
        description: "User has been added to the tribe",
      });
      await refetch();

    } catch (error) {
      console.error('Error approving member:', error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to approve member",
        variant: "destructive",
      });
    } finally {
      confirmInFlight.current = false;
      setProcessingRequest(null);
    }
  };

  const cleanDuplicateMembers = async () => {
    setIsCleaningDuplicates(true);

    try {
      const originalMemberCount = tribe.tags.filter(([name]) => name === 'p').length;
      const cleanedMemberCount = dedupeMemberTags(tribe.tags).filter(([name]) => name === 'p').length;

      if (originalMemberCount === cleanedMemberCount) {
        toast({
          title: "No Duplicates Found",
          description: "This tribe doesn't have any duplicate members",
        });
        return;
      }

      await updateTribe({ tribe, update: latest => ({ tags: dedupeMemberTags(latest.tags) }) });

      toast({
        title: "✅ Duplicates Cleaned!",
        description: `Removed ${originalMemberCount - cleanedMemberCount} duplicate member entries`,
      });

    } catch (error) {
      console.error('Error cleaning duplicates:', error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to clean duplicate members",
        variant: "destructive",
      });
    } finally {
      setIsCleaningDuplicates(false);
    }
  };

  const handleGenerateQR = async () => {
    setIsGeneratingQR(true);
    try {
      const tribeName = tribe.tags.find(([name]) => name === 'name')?.[1] ||
                       tribe.tags.find(([name]) => name === 'd')?.[1] ||
                       'Tribe';

      const qrDataUrl = await generateTribeServicesQR(tribeId);
      downloadQRCode(qrDataUrl, `${tribeName}-services-qr.png`);

      toast({
        title: "QR Code Generated",
        description: "Services QR code has been downloaded",
      });
    } catch {
      toast({
        title: "Error",
        description: "Failed to generate QR code",
        variant: "destructive",
      });
    } finally {
      setIsGeneratingQR(false);
    }
  };

  const handleGeneratePoster = async () => {
    setIsGeneratingQR(true);
    try {
      const tribeName = tribe.tags.find(([name]) => name === 'name')?.[1] ||
                       tribe.tags.find(([name]) => name === 'd')?.[1] ||
                       'Tribe';

      const poster = await generateTribeServicesPoster(tribeId, tribeName);
      downloadSVGPoster(poster, `${tribeName}-services-poster.svg`);

      toast({
        title: "Poster Generated",
        description: "Services poster has been downloaded",
      });
    } catch {
      toast({
        title: "Error",
        description: "Failed to generate poster",
        variant: "destructive",
      });
    } finally {
      setIsGeneratingQR(false);
    }
  };

  if (!isModerator) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Settings className="h-5 w-5" />
          Tribe Administration
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="requests">
          <TabsList className="grid h-auto w-full grid-cols-2 sm:grid-cols-4">
            <TabsTrigger value="requests" className="flex items-center gap-2">
              <Users className="h-4 w-4" />
              Requests
              {joinRequests && joinRequests.length > 0 && (
                <Badge variant="secondary" className="ml-1">
                  {joinRequests.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="moderate-services" className="flex items-center gap-2">
              <Settings className="h-4 w-4" />
              Services
            </TabsTrigger>
            <TabsTrigger value="services-qr" className="flex items-center gap-2">
              <QrCode className="h-4 w-4" />
              QR Codes
            </TabsTrigger>
            <TabsTrigger value="settings" className="flex items-center gap-2">
              <Settings className="h-4 w-4" />
              Settings
            </TabsTrigger>
          </TabsList>

          <TabsContent value="requests" className="space-y-4">
            {requestsLoading ? (
              <div className="space-y-4" aria-busy="true" aria-label="Loading join requests">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Card key={i}>
                    <CardContent className="p-4">
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 bg-muted rounded-full animate-pulse" />
                        <div className="space-y-2">
                          <div className="h-4 w-24 bg-muted rounded animate-pulse" />
                          <div className="h-3 w-16 bg-muted rounded animate-pulse" />
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : !joinRequests || requestsFailed ? (
              <div className="text-center py-8" role="alert">
                <h3 className="font-semibold mb-1">Could not load join requests</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  The relay did not answer, so there may be requests waiting.
                </p>
                <Button variant="outline" size="sm" onClick={() => refetch()} disabled={requestsFetching}>
                  <RefreshCw className={`h-4 w-4 mr-2 ${requestsFetching ? 'animate-spin' : ''}`} />
                  Retry
                </Button>
              </div>
            ) : (
              <>
                {joinRequests.length > 0 ? (
                  <div className="space-y-4">
                    {!isCreator && (
                      <p className="text-sm text-muted-foreground">
                        Only the tribe creator can approve members. Moderators can reject requests.
                      </p>
                    )}
                    {joinRequests.map((request) => (
                      <JoinRequestCard
                        key={request.id}
                        request={request}
                        onApprove={handleApprove}
                        onReject={setRejecting}
                        isProcessing={processingRequest === request.id || isProcessing}
                        canApprove={isCreator}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8">
                    <Users className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
                    <h3 className="font-semibold mb-1">No pending requests</h3>
                    <p className="text-sm text-muted-foreground">
                      Join requests will appear here for approval
                    </p>
                  </div>
                )}

                {rejectedApplicants.length > 0 && (
                  <section aria-labelledby="rejected-requests-heading" className="space-y-3 border-t pt-4">
                    <div>
                      <h3 id="rejected-requests-heading" className="font-semibold">Rejected requests</h3>
                      <p className="text-sm text-muted-foreground">
                        Approving adds the person as a member. The earlier rejection stays in the record.
                      </p>
                    </div>
                    {rejectedApplicants.map((applicant) => (
                      <RejectedApplicantCard
                        key={applicant.pubkey}
                        applicant={applicant}
                        onApprove={setApprovingRejected}
                        isProcessing={processingRequest === applicant.rejection.id || isProcessing}
                      />
                    ))}
                  </section>
                )}
              </>
            )}

            <AlertDialog open={!!rejecting} onOpenChange={(open) => { if (!open && !confirmInFlight.current) setRejecting(null); }}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Reject this join request?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {rejecting && <ApplicantIdentity pubkey={rejecting.pubkey} />} asked to join{' '}
                    <span className="font-medium text-foreground">{tribeName}</span>. Rejecting publishes a
                    rejection they will see. The tribe creator can still approve them later.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={isProcessing}>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    disabled={isProcessing}
                    onClick={(event) => {
                      // Stay open until the relay acknowledges, so a failure can be retried.
                      event.preventDefault();
                      void confirmReject();
                    }}
                  >
                    {isProcessing && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    Reject
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={!!approvingRejected} onOpenChange={(open) => { if (!open && !confirmInFlight.current) setApprovingRejected(null); }}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Approve this person after all?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {approvingRejected && <ApplicantIdentity pubkey={approvingRejected.pubkey} />} was rejected
                    earlier. Approving adds them to{' '}
                    <span className="font-medium text-foreground">{tribeName}</span> as a member.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={isProcessing}>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    disabled={isProcessing}
                    onClick={(event) => {
                      event.preventDefault();
                      void confirmApproveRejected();
                    }}
                  >
                    {isProcessing && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    Approve
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </TabsContent>

          <TabsContent value="moderate-services">
            <AdminServicesPanel tribeId={tribeId} />
          </TabsContent>

          <TabsContent value="services-qr" className="space-y-6">
            <div className="space-y-4">
              <div>
                <h3 className="text-lg font-semibold mb-2">Services QR Codes</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  Generate QR codes and posters to promote your tribe's services
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Button
                    onClick={handleGenerateQR}
                    disabled={isGeneratingQR}
                    variant="outline"
                    className="h-auto p-4 flex flex-col items-center gap-2"
                  >
                    {isGeneratingQR ? (
                      <Loader2 className="h-6 w-6 animate-spin" />
                    ) : (
                      <QrCode className="h-6 w-6" />
                    )}
                    <div className="text-center">
                      <div className="font-medium">QR Code</div>
                      <div className="text-xs text-muted-foreground">
                        Download PNG for digital use
                      </div>
                    </div>
                  </Button>

                  <Button
                    onClick={handleGeneratePoster}
                    disabled={isGeneratingQR}
                    variant="outline"
                    className="h-auto p-4 flex flex-col items-center gap-2"
                  >
                    {isGeneratingQR ? (
                      <Loader2 className="h-6 w-6 animate-spin" />
                    ) : (
                      <Download className="h-6 w-6" />
                    )}
                    <div className="text-center">
                      <div className="font-medium">Poster</div>
                      <div className="text-xs text-muted-foreground">
                        Download SVG for printing
                      </div>
                    </div>
                  </Button>
                </div>
              </div>

              <div className="p-4 bg-muted rounded-lg">
                <h4 className="font-medium mb-2">How to use:</h4>
                <ul className="text-sm text-muted-foreground space-y-1">
                  <li>• QR Code: Share digitally or print for local posting</li>
                  <li>• Poster: Print and display in community spaces</li>
                  <li>• Both link directly to your tribe's Services tab</li>
                  <li>• Helps neighbors discover and offer local services</li>
                </ul>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="settings" className="space-y-6">
            <div className="space-y-6">
              {!isCreator && (
                <p className="text-sm text-muted-foreground">
                  Only the tribe creator can change villages and membership, because the tribe
                  definition is signed with their key.
                </p>
              )}
              <div>
                <h3 className="text-lg font-semibold mb-2">Village Associations</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  Associate this tribe with villages to make content discoverable in village feeds
                </p>

                <VillageAssociationDialog tribe={tribe}>
                  <Button variant="outline" disabled={!isCreator}>
                    <MapPin className="h-4 w-4 mr-2" />
                    Manage Villages
                  </Button>
                </VillageAssociationDialog>
              </div>

              <div>
                <h3 className="text-lg font-semibold mb-2">Member Management</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  Clean up duplicate member entries
                </p>

                <Button
                  onClick={cleanDuplicateMembers}
                  disabled={isCleaningDuplicates || !isCreator}
                  variant="outline"
                >
                  {isCleaningDuplicates ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Users className="h-4 w-4 mr-2" />
                  )}
                  Clean Duplicate Members
                </Button>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}