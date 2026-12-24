import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createHead, UnheadProvider } from '@unhead/react/client';
import { MemoryRouter } from 'react-router-dom';
import { NostrContext } from '@nostrify/react';
import { NostrLoginProvider } from '@nostrify/react/login';
import type { NPool } from '@nostrify/nostrify';
import { AppProvider } from '@/components/AppProvider';
import { NWCProvider } from '@/contexts/NWCContext';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/toaster';
import type { AppConfig } from '@/contexts/AppContext';
import type { FakeRelay } from './fakeRelay';

const defaultConfig: AppConfig = { theme: 'light', relayUrl: 'wss://relay.invalid' };

interface FakeRelayAppProps {
  children: React.ReactNode;
  relay: FakeRelay;
  /** localStorage key of the saved logins. Reuse it to remount with the same accounts. */
  storageKey: string;
  /** Pass one to keep the cache across remounts; by default each mount starts empty. */
  client?: QueryClient;
  route?: string;
  /** Leave the router out, for children that bring their own (the app's route table). */
  router?: boolean;
}

/**
 * The app's providers around a fake relay. The login provider, its reducer and every app
 * hook are the real ones; only relay I/O is replaced.
 */
export function FakeRelayApp({ children, relay, storageKey, client, route = '/', router = true }: FakeRelayAppProps) {
  const [head] = useState(() => createHead());
  const [queryClient] = useState(() => client ?? new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }));
  return (
    <UnheadProvider head={head}>
      <AppProvider storageKey={`${storageKey}:config`} defaultConfig={defaultConfig}>
        <QueryClientProvider client={queryClient}>
          <NostrLoginProvider storageKey={storageKey}>
            <NostrContext.Provider value={{ nostr: relay as unknown as NPool }}>
              <NWCProvider>
                <TooltipProvider>
                  <Toaster />
                  {router ? (
                    <MemoryRouter initialEntries={[route]}>
                      {children}
                    </MemoryRouter>
                  ) : children}
                </TooltipProvider>
              </NWCProvider>
            </NostrContext.Provider>
          </NostrLoginProvider>
        </QueryClientProvider>
      </AppProvider>
    </UnheadProvider>
  );
}
