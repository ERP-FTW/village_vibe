import { useEffect, useState } from 'react';
import { useSeoMeta } from '@unhead/react';
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { usePublicTribes, useTribesCardStatuses } from "@/hooks/useTribes";
import { TribeCard } from "@/components/tribes/TribeCard";
import { CreateTribeDialog } from "@/components/tribes/CreateTribeDialog";
import LoginDialog from "@/components/auth/LoginDialog";
import SignupDialog from "@/components/auth/SignupDialog";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { RelaySelector } from "@/components/RelaySelector";
import { Button } from "@/components/ui/button";
import { Plus, RefreshCw, Users } from "lucide-react";

const TribesPage = () => {
  const { data: publicTribes, isLoading: publicTribesLoading, refetch: retryTribes, isFetching } = usePublicTribes();

  const { user } = useCurrentUser();
  const { statusOf, retry: retryStatuses } = useTribesCardStatuses(publicTribes ?? [], user?.pubkey);

  const [createOpen, setCreateOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [signupOpen, setSignupOpen] = useState(false);
  // A guest asked to create a tribe and is logging in (or signing up) first.
  const [createAfterLogin, setCreateAfterLogin] = useState(false);

  useSeoMeta({
    title: 'Browse Tribes - Village Vibe',
    description: 'Browse and discover public tribes and communities on Nostr.',
  });

  const startCreate = () => {
    if (user) {
      setCreateOpen(true);
    } else {
      setCreateAfterLogin(true);
      setLoginOpen(true);
    }
  };

  // Once the login and signup dialogs are both closed the intent is spent: the form opens
  // if that left the person logged in, and nothing happens if they backed out. Either way
  // it is cleared, so a later login elsewhere on the page does not open the form.
  useEffect(() => {
    if (!createAfterLogin || loginOpen || signupOpen) return;
    setCreateAfterLogin(false);
    if (user) setCreateOpen(true);
  }, [createAfterLogin, loginOpen, signupOpen, user]);

  const hasPublicTribes = publicTribes && publicTribes.length > 0;
  // A read that failed says nothing about what exists, so it is not shown as an empty list.
  const loadFailed = !publicTribesLoading && !publicTribes;

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Stays in place while the list loads, fails, is empty or is shown. */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2 text-center sm:text-left">
            <h1 className="text-4xl font-bold tracking-tight bg-gradient-to-r from-purple-600 to-pink-600 bg-clip-text text-transparent">
              🔍 Browse Tribes
            </h1>
            <p className="text-xl text-muted-foreground flex items-center justify-center gap-2 sm:justify-start">
              <Users className="h-5 w-5 shrink-0" />
              {publicTribes ? `Discover ${publicTribes.length} public communities` : 'Discover public communities'}
            </p>
          </div>
          <Button onClick={startCreate} className="w-full sm:w-auto">
            <Plus className="h-4 w-4 mr-2" />
            Create a Tribe
          </Button>
        </header>

        {publicTribesLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" aria-busy="true" aria-label="Loading tribes">
            {Array.from({ length: 6 }).map((_, i) => (
              <Card key={i}>
                <CardContent className="p-6">
                  <div className="flex items-center space-x-3 mb-4">
                    <Skeleton className="h-12 w-12 rounded-full" />
                    <div className="space-y-2">
                      <Skeleton className="h-4 w-24" />
                      <Skeleton className="h-3 w-16" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-3/4" />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : hasPublicTribes ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {publicTribes.map((tribe) => (
              <TribeCard key={tribe.id} tribe={tribe} requestStatus={statusOf(tribe)} onRetryStatus={retryStatuses} />
            ))}
          </div>
        ) : (
          <Card className="border-dashed">
            <CardContent className="py-12 px-8 text-center">
              <div className="max-w-sm mx-auto space-y-6">
                <div className="text-4xl">🔍</div>
                <div className="space-y-2">
                  <h3 className="text-lg font-semibold">{loadFailed ? 'Could not load public tribes' : 'No public tribes found'}</h3>
                  <p className="text-muted-foreground">
                    {loadFailed
                      ? 'The relay did not answer. Try again, or switch to a different relay.'
                      : 'Try switching to a different relay to discover more communities'}
                  </p>
                </div>
                {loadFailed && (
                  <Button variant="outline" onClick={() => retryTribes()} disabled={isFetching}>
                    <RefreshCw className={`h-4 w-4 mr-2 ${isFetching ? 'animate-spin' : ''}`} />
                    Retry
                  </Button>
                )}
                <RelaySelector className="w-full" />
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <CreateTribeDialog open={createOpen} onOpenChange={setCreateOpen} />
      <LoginDialog
        isOpen={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLogin={() => setLoginOpen(false)}
        onSignup={() => setSignupOpen(true)}
      />
      <SignupDialog isOpen={signupOpen} onClose={() => setSignupOpen(false)} />
    </div>
  );
};

export default TribesPage;
