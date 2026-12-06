import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import './index.css';
import { clearLegacyAgentToken } from './api/client';

// Older builds kept the root-equivalent agent token in localStorage. Remove it on every page load, not
// only when the auth store refreshes, so a route that never signs in (a 404, say) cannot leave it behind.
clearLegacyAgentToken();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 1000 * 60 * 5,
    },
  },
});

const rootElement = document.getElementById('root');
if (!rootElement) {
  // A bare `!` here produced an opaque "Cannot read properties of null" if index.html ever changed.
  throw new Error('VPSGUI: #root element not found in index.html');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>
);

// public/service-worker.js shipped in the build but was never registered, so its offline shell
// never took effect. Register in production only: in dev it would serve a stale shell over Vite HMR.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/service-worker.js')
      .catch((err) => console.warn('Service worker registration failed:', err));
  });
}
