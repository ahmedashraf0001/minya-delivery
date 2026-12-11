import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './shared/tokens/fonts.css';
import './shared/tokens/tokens.css';
import './shared/tokens/base.css';
import { AuthGate } from './features/auth/AuthGate';
import { createAuthService } from './features/auth/authService';
import { createServerApi } from './features/live/serverApi';
import { createApiClient } from './shared/api/apiClient';
import { readConfig } from './shared/config';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

const config = readConfig(import.meta.env);
const auth = createAuthService(config);
const api = createServerApi(createApiClient({ baseUrl: config.apiUrl, getAccessToken: auth.getAccessToken }));

createRoot(rootEl).render(
  <StrictMode>
    <AuthGate auth={auth} api={api} apiUrl={config.apiUrl} />
  </StrictMode>
);
