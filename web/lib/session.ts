'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, type Me } from './api';

// Last known account, for drawing the header quickly. The server is always the authority.
const KEY = 'user';

export function cachedMe(): Me | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return v && v.user ? (v as Me) : null;
  } catch {
    return null;
  }
}

export function storeMe(me: Me | null) {
  try {
    if (me) localStorage.setItem(KEY, JSON.stringify(me));
    else localStorage.removeItem(KEY);
    localStorage.removeItem('sessionToken'); // left over from the old site
  } catch {
    /* private mode */
  }
}

/** Header hint only: "probably logged in", without a request. */
export function useKnownUser() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => setMe(cachedMe()), []);
  return me;
}

/** The account from the server; null when logged out. */
export function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<'loading' | 'in' | 'out' | 'error'>('loading');
  const refresh = useCallback(async () => {
    const r = await api.me();
    if (r.ok) {
      const { ok: _ok, ...rest } = r;
      storeMe(rest as Me);
      setMe(rest as Me);
      setState('in');
      return rest as Me;
    }
    if (r.status === 401) {
      storeMe(null);
      setMe(null);
      setState('out');
    } else setState('error');
    return null;
  }, []);
  useEffect(() => {
    setMe(cachedMe());
    void refresh();
  }, [refresh]);
  return { me, state, refresh, setMe };
}

export async function logout() {
  await api.logout();
  storeMe(null);
  window.location.href = '/';
}
