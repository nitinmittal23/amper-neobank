"use client";

import { useEffect, useState } from "react";
import { PRIVY_ENABLED, useAuth, type Auth as AuthState } from "./auth";
import { APP_NAME, TAGLINE } from "@/lib/brand";

type Balance = { currency: string; ledger: string; held: string; available: string };
type Instructions = { id: string; currency: string; details: Record<string, string> };
type Card = { id: string; providerCardId: string; last4: string; status: string };
type Account = {
  user: { id: string; name: string; email: string; kycStatus: string; providerCustomerId: string };
  balances: Balance[];
  depositInstructions: Instructions[];
  cards: Card[];
};
type Auth = { authId: string; providerCardId: string; amountCents: string };

const CURRENCIES = ["AED", "USD", "EUR", "USDC", "EURC"];

let authHeaders: () => Promise<Record<string, string>> = async () => ({});

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { ...(await authHeaders()), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Request failed");
  return data as T;
}

const panel = "rounded-2xl border border-black/10 dark:border-white/15 p-5";
const button =
  "rounded-lg bg-foreground text-background px-3 py-2 text-sm font-medium disabled:opacity-40 hover:opacity-90";
const ghost = "rounded-lg border border-black/15 dark:border-white/20 px-3 py-2 text-sm hover:bg-black/5 dark:hover:bg-white/10";
const input = "rounded-lg border border-black/15 dark:border-white/20 bg-transparent px-3 py-2 text-sm";

