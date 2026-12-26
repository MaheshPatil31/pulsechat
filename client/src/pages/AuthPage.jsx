import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  AlertIcon,
  BrandMark,
  LockIcon,
  MailIcon,
  TimerIcon,
  UserIcon,
  UsersIcon,
} from '../components/Icons';

export default function AuthPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email, password);
      } else {
        await register(username, email, password);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell flex min-h-[100dvh] items-center justify-center px-4 py-10">
      <div className="auth-grid pointer-events-none absolute inset-0" aria-hidden="true" />

      <div className="relative z-10 w-full max-w-[420px]">
        <div className="rounded-[26px] border border-white/10 bg-[#0e121c]/85 p-7 shadow-[0_24px_80px_rgba(0,0,0,0.55)] backdrop-blur-2xl ring-1 ring-inset ring-white/[0.04] sm:p-8">
          {/* Brand */}
          <div className="mb-7 flex items-center gap-3.5">
            <BrandMark size="lg" />
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">PulseChat</h1>
              <p className="text-xs text-slate-400">Conversations that move with you</p>
            </div>
          </div>

          {/* Segmented mode switch */}
          <div className="mb-6 grid grid-cols-2 rounded-xl border border-white/[0.07] bg-white/[0.03] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                mode === 'login'
                  ? 'bg-white/[0.1] text-white shadow-sm ring-1 ring-inset ring-white/10'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                mode === 'register'
                  ? 'bg-white/[0.1] text-white shadow-sm ring-1 ring-inset ring-white/10'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Create Account
            </button>
          </div>

          <div>
            <p className="text-[22px] font-semibold tracking-tight text-white">
              {mode === 'login' ? 'Welcome back' : 'Join the conversation'}
            </p>
            <p className="mt-1 text-sm text-slate-400">
              {mode === 'login'
                ? 'Sign in to jump back into your rooms.'
                : 'Set up your profile and start chatting in seconds.'}
            </p>
          </div>

          {error && (
            <div className="animate-panel-in mt-4 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-rose-200">
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'register' && (
              <div>
                <label htmlFor="auth-username" className="block text-xs font-medium text-slate-300">
                  Username
                </label>
                <div className="relative mt-1.5">
                  <UserIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    id="auth-username"
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="alice_dev"
                    autoComplete="username"
                    className="w-full rounded-xl border border-white/10 bg-[#090b11]/80 py-2.5 pl-10 pr-3.5 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-indigo-400/80 focus:bg-[#090b11] focus:ring-4 focus:ring-indigo-500/15"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300">
                Email
              </label>
              <div className="relative mt-1.5">
                <MailIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alice@example.com"
                  autoComplete="email"
                  className="w-full rounded-xl border border-white/10 bg-[#090b11]/80 py-2.5 pl-10 pr-3.5 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-indigo-400/80 focus:bg-[#090b11] focus:ring-4 focus:ring-indigo-500/15"
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300">
                Password
              </label>
              <div className="relative mt-1.5">
                <LockIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  className="w-full rounded-xl border border-white/10 bg-[#090b11]/80 py-2.5 pl-10 pr-3.5 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-indigo-400/80 focus:bg-[#090b11] focus:ring-4 focus:ring-indigo-500/15"
                />
              </div>
              {mode === 'register' && (
                <p className="mt-1.5 text-[11px] text-slate-500">Minimum 6 characters</p>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-indigo-400 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-950/50 ring-1 ring-inset ring-white/15 transition hover:from-indigo-400 hover:to-cyan-400/90 active:scale-[0.99] disabled:opacity-60"
            >
              {submitting && (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              )}
              {submitting ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          <button
            type="button"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError('');
            }}
            className="mt-5 w-full text-center text-xs text-slate-400 transition hover:text-indigo-300"
          >
            {mode === 'login' ? (
              <>
                New here? <span className="font-semibold text-indigo-300">Create an account</span>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <span className="font-semibold text-indigo-300">Sign in</span>
              </>
            )}
          </button>
        </div>

        {/* Subtle feature pills */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.03] px-3 py-1">
            <UsersIcon className="h-3 w-3 text-indigo-400" />
            Live rooms &amp; DMs
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.03] px-3 py-1">
            <LockIcon className="h-3 w-3 text-cyan-400" />
            Private codes
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.03] px-3 py-1">
            <TimerIcon className="h-3 w-3 text-amber-400" />
            Temporary chats
          </span>
        </div>
      </div>
    </div>
  );
}
