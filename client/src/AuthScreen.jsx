import { useState } from 'react';
import { Eye, EyeOff, Loader2, Lock, PhoneCall, MessageSquare, Users, ArrowRight, AtSign, UserRound } from 'lucide-react';
import { api, API_BASE, getSavedLogin, setSavedLogin } from './api.js';
import { Logo, SwitchRow } from './ui.jsx';

export default function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [saved] = useState(() => getSavedLogin());
  const [username, setUsername] = useState(saved.username);
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState(saved.password);
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const switchMode = (next) => {
    setMode(next);
    setError('');
  };

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (!username.trim() || !password) {
      setError('Enter your username and password.');
      return;
    }
    if (mode === 'register' && password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setBusy(true);
    try {
      const path = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body = mode === 'login' ? { username: username.trim(), password } : { username: username.trim(), password, displayName: displayName.trim() || username.trim() };
      const data = await api.post(path, body, { auth: false });
      // Save the account details on this device so the next log in is easy.
      setSavedLogin(username.trim(), remember ? password : '');
      onAuth(data);
    } catch (err) {
      setError(err.message || 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const serverLabel = API_BASE || (typeof window !== 'undefined' ? window.location.origin : 'local server');

  return (
    <div className="auth-page">
      <div className="auth-glow auth-glow-one" />
      <div className="auth-glow auth-glow-two" />

      <div className="auth-card">
        <section className="auth-brand">
          <div className="auth-brand-top">
            <Logo size={78} />
            <div>
              <div className="auth-logo-word">Halune</div>
              <div className="auth-logo-tag">Chat that feels like home</div>
            </div>
          </div>

          <h1 className="auth-headline">
            Your people.
            <br />
            One cozy place.
          </h1>
          <p className="auth-sub">Servers, channels, direct messages and crystal-clear voice. All in one quick desktop app.</p>

          <ul className="auth-features">
            <li>
              <span className="auth-feature-icon"><Users size={18} /></span>
              <div>
                <strong>Servers &amp; channels</strong>
                <span>Group your crew by topic and hop between conversations.</span>
              </div>
            </li>
            <li>
              <span className="auth-feature-icon"><MessageSquare size={18} /></span>
              <div>
                <strong>Friends &amp; direct messages</strong>
                <span>Add friends, chat one to one and pick up where you left off.</span>
              </div>
            </li>
            <li>
              <span className="auth-feature-icon"><PhoneCall size={18} /></span>
              <div>
                <strong>Voice that just works</strong>
                <span>Call a friend or join a voice channel with your server.</span>
              </div>
            </li>
          </ul>

          <div className="auth-brand-foot">
            <span className="auth-cloud-dot" />
            Real-time chat. Everything saves automatically.
          </div>
        </section>

        <section className="auth-form-side">
          <div className="auth-tabs" role="tablist" aria-label="Account">
            <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'active' : ''} onClick={() => switchMode('login')}>
              Log in
            </button>
            <button type="button" role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'active' : ''} onClick={() => switchMode('register')}>
              Create account
            </button>
          </div>

          <div className="auth-form-head">
            <h2>{mode === 'login' ? 'Welcome back!' : 'Make it official'}</h2>
            <p>{mode === 'login' ? 'We are happy to see you again. Log in to jump back in.' : 'Pick a username, a password and the name your friends will see.'}</p>
          </div>

          <form className="auth-form" onSubmit={submit} noValidate>
            <label className="field">
              <span className="field-label">Username</span>
              <span className="input-wrap">
                <AtSign size={17} className="input-icon" />
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={mode === 'login' ? 'your username' : 'e.g. tyler'}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck="false"
                  maxLength={20}
                  autoFocus
                />
              </span>
            </label>

            {mode === 'register' && (
              <label className="field">
                <span className="field-label">
                  Display name <span className="field-optional">optional</span>
                </span>
                <span className="input-wrap">
                  <UserRound size={17} className="input-icon" />
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="The name your friends see"
                    autoComplete="nickname"
                    maxLength={32}
                  />
                </span>
              </label>
            )}

            <label className="field">
              <span className="field-label">Password</span>
              <span className="input-wrap">
                <Lock size={17} className="input-icon" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 6 characters' : 'Your password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  maxLength={100}
                />
                <button type="button" className="input-action" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} title={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </label>

            {mode === 'login' && saved.password && password === saved.password && (
              <p className="auth-switch" style={{ marginTop: 0 }}>
                Password filled from saved details.{' '}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setPassword('');
                    setSavedLogin(saved.username, '');
                  }}
                >
                  Clear it
                </button>
              </p>
            )}

            <SwitchRow
              title="Remember me on this device"
              description="Save your username and password here so the next log in is quick."
              checked={remember}
              onChange={setRemember}
            />

            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}

            <button type="submit" className="btn btn-primary btn-lg auth-submit" disabled={busy}>
              {busy ? <Loader2 size={18} className="spin" /> : null}
              {busy ? 'One moment…' : mode === 'login' ? 'Log in' : 'Create my account'}
              {!busy && <ArrowRight size={18} />}
            </button>
          </form>

          <p className="auth-switch">
            {mode === 'login' ? (
              <>
                New to Halune?{' '}
                <button type="button" className="link-btn" onClick={() => switchMode('register')}>
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button type="button" className="link-btn" onClick={() => switchMode('login')}>
                  Log in
                </button>
              </>
            )}
          </p>

          <div className="auth-server" title={serverLabel}>
            <span className="auth-server-dot" />
            <span>Server: {serverLabel.replace(/^https?:\/\//, '')}</span>
          </div>
        </section>
      </div>

      <div className="auth-foot">Halune · original chat app for your crew</div>
    </div>
  );
}
