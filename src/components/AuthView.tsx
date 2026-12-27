import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Mail, ShieldCheck } from 'lucide-react';
import type { RuntimeConfig, UserProfile } from '../types/caseleaf.ts';
import { apiFetch, setAuthToken } from '../lib/api.ts';

interface AuthViewProps {
  config: RuntimeConfig | null;
  onAuthenticated: (user: UserProfile, token: string) => void;
}

export function AuthView({ config, onAuthenticated }: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'lawyer' | 'student' | 'researcher'>('lawyer');
  const [barOrInstitution, setBarOrInstitution] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [crestFailed, setCrestFailed] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (mode === 'reset') {
        const res = await apiFetch<{ message: string }>('/api/auth/reset-request', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setNotice(res.message);
        return;
      }

      if (mode === 'register') {
        const res = await apiFetch<{
          token?: string;
          user?: UserProfile;
          confirmationRequired?: boolean;
          message?: string;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, fullName, role, barOrInstitution }),
        });
        if (res.confirmationRequired) {
          setNotice(res.message || 'Check your email to confirm your account.');
          setMode('login');
          return;
        }
        if (res.token && res.user) {
          setAuthToken(res.token);
          onAuthenticated(res.user, res.token);
        }
        return;
      }

      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete sign-in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full grid lg:grid-cols-12 bg-[#fafbf9] text-[#16201b]">
      {/* Left editorial law library panel */}
      <div className="hidden lg:flex lg:col-span-6 relative overflow-hidden bg-[#123524] flex-col justify-between p-10 items-stretch">
        {!heroImgFailed ? (
          <img
            src="/src/assets/images/legal_auth_editorial_1798292627067.jpg"
            alt="Quiet Indian law library interior with forest green shelves and reading lamp"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
        ) : null}
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#0d2419] via-[#123524]/70 to-[#0d2419]/40"
          aria-hidden="true"
        />

        <div className="relative z-10 flex items-center gap-3">
          {!crestFailed ? (
            <img
              src="/src/assets/images/caseleaf_crest_1798292628787.jpg"
              alt="Caseleaf AI emblem"
              referrerPolicy="no-referrer"
              onError={() => setCrestFailed(true)}
              className="w-9 h-9 rounded-md object-cover bg-white p-0.5"
            />
          ) : null}
          <span className="font-display text-2xl font-semibold tracking-tight text-white">
            Caseleaf AI
          </span>
        </div>

        <div className="relative z-10 max-w-lg space-y-5">
          <h1 className="font-display text-4xl font-semibold leading-tight text-white tracking-tight">
            Grounded legal research with every claim tied to the page.
          </h1>
          <p className="text-[#e4ebe6] text-base leading-relaxed">
            Built for Indian practitioners and law students. Keep matters strictly isolated, review noisy scans without guessing missing figures, and inspect exact quotes right inside the original PDF.
          </p>
          <div className="pt-4 border-t border-white/15 grid grid-cols-3 gap-4 text-xs text-[#dce5df]">
            <div>
              <div className="font-semibold text-[#e8dcc0]">Matter isolation</div>
              <div className="mt-1 opacity-85">Separate cases, files, and citations per account.</div>
            </div>
            <div>
              <div className="font-semibold text-[#e8dcc0]">Scan-aware reading</div>
              <div className="mt-1 opacity-85">Suppresses watermarks and flags blank prices.</div>
            </div>
            <div>
              <div className="font-semibold text-[#e8dcc0]">Verified quotes</div>
              <div className="mt-1 opacity-85">Checks passages on the server before citing.</div>
            </div>
          </div>
        </div>
      </div>

      {/* Right authentication form */}
      <div className="lg:col-span-6 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="lg:hidden flex items-center gap-2.5 mb-8">
            <span className="font-display text-2xl font-semibold text-[#123524]">Caseleaf AI</span>
          </div>

          <div className="mb-7">
            <h2 className="font-display text-3xl font-semibold text-[#123524] tracking-tight">
              {mode === 'login'
                ? 'Sign in to your chambers'
                : mode === 'register'
                ? 'Create your workspace'
                : 'Reset your password'}
            </h2>
            <p className="mt-2 text-sm text-[#48584f]">
              {mode === 'login'
                ? 'Open your private matters, indexed sources, and saved legal research.'
                : mode === 'register'
                ? 'Start with a private workspace for your cases, agreements, and study notes.'
                : 'Enter your registered email to receive a password reset link.'}
            </p>
          </div>

          {config && config.mode === 'local_sandbox' && (
            <div className="mb-5 rounded-lg border border-[#e8dcc0] bg-[#faf6ec] px-3.5 py-2.5 text-xs text-[#5d4a1e] flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#9f7f38]" />
              <div>
                <span className="font-semibold">Local preview mode active.</span> Accounts and files stay privately isolated in this preview environment until Supabase variables are connected.
              </div>
            </div>
          )}

          {/* Segmented mode selector */}
          <div className="flex items-center gap-1 p-1 bg-[#eef2ed] rounded-lg mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
                setNotice('');
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-white text-[#123524] shadow-sm'
                  : 'text-[#48584f] hover:text-[#123524]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
                setNotice('');
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-white text-[#123524] shadow-sm'
                  : 'text-[#48584f] hover:text-[#123524]'
              }`}
            >
              Register
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('reset');
                setError('');
                setNotice('');
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'reset'
                  ? 'bg-white text-[#123524] shadow-sm'
                  : 'text-[#48584f] hover:text-[#123524]'
              }`}
            >
              Reset
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#324139] mb-1.5" htmlFor="auth-name">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g., Advocate Priya Menon"
                    className="w-full rounded-lg border border-[#c8d2c9] bg-white px-3.5 py-2.5 text-sm text-[#16201b] placeholder:text-[#86948c] focus:border-[#164430] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#324139] mb-1.5" htmlFor="auth-role">
                      Profile
                    </label>
                    <select
                      id="auth-role"
                      value={role}
                      onChange={(e) => setRole(e.target.value as 'lawyer' | 'student' | 'researcher')}
                      className="w-full rounded-lg border border-[#c8d2c9] bg-white px-3 py-2.5 text-sm text-[#16201b] focus:border-[#164430] focus:outline-none"
                    >
                      <option value="lawyer">Lawyer / Advocate</option>
                      <option value="student">Law Student</option>
                      <option value="researcher">Legal Researcher</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#324139] mb-1.5" htmlFor="auth-inst">
                      Chambers / College
                    </label>
                    <input
                      id="auth-inst"
                      type="text"
                      value={barOrInstitution}
                      onChange={(e) => setBarOrInstitution(e.target.value)}
                      placeholder="Optional"
                      className="w-full rounded-lg border border-[#c8d2c9] bg-white px-3 py-2.5 text-sm text-[#16201b] placeholder:text-[#86948c] focus:border-[#164430] focus:outline-none"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-[#324139] mb-1.5" htmlFor="auth-email">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@chambers.in"
                className="w-full rounded-lg border border-[#c8d2c9] bg-white px-3.5 py-2.5 text-sm text-[#16201b] placeholder:text-[#86948c] focus:border-[#164430] focus:outline-none"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <label className="block text-xs font-medium text-[#324139] mb-1.5" htmlFor="auth-password">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter your password'}
                  className="w-full rounded-lg border border-[#c8d2c9] bg-white px-3.5 py-2.5 text-sm text-[#16201b] placeholder:text-[#86948c] focus:border-[#164430] focus:outline-none"
                />
              </div>
            )}

            {error && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                {error}
              </div>
            )}

            {notice && (
              <div className="rounded-lg border border-[#c7dccd] bg-[#f2f6f3] px-3.5 py-2.5 text-xs text-[#164430] flex items-start gap-2">
                {mode === 'reset' ? <Mail className="w-4 h-4 shrink-0 mt-0.5" /> : <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
                <span>{notice}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full mt-1 inline-flex items-center justify-center gap-2 rounded-lg bg-[#164430] hover:bg-[#123524] text-white px-4 py-2.5 text-sm font-medium transition-colors disabled:opacity-60"
            >
              <span>
                {loading
                  ? 'Please wait...'
                  : mode === 'login'
                  ? 'Sign In'
                  : mode === 'register'
                  ? 'Create Account'
                  : 'Send Reset Link'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <p className="mt-6 text-xs text-[#66756d] leading-relaxed">
            Caseleaf AI is a research workspace only. Always verify cited passages against signed originals and official law reporters before filing.
          </p>
        </div>
      </div>
    </div>
  );
}
