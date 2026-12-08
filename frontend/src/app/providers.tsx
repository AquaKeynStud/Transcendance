import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { FeedbackProvider } from '@/design-system/feedback';
import { RealtimeProvider } from '@/features/realtime/RealtimeProvider';

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
        },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <RealtimeProvider>{children}</RealtimeProvider>
      </FeedbackProvider>
    </QueryClientProvider>
  );
}
