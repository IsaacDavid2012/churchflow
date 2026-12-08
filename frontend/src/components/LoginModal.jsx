import React, { useState } from 'react';
import { api, setAccessToken } from '../api';

export default function LoginModal({ onLoginSuccess }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleLogin(e, customUser, customPass) {
    if (e) e.preventDefault();
    const u = customUser || username;
    const p = customPass || password;

    if (!u || !p) {
      setError('Enter your username and password to continue.');
      return;
    }

    setError('');
    setLoading(true);

    try {
      const data = await api.login(u.trim(), p.trim());
      setAccessToken(data.token);
      localStorage.setItem('servesync_user', JSON.stringify(data.user));
      onLoginSuccess(data.user);
    } catch (err) {
      setError(err.message || 'Sign in failed. Check your credentials.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-zinc-50 text-zinc-950 select-none">
      {/* Left Architectural Brand Column (Web Desktop) */}
      <div className="hidden lg:flex lg:col-span-5 bg-zinc-950 text-white p-12 flex-col justify-between border-r border-zinc-800">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-white p-1 flex items-center justify-center">
            <img
              src="/churchflow-logo.png"
              alt="ChurchFlow"
              className="w-full h-full object-contain"
              onError={(e) => {
                e.target.style.display = 'none';
              }}
            />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">ChurchFlow</div>
            <div className="text-xs text-zinc-400">Jesus My Rock Church</div>
          </div>
        </div>

        <div className="max-w-md space-y-4">
          <h1 className="text-3xl font-semibold tracking-tight leading-snug text-white">
            Service planning, team scheduling, and stage chord charts in one workspace.
          </h1>
          <p className="text-sm text-zinc-400 leading-relaxed">
            Coordinate Sunday services, manage ministry rosters, and transpose SongBook Pro charts in real time.
          </p>
        </div>

        <div className="text-xs text-zinc-500">
          Jesus My Rock Church · Creative Clicks Studios
        </div>
      </div>

      {/* Right Sign-In Form Column */}
      <div className="lg:col-span-7 flex flex-col items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-sm bg-white border border-zinc-200 rounded-xl p-7 shadow-2xs">
          <div className="mb-6">
            <div className="lg:hidden w-12 h-12 rounded-lg bg-white border border-zinc-200 p-1.5 mb-4 flex items-center justify-center">
              <img
                src="/churchflow-logo.png"
                alt="ChurchFlow"
                className="w-full h-full object-contain"
              />
            </div>
            <h2 className="text-xl font-bold tracking-tight text-zinc-950">
              Sign in to ChurchFlow
            </h2>
            <p className="text-xs text-zinc-500 mt-1">
              Enter your member username or first name below.
            </p>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                Username or first name
              </label>
              <input
                type="text"
                required
                autoCapitalize="none"
                autoCorrect="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. danielraj"
                className="w-full px-3.5 py-2.5 bg-white border border-zinc-300 rounded-lg text-zinc-950 placeholder-zinc-400 focus:outline-none focus:border-zinc-900 focus:ring-1 focus:ring-zinc-900 text-sm transition-colors"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 bg-white border border-zinc-300 rounded-lg text-zinc-950 placeholder-zinc-400 focus:outline-none focus:border-zinc-900 focus:ring-1 focus:ring-zinc-900 text-sm transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full mt-2 py-2.5 px-4 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white font-semibold disabled:opacity-50 transition-colors cursor-pointer text-sm"
            >
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
