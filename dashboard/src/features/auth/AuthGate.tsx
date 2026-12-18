import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiError } from '../../shared/api/apiClient';
import { PrimaryButton } from '../../shared/ui/PrimaryButton';
import { AppFrame } from '../../layout/AppFrame';
import type { SectionsApi } from '../sections/sectionsApi';
import type { ServerApi } from '../live/serverApi';
import type { AuthService } from './authService';
import { SignIn } from './SignIn';

interface AuthGateProps {
  readonly auth: AuthService;
  readonly api: ServerApi;
  readonly sections: SectionsApi;
  readonly apiUrl: string;
}

type RoleCheck = 'checking' | 'admin' | 'failed';

function Message({ title, text, action, onAction }: Record<'title' | 'text' | 'action', string> & { onAction: () => void }) {
  return (
    <main className="sign-in" data-testid="gate-message">
      <div className="sign-in__panel">
        <h1 className="sign-in__title">{title}</h1>
        <p className="sign-in__problem">{text}</p>
        <PrimaryButton onClick={onAction}>{action}</PrimaryButton>
      </div>
    </main>
  );
}

/** Everything of one signed-in admin. It is rebuilt for another user, so nothing carries over. */
function AdminOnly({ auth, api, sections, apiUrl, onRejected }: AuthGateProps & { readonly onRejected: () => void }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } } })
  );
  const [check, setCheck] = useState<RoleCheck>('checking');
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let left = false;
    api
      .getMe()
      .then((me) => {
        if (left) return;
        if (me.role === 'admin') setCheck('admin');
        else {
          onRejected();
          void auth.signOut();
        }
      })
      .catch((err: unknown) => {
        if (left) return;
        if (err instanceof ApiError && err.status === 401) void auth.signOut();
        else setCheck('failed');
      });
    return () => {
      left = true;
    };
  }, [api, auth, onRejected, tries]);

  if (check === 'failed') {
    return (
      <Message
        title="معرفناش نوصل للسيرفر"
        text="راجع النت وجرب تاني."
        action="حاول تاني"
        onAction={() => {
          setCheck('checking');
          setTries((n) => n + 1);
        }}
      />
    );
  }
  if (check === 'checking') return <main className="sign-in" aria-busy="true" />;
  return (
    <QueryClientProvider client={queryClient}>
      <AppFrame api={api} sections={sections} apiUrl={apiUrl} onSignOut={() => void auth.signOut()} />
    </QueryClientProvider>
  );
}

export function AuthGate(props: AuthGateProps) {
  const { auth } = props;
  /** undefined until the saved session was read. */
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [rejected, setRejected] = useState(false);
  const [onRejected] = useState(() => () => setRejected(true));

  useEffect(() => auth.onUser(setUserId), [auth]);

  if (rejected) {
    return (
      <Message
        title="الحساب ده مش حساب إدارة"
        text="الشاشة دي للإدارة بس. خرّجناك من الحساب."
        action="ادخل بحساب تاني"
        onAction={() => setRejected(false)}
      />
    );
  }
  if (userId === undefined) return <main className="sign-in" aria-busy="true" />;
  if (userId === null) return <SignIn auth={auth} />;
  return <AdminOnly key={userId} {...props} onRejected={onRejected} />;
}