export function Dashboard({ sandbox }: { sandbox: boolean }) {
  const auth = useAuth();
  const { userId } = auth;
  useEffect(() => {
    authHeaders = auth.headers;
  }, [auth.headers]);
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [auths, setAuths] = useState<Auth[]>([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    api<Account>(`/api/users/${userId}`)
      .then((a) => !cancelled && setAccount(a))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [userId, version]);

  const refresh = async () => setVersion((v) => v + 1);
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (done) setNotice(done);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!auth.ready) return <Shell>{null}</Shell>;
  if (!userId || !account) {
    return (
      <Shell>
        <SignUp auth={auth} />
        {error && <p className="text-sm text-red-600">{error}</p>}
      </Shell>
    );
  }

  const { user } = account;
  const kycApproved = user.kycStatus === "approved";
  const sim = (body: unknown) => api("/api/sandbox", body);

  return (
    <Shell
      right={
        <button
          className="text-sm opacity-60 hover:opacity-100"
          onClick={async () => {
            await auth.logout();
            setAccount(null);
          }}
        >
          Sign out
        </button>
      }
    >
      <p className="text-sm opacity-70">
        Signed in as {user.name} ({user.email}) · KYC{" "}
        <span className={kycApproved ? "text-emerald-600" : "text-amber-600"}>{user.kycStatus}</span>
      </p>
      {notice && <p className="text-sm text-emerald-600">{notice}</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}

      {!kycApproved && (
        <section className={panel}>
          <h2 className="font-semibold">Verify your identity</h2>
          <p className="mt-1 text-sm opacity-70">
            In production the KYC provider sends an approval webhook. In sandbox, approve it here.
          </p>
          {sandbox && (
            <button
              className={`${button} mt-3`}
              onClick={() => run(() => sim({ action: "approve-kyc", customerId: user.providerCustomerId }), "KYC approved")}
            >
              Approve KYC (sandbox)
            </button>
          )}
        </section>
      )}

      <section className={panel}>
        <h2 className="font-semibold">Balances</h2>
        <table className="mt-3 w-full text-sm">
          <thead className="text-left opacity-60">
            <tr>
              <th className="font-normal">Currency</th>
              <th className="font-normal text-right">Available</th>
              <th className="font-normal text-right">On hold</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {account.balances.map((b) => (
              <tr key={b.currency} className="border-t border-black/5 dark:border-white/10">
                <td className="py-2 font-sans font-medium">{b.currency}</td>
                <td className="py-2 text-right">{b.available}</td>
                <td className="py-2 text-right opacity-60">{b.held}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {kycApproved && (
        <div className="grid gap-6 md:grid-cols-2">
          <AddMoney account={account} sandbox={sandbox} run={run} />
          <Convert userId={user.id} run={run} />
          <Cards account={account} sandbox={sandbox} run={run} auths={auths} setAuths={setAuths} />
        </div>
      )}
    </Shell>
  );
}

function Shell({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-4xl flex flex-col gap-6 p-6 md:p-10">
      <header className="flex items-baseline justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{APP_NAME}</h1>
          <p className="text-sm opacity-60">{TAGLINE} · sandbox prototype</p>
        </div>
        {right}
      </header>
      {children}
    </main>
  );
}

function SignUp({ auth }: { auth: AuthState }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (auth.userId) return <p className="text-sm opacity-60">Loading your account…</p>;

  return (
    <form
      className={`${panel} flex flex-col gap-3 max-w-md`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (auth.login()) return; // Privy opens its own sign-in
        try {
          const user = await api<{ id: string }>("/api/users", { name, email });
          auth.setLocalUser(user.id);
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <h2 className="font-semibold">Open an account</h2>
      {PRIVY_ENABLED ? (
        <>
          <p className="text-sm opacity-70">Sign in with your email. We create a wallet for you automatically.</p>
          <button className={button}>Sign in with email</button>
        </>
      ) : (
        <>
          <input className={input} placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />
          <input className={input} placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className={button} disabled={!name || !email}>
            Create account
          </button>
          <p className="text-xs opacity-60">Local mode. Add Privy keys to sign in with email.</p>
        </>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </form>
  );
}

type RunFn = (fn: () => Promise<unknown>, done?: string) => Promise<void>;

function AddMoney({ account, sandbox, run }: { account: Account; sandbox: boolean; run: RunFn }) {
  const [currency, setCurrency] = useState("AED");
  const [amount, setAmount] = useState("100");
  const existing = account.depositInstructions.find((d) => d.currency === currency);
  return (
    <section className={panel}>
      <h2 className="font-semibold">Add money</h2>
      <p className="mt-1 text-sm opacity-70">Bank transfer for fiat, onchain transfer for stablecoins.</p>
      <select className={`${input} mt-3`} value={currency} onChange={(e) => setCurrency(e.target.value)}>
        {CURRENCIES.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      {existing ? (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {Object.entries(existing.details).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="opacity-60">{k}</dt>
              <dd className="font-mono break-all">{v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <button
          className={`${ghost} mt-3 block`}
          onClick={() =>
            run(() => api(`/api/users/${account.user.id}/deposit-instructions`, { currency }), `${currency} details issued`)
          }
        >
          Get {currency} deposit details
        </button>
      )}
      {sandbox && existing && (
        <div className="mt-4 flex gap-2">
          <input className={`${input} w-28`} value={amount} onChange={(e) => setAmount(e.target.value)} />
          <button
            className={button}
            onClick={() =>
              run(
                () => api("/api/sandbox", { action: "deposit", customerId: account.user.providerCustomerId, currency, amount }),
                `Received ${amount} ${currency}`,
              )
            }
          >
            Simulate deposit
          </button>
        </div>
      )}
    </section>
  );
}

function Convert({ userId, run }: { userId: string; run: RunFn }) {
  const [from, setFrom] = useState("AED");
  const [to, setTo] = useState("USDC");
  const [amount, setAmount] = useState("50");
  return (
    <section className={panel}>
      <h2 className="font-semibold">Convert</h2>
      <p className="mt-1 text-sm opacity-70">Move between fiat and stablecoins at a provider quote.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input className={`${input} w-24`} value={amount} onChange={(e) => setAmount(e.target.value)} />
        <select className={input} value={from} onChange={(e) => setFrom(e.target.value)}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <span className="opacity-60">to</span>
        <select className={input} value={to} onChange={(e) => setTo(e.target.value)}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <button
          className={button}
          onClick={() =>
            run(() => api(`/api/users/${userId}/convert`, { from, to, amount }), `Converted ${amount} ${from} to ${to}`)
          }
        >
          Convert
        </button>
      </div>
    </section>
  );
}

function Cards({
  account,
  sandbox,
  run,
  auths,
  setAuths,
}: {
  account: Account;
  sandbox: boolean;
  run: RunFn;
  auths: Auth[];
  setAuths: (a: Auth[]) => void;
}) {
  const [amount, setAmount] = useState("12.50");
  const card = account.cards[0];
  return (
    <section className={`${panel} md:col-span-2`}>
      <h2 className="font-semibold">Card</h2>
      <p className="mt-1 text-sm opacity-70">Spends from your USDC balance. Each purchase is held, then settled.</p>
      {!card ? (
        <button
          className={`${button} mt-3`}
          onClick={() => run(() => api(`/api/users/${account.user.id}/cards`, {}), "Virtual card issued")}
        >
          Issue virtual card
        </button>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          <div className="w-72 rounded-xl bg-gradient-to-br from-zinc-900 to-zinc-700 p-4 text-white">
            <p className="text-sm opacity-70">Amper</p>
            <p className="mt-6 font-mono tracking-widest">•••• •••• •••• {card.last4}</p>
            <p className="mt-2 text-xs opacity-70">{card.status}</p>
          </div>
          {sandbox && (
            <div className="flex gap-2">
              <span className="self-center text-sm opacity-60">USD</span>
              <input className={`${input} w-24`} value={amount} onChange={(e) => setAmount(e.target.value)} />
              <button
                className={button}
                onClick={() =>
                  run(async () => {
                    const amountCents = String(Math.round(Number(amount) * 100));
                    const res = await api<{ status: string; reason?: string; authId: string }>("/api/sandbox", {
                      action: "card-auth",
                      providerCardId: card.providerCardId,
                      amountCents,
                    });
                    if (res.status !== "approved") throw new Error(`Card declined: ${res.reason}`);
                    setAuths([...auths, { authId: res.authId, providerCardId: card.providerCardId, amountCents }]);
                  }, "Purchase approved and held")
                }
              >
                Simulate purchase
              </button>
            </div>
          )}
          {auths.length > 0 && (
            <ul className="text-sm">
              {auths.map((a) => (
                <li key={a.authId} className="flex items-center gap-3 border-t border-black/5 dark:border-white/10 py-2">
                  <span className="font-mono">${(Number(a.amountCents) / 100).toFixed(2)}</span>
                  <span className="opacity-60">pending</span>
                  <button
                    className={ghost}
                    onClick={() =>
                      run(async () => {
                        await api("/api/sandbox", { action: "card-clear", ...a });
                        setAuths(auths.filter((x) => x.authId !== a.authId));
                      }, "Purchase settled")
                    }
                  >
                    Settle
                  </button>
                  <button
                    className={ghost}
                    onClick={() =>
                      run(async () => {
                        await api("/api/sandbox", { action: "card-reverse", authId: a.authId, providerCardId: a.providerCardId });
                        setAuths(auths.filter((x) => x.authId !== a.authId));
                      }, "Purchase reversed")
                    }
                  >
                    Reverse
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
