"use client";

import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import { useEffect, useState, useSyncExternalStore } from "react";
import { baseSepolia } from "viem/chains";

const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
export const PRIVY_ENABLED = Boolean(PRIVY_APP_ID);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  if (!PRIVY_APP_ID) return <>{children}</>;
  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        loginMethods: ["email"],
        appearance: { theme: "light", accentColor: "#18181b" },
        defaultChain: baseSepolia,
        supportedChains: [baseSepolia],
        embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
      }}
    >
      {children}
    </PrivyProvider>
  );
}

export type Auth = {
  ready: boolean;
  userId: string | null;
  /** Headers to send with API calls. */
  headers: () => Promise<Record<string, string>>;
  /** Privy opens its modal; local mode returns false so the app shows its own form. */
  login: () => boolean;
  setLocalUser: (id: string) => void;
  logout: () => Promise<void>;
};

/** Signed in through Privy: exchange its token for our user id. */
function usePrivyAuth(): Auth {
  const { ready, authenticated, login, logout, getAccessToken } = usePrivy();
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    if (!ready || !authenticated) return;
    let cancelled = false;
    (async () => {
      const token = await getAccessToken();
      const res = await fetch("/api/session", { method: "POST", headers: { authorization: `Bearer ${token}` } });
      const user = await res.json();
      if (!cancelled && res.ok) setUserId(user.id);
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, authenticated, getAccessToken]);

  return {
    ready,
    userId: authenticated ? userId : null,
    headers: async () => ({ authorization: `Bearer ${await getAccessToken()}` }),
    login: () => {
      login();
      return true;
    },
    setLocalUser: () => {},
    logout: async () => {
      await logout();
      setUserId(null);
    },
  };
}

const USER_KEY = "amper:userId";
const USER_EVENT = "amper:user-changed";
const readUserId = () => localStorage.getItem(USER_KEY);
const subscribe = (cb: () => void) => {
  window.addEventListener(USER_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(USER_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
};
const setStoredUser = (id: string | null) => {
  if (id) localStorage.setItem(USER_KEY, id);
  else localStorage.removeItem(USER_KEY);
  window.dispatchEvent(new Event(USER_EVENT));
};

/** No Privy keys: keep the user id in the browser. Local development only. */
function useLocalAuth(): Auth {
  const userId = useSyncExternalStore(subscribe, readUserId, () => null);
  return {
    ready: true,
    userId,
    headers: async () => ({}),
    login: () => false,
    setLocalUser: (id) => setStoredUser(id),
    logout: async () => setStoredUser(null),
  };
}

export const useAuth: () => Auth = PRIVY_ENABLED ? usePrivyAuth : useLocalAuth;
