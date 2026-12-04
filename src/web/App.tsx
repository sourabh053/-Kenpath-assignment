import { useEffect, useState, type FormEvent } from 'react';
import { api, store, type Session } from './api.ts';
import { dicts, LangContext, useT, type Lang } from './i18n.ts';
import { Dashboard } from './Dashboard.tsx';
import { Application } from './Application.tsx';

const DEMO = ['operator', 'lekhpal', 'ri', 'tehsildar'];

export function App() {
  const [session, setSession] = useState(() => store.get<Session>('session'));
  const [lang, setLang] = useState<Lang>(() => store.get<Lang>('lang') ?? 'hi');
  const [hash, setHash] = useState(location.hash);

  useEffect(() => {
    const onHash = () => setHash(location.hash);
    const onLogout = () => { store.set('session', null); setSession(null); };
    addEventListener('hashchange', onHash);
    addEventListener('logout', onLogout);
    return () => { removeEventListener('hashchange', onHash); removeEventListener('logout', onLogout); };
  }, []);
  useEffect(() => { document.documentElement.lang = lang; store.set('lang', lang); }, [lang]);

  const t = dicts[lang];
  const appId = hash.match(/^#\/app\/(\d+)/)?.[1];

  return (
    <LangContext.Provider value={t}>
      <header className="topbar">
        <a href="#/" className="brand">
          <span className="brand-name">{t.appName}</span>
          <span className="brand-place">{t.tehsil}</span>
        </a>
        <div className="topbar-actions">
          <button className="link" onClick={() => setLang(lang === 'hi' ? 'en' : 'hi')} aria-label="Language">{lang === 'hi' ? 'English' : 'हिंदी'}</button>
          {session && (
            <>
              <span className="who">{session.user.name} <small>{t.roles[session.user.role]}</small></span>
              <button className="link" onClick={() => dispatchEvent(new Event('logout'))}>{t.logout}</button>
            </>
          )}
        </div>
      </header>
      <main>
        {!session ? <Login onLogin={(s) => { store.set('session', s); setSession(s); location.hash = '#/'; }} />
          : appId ? <Application key={appId} id={Number(appId)} session={session} />
          : <Dashboard session={session} />}
      </main>
    </LangContext.Provider>
  );
}

function Login({ onLogin }: { onLogin: (s: Session) => void }) {
  const t = useT();
  const [error, setError] = useState('');
  const go = (username: string, password: string) =>
    api<Session>('/login', { username, password }).then(onLogin, () => setError(t.badLogin));
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    go(String(f.get('username')), String(f.get('password')));
  };
  return (
    <section className="login">
      <form onSubmit={submit} className="panel">
        <label>{t.username}<input name="username" autoComplete="username" required /></label>
        <label>{t.password}<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">{t.login}</button>
      </form>
      <div className="panel demo">
        <h2>{t.demoAccounts}</h2>
        {DEMO.map((u) => (
          <button key={u} className="secondary" onClick={() => go(u, 'demo@123')}>{t.roles[u]} <small>{u} / demo@123</small></button>
        ))}
      </div>
    </section>
  );
}
