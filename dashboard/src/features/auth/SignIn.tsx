import { useEffect, useId, useState, type FormEvent } from 'react';
import { PrimaryButton } from '../../shared/ui/PrimaryButton';
import { AuthProblemError, normalizeEgyptianMobile, type AuthProblem, type AuthService } from './authService';
import './SignIn.css';

const CODE_LENGTH = 6;
const RESEND_AFTER_S = 60;

const PROBLEM_TEXT: Record<AuthProblem, string> = {
  bad_login: 'الإيميل أو الباسورد غلط. راجعهم وجرب تاني.',
  unconfirmed_email: 'الإيميل ده لسه ماتأكدش. افتح رسالة التأكيد اللي وصلتك عليه الأول.',
  bad_phone: 'الرقم مش مظبوط. اكتب رقم موبايل مصري من 11 رقم.',
  unknown_phone: 'الرقم ده مش متسجل عندنا.',
  bad_code: 'الكود غلط أو وقته خلص. راجعه، أو اطلب كود جديد.',
  too_many: 'محاولات كتير ورا بعض. استنى دقيقة وجرب تاني.',
  offline: 'مفيش اتصال بالإنترنت. راجع النت وجرب تاني.',
  unexpected: 'حصل عطل عندنا. جرب تاني بعد شوية.',
};

interface SignInProps {
  readonly auth: Pick<AuthService, 'signInWithPassword' | 'sendCode' | 'confirmCode'>;
}

export function SignIn({ auth }: SignInProps) {
  const [byPhone, setByPhone] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AuthProblem | null>(null);
  const [waitS, setWaitS] = useState(0);
  const fieldId = useId();
  const passwordId = useId();
  const problemId = useId();

  useEffect(() => {
    if (waitS <= 0) return;
    const timer = setTimeout(() => setWaitS((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [waitS]);

  const attempt = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (err) {
      setProblem(err instanceof AuthProblemError ? err.problem : 'unexpected');
    } finally {
      setBusy(false);
    }
  };

  const sendCode = (phone: string) =>
    attempt(async () => {
      await auth.sendCode(phone);
      setSentTo(phone);
      setCode('');
      setWaitS(RESEND_AFTER_S);
    });

  const choose = (phone: boolean) => {
    setByPhone(phone);
    setProblem(null);
  };

  const submitPassword = (e: FormEvent) => {
    e.preventDefault();
    if (email.trim() && password) void attempt(() => auth.signInWithPassword(email.trim(), password));
  };

  const submitPhone = (e: FormEvent) => {
    e.preventDefault();
    const phone = normalizeEgyptianMobile(phoneInput);
    if (phone) void sendCode(phone);
    else setProblem('bad_phone');
  };

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (sentTo && code.length === CODE_LENGTH) void attempt(() => auth.confirmCode(sentTo, code));
  };

  const problemLine = (
    <p id={problemId} className="sign-in__problem" role="alert" data-testid="sign-in-problem">
      {problem ? PROBLEM_TEXT[problem] : null}
    </p>
  );
  const described = problem ? { 'aria-invalid': true, 'aria-describedby': problemId } : {};

  return (
    <main className="sign-in">
      <div className="sign-in__panel">
        <p className="sign-in__brand">مشوار</p>
        {!byPhone ? (
          <form onSubmit={submitPassword} noValidate>
            <h1 className="sign-in__title">ادخل على لوحة الإدارة</h1>
            <label htmlFor={fieldId} className="sign-in__label">
              الإيميل
            </label>
            <input
              id={fieldId}
              className="sign-in__input"
              type="email"
              dir="ltr"
              autoComplete="username"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              data-testid="sign-in-email"
              {...described}
            />
            <label htmlFor={passwordId} className="sign-in__label">
              الباسورد
            </label>
            <input
              id={passwordId}
              className="sign-in__input"
              type="password"
              dir="ltr"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              data-testid="sign-in-password"
              {...described}
            />
            {problemLine}
            <PrimaryButton
              type="submit"
              disabled={busy || !email.trim() || !password}
              aria-busy={busy || undefined}
              data-testid="sign-in-submit"
            >
              {busy ? 'بندخّلك...' : 'ادخل'}
            </PrimaryButton>
            <div className="sign-in__more">
              <button type="button" disabled={busy} onClick={() => choose(true)} data-testid="sign-in-by-phone">
                ادخل برقم الموبايل
              </button>
            </div>
          </form>
        ) : sentTo === null ? (
          <form onSubmit={submitPhone} noValidate>
            <h1 className="sign-in__title">ادخل برقم موبايلك</h1>
            <label htmlFor={fieldId} className="sign-in__label">
              رقم الموبايل
            </label>
            <input
              id={fieldId}
              className="sign-in__input tabular-nums"
              type="tel"
              dir="ltr"
              autoComplete="tel"
              autoFocus
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              data-testid="sign-in-phone"
              {...described}
            />
            {problemLine}
            <PrimaryButton type="submit" disabled={busy} aria-busy={busy || undefined} data-testid="sign-in-send">
              {busy ? 'بنبعت الكود...' : 'ابعتلي الكود'}
            </PrimaryButton>
            <div className="sign-in__more">
              <button type="button" disabled={busy} onClick={() => choose(false)}>
                ادخل بالإيميل
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={submitCode} noValidate>
            <h1 className="sign-in__title">اكتب الكود اللي وصلك</h1>
            <p className="sign-in__sent">
              بعتناه في رسالة على <bdi dir="ltr">{sentTo}</bdi>
            </p>
            <label htmlFor={fieldId} className="sign-in__label">
              الكود
            </label>
            <input
              id={fieldId}
              className="sign-in__input sign-in__input--code tabular-nums"
              type="text"
              inputMode="numeric"
              dir="ltr"
              autoComplete="one-time-code"
              maxLength={CODE_LENGTH}
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              data-testid="sign-in-code"
              {...described}
            />
            {problemLine}
            <PrimaryButton
              type="submit"
              disabled={busy || code.length !== CODE_LENGTH}
              aria-busy={busy || undefined}
              data-testid="sign-in-confirm"
            >
              {busy ? 'بندخّلك...' : 'ادخل'}
            </PrimaryButton>
            <div className="sign-in__more">
              <button type="button" disabled={busy || waitS > 0} onClick={() => void sendCode(sentTo)}>
                {waitS > 0 ? `كود جديد بعد ${waitS} ث` : 'ابعت كود جديد'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setSentTo(null);
                  setProblem(null);
                }}
              >
                غيّر الرقم
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
