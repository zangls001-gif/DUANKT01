import { useEffect, useState, type ReactNode } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';

interface WebAccessGateProps {
  token: string;
  children: ReactNode;
}

export function WebAccessGate({ token, children }: WebAccessGateProps) {
  const [status, setStatus] = useState<'checking' | 'passcode_required' | 'unlocked' | 'denied'>(
    'checking',
  );
  const [label, setLabel] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [passcode, setPasscode] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    setStatus('checking');
    setErrorMsg(null);
    setUnlockError(null);

    const sessionKey = `pkh_web_unlock_${token}`;
    const cachedPasscode =
      typeof window !== 'undefined' ? window.sessionStorage.getItem(sessionKey) : null;

    const checkPromise = cachedPasscode
      ? api.unlockWebAccess(token, cachedPasscode)
      : api.verifyWebAccess(token);

    checkPromise
      .then((res) => {
        if (!active) return;
        setLabel(res.label);
        if (res.status === 'passcode_required') {
          setStatus('passcode_required');
        } else {
          setStatus('unlocked');
        }
      })
      .catch((err) => {
        if (!active) return;
        if (cachedPasscode && typeof window !== 'undefined') {
          window.sessionStorage.removeItem(sessionKey);
        }
        setErrorMsg(
          err instanceof Error ? err.message : 'Liên kết truy cập web không hợp lệ hoặc đã bị khóa.',
        );
        setStatus('denied');
      });

    return () => {
      active = false;
    };
  }, [token]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || submitting) return;
    setSubmitting(true);
    setUnlockError(null);
    try {
      const res = await api.unlockWebAccess(token, passcode.trim());
      if (res.status === 'ok') {
        if (typeof window !== 'undefined') {
          window.sessionStorage.setItem(`pkh_web_unlock_${token}`, passcode.trim());
        }
        setLabel(res.label);
        setStatus('unlocked');
      }
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Mật mã không chính xác.');
    } finally {
      setSubmitting(false);
    }
  };

  if (status === 'unlocked') {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {status === 'checking' && (
          <div className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
            Đang kiểm tra liên kết truy cập web...
          </div>
        )}

        {status === 'denied' && (
          <div className="text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
              <Lock className="h-5 w-5" />
            </div>
            <h1 className="mt-4 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Không thể mở trang web
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{errorMsg}</p>
          </div>
        )}

        {status === 'passcode_required' && (
          <div>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h1 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  {label || 'Liên kết chia sẻ riêng'}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Nhập mật mã để vào ứng dụng web
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleUnlock(e)} className="mt-5 space-y-3">
              <input
                type="password"
                autoFocus
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Nhập mật mã truy cập..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-500 dark:focus:bg-slate-900"
              />
              {unlockError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">{unlockError}</p>
              )}
              <button
                type="submit"
                disabled={submitting || !passcode.trim()}
                className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {submitting ? 'Đang xác nhận...' : 'Mở trang web'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
