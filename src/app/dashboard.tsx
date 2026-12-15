"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PRIVY_ENABLED, useAuth, type Auth as AuthState } from "./auth";
import {
  ActionButton,
  BigMoney,
  Button,
  CopyRow,
  CurrencyBadge,
  CURRENCY_META,
  cx,
  Field,
  inputClass,
  Logo,
  LogoMark,
  Modal,
  money,
  Panel,
  QrCode,
  Segmented,
  shortAddress,
  Toast,
} from "./ui";

const EXPLORER = "https://sepolia.basescan.org";
const SOLANA_EXPLORER = "https://explorer.solana.com";
const FIAT = ["AED", "USD", "EUR"] as const;
const CRYPTO = ["USDC", "EURC"] as const;
const ALL = [...FIAT, ...CRYPTO];

type Balance = {
  currency: string;
  kind: string;
  group: "bank" | "wallet";
  ledger: string;
  held: string;
  available: string;
  usdValue: string;
  availableUsd: string;
  heldUsd: string;
  spendableCents: string;
};
type Summary = { total: string; available: string; held: string; bank: string; wallet: string; spendable: string };
type SpendPreview = { amountCents: string; covered: boolean; legs: { currency: string; amount: string; usdCents: string }[] };
type Instructions = { id: string; currency: string; provider: string; details: Record<string, string> };
type Card = { id: string; providerCardId: string; last4: string; status: string; provider: string };
type CardTx = {
  id: string;
  merchant: string;
  amountCents: string;
  status: "pending" | "settled" | "voided" | "declined";
  declineReason: string | null;
  legs: { currency: string; amount: string; usdCents: string }[] | null;
  createdAt: string;
};
type ActivityItem = {
  id: string;
  kind: string;
  description: string | null;
  createdAt: string;
  metadata: { txHash?: string; from?: string; network?: string } | null;
  legs: { amount: string; currency: string }[];
};
type Account = {
  user: { id: string; name: string; email: string; kycStatus: string; providerCustomerId: string; walletAddress: string | null; depositAddress: string | null; solanaDepositAddress: string | null; spendOrder: string[] };
  balances: Balance[];
  summary: Summary;
  depositInstructions: Instructions[];
  cards: Card[];
  cardTransactions: CardTx[];
  activity: ActivityItem[];
  withdrawals: Withdrawal[];
};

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


type Notify = (message: string, tone?: "success" | "error") => void;
type Run = (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
type ModalName = "add" | "receive" | "convert" | "purchase" | "send";
type Withdrawal = {
  id: string;
  rail: "bank" | "crypto";
  currency: string;
  amount: string;
  destination: Record<string, string>;
  status: "pending" | "completed" | "failed";
  providerRef: string | null;
  failureReason: string | null;
  createdAt: string;
};
type View = "home" | "card" | "activity";

export function Dashboard({ sandbox }: { sandbox: boolean }) {
  const auth = useAuth();
  const { userId } = auth;
  const [account, setAccount] = useState<Account | null>(null);
  const [version, setVersion] = useState(0);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const [modal, setModal] = useState<null | ModalName>(null);
  const [view, setView] = useState<View>("home");

  useEffect(() => {
    authHeaders = auth.headers;
  }, [auth.headers]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    api<Account>(`/api/users/${userId}`)
      .then((a) => !cancelled && setAccount(a))
      .catch((e: Error) => !cancelled && setToast({ message: e.message, tone: "error" }));
    return () => {
      cancelled = true;
    };
  }, [userId, version]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const notify: Notify = useCallback((message, tone = "success") => setToast({ message, tone }), []);

  // Watch the chain for USDC deposits while the app is open.
  const wallet = account?.user.depositAddress;
  useEffect(() => {
    if (!wallet) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Wait for each scan to finish before scheduling the next, so slow scans never overlap.
    const tick = async () => {
      let delay = 8000;
      try {
        const { credited, caughtUp } = await api<{ credited: number; caughtUp: boolean }>("/api/chain/sync", {});
        if (credited > 0) {
          notify(`USDC deposit received`);
          refresh();
        }
        if (!caughtUp) delay = 1000;
      } catch {
        // The chain is unreachable for now; try again on the next tick.
      }
      if (!stopped) timer = setTimeout(tick, delay);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [wallet, notify, refresh]);

  const run: Run = useCallback(
    async (fn, done) => {
      try {
        await fn();
        if (done) notify(done);
        refresh();
        return true;
      } catch (e) {
        notify((e as Error).message, "error");
        return false;
      }
    },
    [notify, refresh],
  );

  const signedIn = Boolean(userId && account && account.user.id === userId);
  const loading = !auth.ready || Boolean(userId && !signedIn);

  if (loading) return <Loading />;
  if (!signedIn) return <SignIn auth={auth} notify={notify} toast={toast} clearToast={() => setToast(null)} />;

  const acct = account!;
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-white/[0.05] bg-[#07070a]/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5">
          <Logo />
          <nav className="hidden rounded-full border border-white/[0.06] bg-white/[0.03] p-1 md:flex">
            {(["home", "card", "activity"] as View[]).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={cx(
                  "rounded-full px-5 py-1.5 text-sm font-medium capitalize transition",
                  view === v ? "bg-white/10 text-white" : "text-zinc-500 hover:text-white",
                )}
              >
                {v}
              </button>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            {sandbox && (
              <span className="hidden items-center gap-1.5 rounded-full border border-amber-300/20 bg-amber-300/10 px-3 py-1 text-xs font-medium text-amber-200 sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />
                Sandbox
              </span>
            )}
            {acct.user.depositAddress && (
              <a
                title="Your Amper deposit address"
                href={`${EXPLORER}/address/${acct.user.depositAddress}`}
                target="_blank"
                rel="noreferrer"
                className="hidden items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] py-1 pl-1 pr-3 font-mono text-xs text-zinc-300 hover:border-white/20 sm:inline-flex"
              >
                <span className="h-5 w-5 rounded-full bg-gradient-to-br from-violet-400 via-fuchsia-400 to-sky-400" />
                {shortAddress(acct.user.depositAddress)}
              </a>
            )}
            <button
              title="Sign out"
              onClick={async () => {
                await auth.logout();
                setAccount(null);
                setView("home");
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.04] text-sm font-semibold text-zinc-200 hover:border-white/20"
            >
              {acct.user.name.slice(0, 1).toUpperCase()}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-28 pt-8 md:pb-12">
        {view === "home" && <Home account={acct} sandbox={sandbox} run={run} openModal={setModal} goTo={setView} />}
        {view === "card" && <CardView account={acct} sandbox={sandbox} run={run} openModal={setModal} />}
        {view === "activity" && <ActivityView account={acct} sandbox={sandbox} run={run} />}
      </main>

      {/* Bottom tab bar on phones */}
      <nav className="fixed inset-x-4 bottom-4 z-40 flex justify-around rounded-full border border-white/[0.08] bg-[#111017]/90 p-1.5 backdrop-blur-xl md:hidden">
        {(["home", "card", "activity"] as View[]).map((v) => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={cx("flex-1 rounded-full py-2 text-sm font-medium capitalize", view === v ? "bg-white text-zinc-950" : "text-zinc-400")}
          >
            {v}
          </button>
        ))}
      </nav>

      <AddMoneyModal
        key={modal ?? "none"}
        open={modal === "add" || modal === "receive"}
        initialTab={modal === "receive" ? "crypto" : "bank"}
        onClose={() => setModal(null)}
        account={acct}
        sandbox={sandbox}
        run={run}
      />
      <ConvertModal open={modal === "convert"} onClose={() => setModal(null)} account={acct} run={run} />
      <PurchaseModal open={modal === "purchase"} onClose={() => setModal(null)} account={acct} run={run} />
      <SendModal key={modal === "send" ? "send-open" : "send"} open={modal === "send"} onClose={() => setModal(null)} account={acct} run={run} />
      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}

function Loading() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-5">
      <div className="relative">
        <div className="absolute inset-0 animate-ping rounded-2xl bg-violet-500/30" />
        <LogoMark className="relative h-12 w-12" />
      </div>
      <p className="text-sm text-zinc-500">Loading your account…</p>
    </div>
  );
}

/* ---------- Sign in ---------- */

function SignIn({
  auth,
  notify,
  toast,
  clearToast,
}: {
  auth: AuthState;
  notify: Notify;
  toast: { message: string; tone: "success" | "error" } | null;
  clearToast: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="relative min-h-screen overflow-hidden">
      <div className="pointer-events-none absolute left-1/2 top-[-20rem] h-[40rem] w-[60rem] -translate-x-1/2 rounded-full bg-violet-600/20 blur-[120px]" />
      <header className="relative mx-auto flex h-20 max-w-6xl items-center justify-between px-5">
        <Logo />
        <span className="rounded-full border border-white/10 px-3 py-1 text-xs text-zinc-400">Sandbox preview</span>
      </header>

      <div className="relative mx-auto grid max-w-6xl items-center gap-16 px-5 pb-20 pt-10 lg:grid-cols-[1.1fr_1fr] lg:pt-20">
        <div className="rise">
          <span className="inline-flex items-center gap-2 rounded-full border border-violet-400/20 bg-violet-400/10 px-3 py-1 text-xs font-medium text-violet-200">
            <span className="h-1.5 w-1.5 rounded-full bg-violet-300" /> Fiat and stablecoins, one account
          </span>
          <h1 className="mt-6 text-5xl font-semibold leading-[1.05] tracking-[-0.03em] sm:text-6xl">
            <span className="text-gradient">Money without</span>
            <br />
            <span className="bg-gradient-to-r from-violet-300 via-fuchsia-300 to-sky-300 bg-clip-text text-transparent">borders.</span>
          </h1>
          <p className="mt-6 max-w-md text-lg leading-relaxed text-zinc-400">
            Hold dirhams, dollars, euros and USDC side by side. Fund by bank or wallet, convert instantly, and spend anywhere with one card.
          </p>

          <div className="mt-10 grid max-w-md grid-cols-3 gap-3">
            {[
              ["3", "Fiat currencies"],
              ["2", "Stablecoins"],
              ["1", "Card for all"],
            ].map(([n, l]) => (
              <div key={l} className="glass rounded-2xl p-4">
                <p className="text-2xl font-semibold tracking-tight">{n}</p>
                <p className="mt-1 text-xs text-zinc-500">{l}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="rise relative" style={{ animationDelay: "120ms" }}>
          <div className="relative z-10 mx-auto mb-[-3.5rem] w-[78%] rotate-[-6deg]">
            <AmperCard last4="4242" name="Your name" />
          </div>
          <Panel flush className="relative p-8 pt-20">
            {auth.userId ? (
              <p className="text-sm text-zinc-400">Opening your account…</p>
            ) : (
              <form
                className="space-y-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (auth.login()) return; // Privy opens its own sign-in
                  setBusy(true);
                  try {
                    const user = await api<{ id: string }>("/api/users", { name, email });
                    auth.setLocalUser(user.id);
                  } catch (err) {
                    notify((err as Error).message, "error");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">Get started</h2>
                  <p className="mt-1.5 text-sm text-zinc-500">
                    {PRIVY_ENABLED ? "Sign in with email. Your wallet is created for you." : "Local mode: no Privy keys set."}
                  </p>
                </div>
                {!PRIVY_ENABLED && (
                  <>
                    <Field label="Full name">
                      <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Layla Haddad" />
                    </Field>
                    <Field label="Email">
                      <input
                        className={inputClass}
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                      />
                    </Field>
                  </>
                )}
                <Button className="w-full py-3.5" busy={busy} disabled={!PRIVY_ENABLED && (!name || !email)}>
                  {PRIVY_ENABLED ? "Continue with email" : "Create account"}
                  <ArrowRightIcon />
                </Button>
                <p className="text-center text-xs text-zinc-600">Sandbox prototype. No real money moves.</p>
              </form>
            )}
          </Panel>
        </div>
      </div>
      {toast && <Toast message={toast.message} tone={toast.tone} onDone={clearToast} />}
    </div>
  );
}

/* ---------- Card visual ---------- */

function AmperCard({ last4, name, frozen }: { last4: string; name: string; frozen?: boolean }) {
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  return (
    <div
      className="[perspective:1200px]"
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setTilt({ x: ((e.clientY - r.top) / r.height - 0.5) * -10, y: ((e.clientX - r.left) / r.width - 0.5) * 14 });
      }}
      onMouseLeave={() => setTilt({ x: 0, y: 0 })}
    >
      <div
        className={cx("card-metal relative aspect-[1.586] overflow-hidden rounded-[22px] p-6 text-white transition-transform duration-200 ease-out", frozen && "grayscale")}
        style={{ transform: `rotateX(${tilt.x}deg) rotateY(${tilt.y}deg)` }}
      >
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <LogoMark className="h-7 w-7" />
            <span className="text-base font-semibold tracking-tight">Amper</span>
          </div>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="text-white/70" aria-hidden>
            <path d="M8.5 7.5a7 7 0 0 1 0 9M12 5a10.5 10.5 0 0 1 0 14M15.5 3a14 14 0 0 1 0 18" strokeLinecap="round" />
          </svg>
        </div>
        <div className="mt-5 h-8 w-11 rounded-md bg-gradient-to-br from-amber-100 via-amber-300 to-amber-600 opacity-90 shadow-inner" />
        <div className="absolute bottom-6 left-6 right-6 flex items-end justify-between">
          <div>
            <p className="font-mono text-[15px] tracking-[0.22em] text-white/90">•••• {last4}</p>
            <p className="mt-1.5 text-[11px] uppercase tracking-[0.18em] text-white/50">{name}</p>
          </div>
          <p className="text-2xl font-black italic tracking-tighter text-white/95">VISA</p>
        </div>
      </div>
    </div>
  );
}

/* ---------- Home ---------- */

function Home({
  account,
  sandbox,
  run,
  openModal,
  goTo,
}: {
  account: Account;
  sandbox: boolean;
  run: Run;
  openModal: (m: ModalName) => void;
  goTo: (v: View) => void;
}) {
  const { user, summary } = account;
  const kycApproved = user.kycStatus === "approved";
  const total = Number(summary.total);
  const firstName = user.name.split(" ")[0];
  const card = account.cards[0];

  return (
    <div className="space-y-6">
      {!kycApproved && (
        <div className="rise glass flex flex-col gap-4 rounded-[24px] border-amber-300/20 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-300/15 text-amber-200">
              <ShieldIcon />
            </span>
            <div>
              <p className="font-semibold">Verify your identity</p>
              <p className="text-sm text-zinc-400">
                Accounts open once your KYC provider confirms you. {sandbox && "In sandbox you can approve it yourself."}
              </p>
            </div>
          </div>
          {sandbox && (
            <Button
              variant="accent"
              onClick={() => run(() => api("/api/sandbox", { action: "approve-kyc", customerId: user.providerCustomerId }), "Identity verified")}
            >
              Approve KYC
            </Button>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          <section className="rise px-1 pt-2">
            <p className="text-sm text-zinc-500">Good to see you, {firstName}</p>
            <p className="mt-6 text-xs font-medium uppercase tracking-[0.2em] text-zinc-500">Total balance</p>
            <p className="mt-2 text-6xl font-semibold tracking-[-0.04em] sm:text-7xl">
              <BigMoney value={total} />
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.04] px-3 py-1 text-zinc-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> {money(summary.available, "USD")} available
              </span>
              {Number(summary.held) > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-300/10 px-3 py-1 text-amber-200">
                  <ClockIcon /> {money(summary.held, "USD")} on hold for card payments
                </span>
              )}
              <span className="text-zinc-600">All balances in USD at sandbox rates</span>
            </div>
            <div className="mt-8 flex gap-6">
              <ActionButton primary icon={<PlusIcon />} label="Add money" disabled={!kycApproved} onClick={() => openModal("add")} />
              <ActionButton icon={<SwapIcon />} label="Convert" disabled={!kycApproved} onClick={() => openModal("convert")} />
              <ActionButton icon={<ArrowUpIcon />} label="Send" disabled={!kycApproved} onClick={() => openModal("send")} />
              <ActionButton
                icon={<CardIcon />}
                label={sandbox && card ? "Pay" : "Card"}
                disabled={!kycApproved}
                onClick={() => (sandbox && card ? openModal("purchase") : goTo("card"))}
              />
            </div>
          </section>

          <Allocation summary={summary} />
          <BalanceGroup account={account} group="bank" />
          <BalanceGroup account={account} group="wallet" />
        </div>

        <div className="space-y-6 lg:col-span-5">
          {card ? (
            <button className="rise block w-full text-left" style={{ animationDelay: "80ms" }} onClick={() => goTo("card")}>
              <AmperCard last4={card.last4} name={user.name} />
            </button>
          ) : (
            <GetCard account={account} run={run} kycApproved={kycApproved} />
          )}
          <Panel flush className="rise pb-2" >
            <div className="flex items-center justify-between px-6 pt-6">
              <h2 className="font-semibold tracking-tight">Recent activity</h2>
              <button onClick={() => goTo("activity")} className="text-xs font-medium text-zinc-500 hover:text-white">
                See all
              </button>
            </div>
            <Feed account={account} sandbox={sandbox} run={run} limit={5} />
          </Panel>
        </div>
      </div>
    </div>
  );
}

const GROUPS = {
  bank: {
    title: "Bank accounts",
    blurb: "AED, USD and EUR accounts in your name, held with our banking partner.",
    currencies: FIAT as readonly string[],
    color: "#60a5fa",
  },
  wallet: {
    title: "Crypto wallet",
    blurb: "Stablecoins Amper holds for you on Base. Only Amper can move them.",
    currencies: CRYPTO as readonly string[],
    color: "#a78bfa",
  },
} as const;

/** How the total splits between bank accounts and the crypto wallet. */
function Allocation({ summary }: { summary: Summary }) {
  const total = Number(summary.total);
  const parts = (["bank", "wallet"] as const).map((g) => ({ g, value: Number(summary[g]) }));
  return (
    <div className="rise px-1">
      <div className="flex h-2 overflow-hidden rounded-full bg-white/[0.06]">
        {total > 0 &&
          parts.map(({ g, value }) => (
            <div key={g} style={{ width: `${(value / total) * 100}%`, background: GROUPS[g].color }} className="h-full" />
          ))}
      </div>
      <div className="mt-3 flex justify-between text-xs">
        {parts.map(({ g, value }) => (
          <span key={g} className="inline-flex items-center gap-1.5 text-zinc-400">
            <span className="h-2 w-2 rounded-full" style={{ background: GROUPS[g].color }} />
            {GROUPS[g].title}
            <span className="font-medium text-white tabular">{money(value, "USD")}</span>
            {total > 0 && <span className="text-zinc-600 tabular">{((value / total) * 100).toFixed(0)}%</span>}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A short hint that tells the user which account a balance lives in. */
function accountHint(account: Account, currency: string) {
  const d = account.depositInstructions.find((i) => i.currency === currency)?.details;
  if (!d) return null;
  if (d.iban) return `IBAN •••• ${d.iban.replace(/\s/g, "").slice(-4)}`;
  if (d.accountNumber) return `Account •••• ${d.accountNumber.slice(-4)}`;
  return null;
}

function BalanceGroup({ account, group }: { account: Account; group: "bank" | "wallet" }) {
  const meta = GROUPS[group];
  const rows = meta.currencies.map((c) => account.balances.find((b) => b.currency === c)).filter(Boolean) as Balance[];
  const subtotal = Number(account.summary[group]);
  const address = account.user.depositAddress;
  return (
    <Panel flush className="rise">
      <div className="flex items-start justify-between gap-4 px-6 pt-6">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="h-2 w-2 rounded-full" style={{ background: meta.color }} />
            {meta.title}
          </h2>
          <p className="mt-1 text-xs text-zinc-500">{meta.blurb}</p>
          {group === "wallet" && address && (
            <a
              href={`${EXPLORER}/address/${address}`}
              target="_blank"
              rel="noreferrer"
              className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[#0052ff]/15 px-2 py-0.5 text-[11px] font-medium text-blue-300 hover:text-blue-200"
            >
              Base Sepolia · {shortAddress(address)}
            </a>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-lg font-semibold tracking-tight tabular">{money(subtotal, "USD")}</p>
          <p className="text-[11px] text-zinc-500">subtotal</p>
        </div>
      </div>
      <ul className="mt-3 pb-2">
        {rows.map((b) => {
          const m = CURRENCY_META[b.currency];
          const hint = group === "bank" ? accountHint(account, b.currency) : m?.network ? `${m.network} network` : null;
          const held = Number(b.held) > 0;
          return (
            <li key={b.currency} className="flex items-center gap-4 px-6 py-3.5 transition hover:bg-white/[0.02]">
              <CurrencyBadge currency={b.currency} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{m?.name ?? b.currency}</p>
                <p className="text-xs text-zinc-500">
                  {held ? (
                    <span className="text-amber-300">
                      {money(b.available, b.currency)} available · {money(b.held, b.currency)} on hold
                    </span>
                  ) : (
                    hint ?? b.currency
                  )}
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-medium tabular">{money(b.ledger, b.currency)}</p>
                <p className="text-xs text-zinc-500 tabular">≈ {money(b.usdValue, "USD")}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function GetCard({ account, run, kycApproved }: { account: Account; run: Run; kycApproved: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <Panel className="rise relative overflow-hidden text-center">
      <div className="pointer-events-none absolute -top-20 left-1/2 h-48 w-48 -translate-x-1/2 rounded-full bg-violet-500/30 blur-3xl" />
      <div className="relative mx-auto w-2/3 opacity-60">
        <AmperCard last4="0000" name="Reserved for you" />
      </div>
      <h3 className="relative mt-6 text-lg font-semibold tracking-tight">Your Amper card</h3>
      <p className="relative mt-1 text-sm text-zinc-500">A virtual Visa that spends from all your balances, anywhere.</p>
      <Button
        variant="accent"
        className="relative mt-5"
        busy={busy}
        disabled={!kycApproved}
        onClick={async () => {
          setBusy(true);
          await run(() => api(`/api/users/${account.user.id}/cards`, {}), "Card issued");
          setBusy(false);
        }}
      >
        Get your card
      </Button>
    </Panel>
  );
}

/* ---------- Card view ---------- */

function CardView({ account, sandbox, run, openModal }: { account: Account; sandbox: boolean; run: Run; openModal: (m: ModalName) => void }) {
  const card = account.cards[0];
  const kycApproved = account.user.kycStatus === "approved";
  if (!card)
    return (
      <div className="mx-auto max-w-md">
        <GetCard account={account} run={run} kycApproved={kycApproved} />
      </div>
    );
  const spendable = Number(account.summary.spendable);
  const spent = account.cardTransactions.filter((t) => t.status === "settled").reduce((s, t) => s + Number(t.amountCents) / 100, 0);
  const pending = account.cardTransactions.filter((t) => t.status === "pending").reduce((s, t) => s + Number(t.amountCents) / 100, 0);
  const cardOnly = { ...account, activity: [] };

  return (
    <div className="grid gap-8 lg:grid-cols-12">
      <div className="space-y-6 lg:col-span-5">
        <div className="rise">
          <AmperCard last4={card.last4} name={account.user.name} />
        </div>
        <div className="grid grid-cols-3 gap-3">
          {[
            ["Available", money(spendable, "USD")],
            ["Pending", money(pending, "USD")],
            ["Spent", money(spent, "USD")],
          ].map(([l, v]) => (
            <div key={l} className="glass rounded-2xl p-4">
              <p className="text-xs text-zinc-500">{l}</p>
              <p className="mt-1 text-base font-semibold tracking-tight tabular">{v}</p>
            </div>
          ))}
        </div>
        <Panel>
          <dl className="space-y-3 text-sm">
            {[
              ["Status", <span key="s" className="inline-flex items-center gap-1.5 capitalize text-emerald-300"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />{card.status.toLowerCase()}</span>],
              ["Type", "Virtual Visa"],
              ["Issuer", card.provider === "lithic" ? "Lithic sandbox" : "Mock issuer"],
            ].map(([k, v]) => (
              <div key={String(k)} className="flex justify-between">
                <dt className="text-zinc-500">{k}</dt>
                <dd className="font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          {sandbox && (
            <Button variant="accent" className="mt-6 w-full py-3" onClick={() => openModal("purchase")}>
              <CardIcon /> Make a test purchase
            </Button>
          )}
        </Panel>
        <SpendOrder account={account} run={run} />
      </div>
      <Panel flush className="pb-2 lg:col-span-7">
        <h2 className="px-6 pt-6 font-semibold tracking-tight">Card transactions</h2>
        <Feed account={cardOnly} sandbox={sandbox} run={run} empty="No card purchases yet." />
      </Panel>
    </div>
  );
}

function SpendOrder({ account, run }: { account: Account; run: Run }) {
  const saved = account.user.spendOrder;
  const [order, setOrder] = useState(saved);
  const [busy, setBusy] = useState(false);
  const dirty = order.join() !== saved.join();
  const move = (i: number, d: -1 | 1) => {
    const next = [...order];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
  };
  return (
    <Panel>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold tracking-tight">Spend from</h3>
          <p className="mt-1 text-xs text-zinc-500">
            Your card can spend up to <span className="font-medium text-white tabular">{money(account.summary.spendable, "USD")}</span>, everything you
            have across bank accounts and wallet. Each purchase takes from the top balance first; if that isn&apos;t enough, the rest comes from the
            next one down. Other currencies convert to USD at the moment you pay.
          </p>
        </div>
        {dirty && (
          <Button
            className="shrink-0 px-4 py-1.5 text-xs"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              await run(() => api(`/api/users/${account.user.id}/spend-order`, { order }), "Spend order saved");
              setBusy(false);
            }}
          >
            Save
          </Button>
        )}
      </div>
      <ol className="mt-4 space-y-2">
        {order.map((c, i) => {
          const b = account.balances.find((x) => x.currency === c);
          return (
            <li key={c} className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
              <span className="w-4 text-center text-xs text-zinc-600 tabular">{i + 1}</span>
              <CurrencyBadge currency={c} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {c} <span className="text-[11px] font-normal text-zinc-600">{b?.group === "wallet" ? "Wallet" : "Bank"}</span>
                </p>
                <p className="text-[11px] text-zinc-500 tabular">
                  {money(b?.available ?? "0", c)} available
                  {c !== "USD" && c !== "USDC" && b && Number(b.available) > 0 && ` ≈ ${money(b.availableUsd, "USD")}`}
                </p>
              </div>
              <div className="flex gap-1">
                <button
                  aria-label={`Move ${c} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  className="rounded-full p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white disabled:opacity-20"
                >
                  <ChevronIcon up />
                </button>
                <button
                  aria-label={`Move ${c} down`}
                  disabled={i === order.length - 1}
                  onClick={() => move(i, 1)}
                  className="rounded-full p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white disabled:opacity-20"
                >
                  <ChevronIcon />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

/* ---------- Activity ---------- */

function ActivityView({ account, sandbox, run }: { account: Account; sandbox: boolean; run: Run }) {
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-6 px-1 text-3xl font-semibold tracking-tight">Activity</h1>
      <Panel flush className="pb-2">
        <Feed account={account} sandbox={sandbox} run={run} grouped />
      </Panel>
    </div>
  );
}

type FeedItem =
  | { type: "ledger"; at: string; item: ActivityItem }
  | { type: "card"; at: string; item: CardTx }
  | { type: "withdrawal"; at: string; item: Withdrawal };

const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 864e5);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
};

function Feed({
  account,
  sandbox,
  run,
  limit = 100,
  grouped,
  empty = "No activity yet. Add money to get started.",
}: {
  account: Account;
  sandbox: boolean;
  run: Run;
  limit?: number;
  grouped?: boolean;
  empty?: string;
}) {
  const feed = useMemo<FeedItem[]>(() => {
    const ledger: FeedItem[] = account.activity
      .filter((a) => a.kind !== "card.clearing" && a.kind !== "withdrawal")
      .map((item) => ({ type: "ledger", at: item.createdAt, item }));
    const cards: FeedItem[] = account.cardTransactions.map((item) => ({ type: "card", at: item.createdAt, item }));
    const outs: FeedItem[] = (account.withdrawals ?? []).map((item) => ({ type: "withdrawal", at: item.createdAt, item }));
    return [...ledger, ...cards, ...outs].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }, [account, limit]);

  if (feed.length === 0)
    return (
      <div className="flex flex-col items-center px-6 py-12 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.04] text-zinc-500">
          <ClockIcon />
        </span>
        <p className="mt-3 text-sm text-zinc-500">{empty}</p>
      </div>
    );

  const rows: React.ReactNode[] = [];
  let lastDay = "";
  for (const f of feed) {
    const day = dayLabel(f.at);
    if (grouped && day !== lastDay) {
      rows.push(
        <li key={`d-${day}`} className="px-6 pb-1 pt-5 text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-600">
          {day}
        </li>,
      );
      lastDay = day;
    }
    rows.push(
      f.type === "ledger" ? (
        <LedgerRow key={f.item.id} item={f.item} />
      ) : f.type === "card" ? (
        <CardRow key={f.item.id} tx={f.item} account={account} sandbox={sandbox} run={run} />
      ) : (
        <WithdrawalRow key={f.item.id} w={f.item} sandbox={sandbox} run={run} />
      ),
    );
  }
  return <ul className="mt-2">{rows}</ul>;
}

function WithdrawalRow({ w, sandbox, run }: { w: Withdrawal; sandbox: boolean; run: Run }) {
  const d = w.destination;
  const to =
    w.rail === "crypto"
      ? `To ${shortAddress(d.address ?? "")}`
      : `To ${d.accountName ?? "bank"} · ${d.iban ? `••${d.iban.slice(-4)}` : `••${(d.accountNumber ?? "").slice(-4)}`}`;
  const act = (action: "payout-complete" | "payout-fail") =>
    run(() => api("/api/sandbox", { action, payoutId: w.providerRef }), action === "payout-complete" ? "Withdrawal completed" : "Withdrawal rejected, money returned");
  return (
    <li className="px-6 py-3.5 transition hover:bg-white/[0.02]">
      <div className="flex items-center gap-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-400/10 text-sky-300">
          <ArrowUpIcon />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{w.rail === "crypto" ? "USDC sent" : `${w.currency} withdrawal`}</p>
          <p className="truncate text-xs text-zinc-500">
            {w.status === "pending" && <span className="text-amber-300">{w.rail === "crypto" ? "Confirming on chain" : "Processing"} · </span>}
            {w.status === "failed" && <span className="text-red-300">Failed, {(w.failureReason ?? "").replaceAll("_", " ")}, money returned · </span>}
            {to}
            {w.rail === "crypto" && w.providerRef?.startsWith("0x") && w.status !== "failed" && (
              <>
                {" · "}
                <a className="text-violet-300 hover:underline" href={`${EXPLORER}/tx/${w.providerRef}`} target="_blank" rel="noreferrer">
                  View on Basescan
                </a>
              </>
            )}
          </p>
        </div>
        <p className={cx("text-sm font-medium tabular", w.status === "failed" ? "text-zinc-600 line-through" : "text-white")}>
          {money(-Number(w.amount) / 10 ** (w.currency === "USDC" || w.currency === "EURC" ? 6 : 2), w.currency)}
        </p>
      </div>
      {sandbox && w.rail === "bank" && w.status === "pending" && w.providerRef && (
        <div className="mt-2.5 flex gap-2 pl-14">
          <button className="rounded-full bg-white px-3 py-1 text-xs font-medium text-zinc-950 hover:bg-zinc-200" onClick={() => act("payout-complete")}>
            Bank confirms
          </button>
          <button className="rounded-full border border-white/10 px-3 py-1 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]" onClick={() => act("payout-fail")}>
            Bank rejects
          </button>
        </div>
      )}
    </li>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function RowIcon({ tone, children }: { tone: "in" | "swap" | "card"; children: React.ReactNode }) {
  return (
    <span
      className={cx(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
        tone === "in" && "bg-emerald-400/10 text-emerald-300",
        tone === "swap" && "bg-violet-400/10 text-violet-300",
        tone === "card" && "bg-white/[0.06] text-zinc-300",
      )}
    >
      {children}
    </span>
  );
}

function LedgerRow({ item }: { item: ActivityItem }) {
  const isConvert = item.kind === "convert";
  const out = item.legs.find((l) => Number(l.amount) < 0);
  const inn = item.legs.find((l) => Number(l.amount) > 0);
  const title =
    item.kind === "deposit.fiat.completed"
      ? `${inn?.currency ?? ""} bank deposit`
      : item.kind === "deposit.crypto.confirmed"
        ? `${inn?.currency ?? "USDC"} received${item.metadata?.network === "solana" ? " on Solana" : ""}`
        : isConvert
          ? `${out?.currency} → ${inn?.currency}`
          : (item.description ?? item.kind);
  const sub =
    item.kind === "deposit.crypto.confirmed" && item.metadata?.from
      ? `From ${shortAddress(item.metadata.from)}`
      : isConvert && out
        ? `Sold ${money(out.amount, out.currency).replace("−", "")}`
        : when(item.createdAt);
  return (
    <li className="flex items-center gap-4 px-6 py-3.5 transition hover:bg-white/[0.02]">
      <RowIcon tone={isConvert ? "swap" : "in"}>{isConvert ? <SwapIcon /> : <ArrowDownIcon />}</RowIcon>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="truncate text-xs text-zinc-500">
          {sub}
          {item.metadata?.network === "solana" && item.metadata.txHash ? (
            <>
              {" · "}
              <a className="text-violet-300 hover:underline" href={`${SOLANA_EXPLORER}/tx/${item.metadata.txHash}?cluster=devnet`} target="_blank" rel="noreferrer">
                View on Solana Explorer
              </a>
            </>
          ) : (
            item.metadata?.txHash?.startsWith("0x") &&
            item.metadata.txHash.length > 20 && (
              <>
                {" · "}
                <a className="text-violet-300 hover:underline" href={`${EXPLORER}/tx/${item.metadata.txHash}`} target="_blank" rel="noreferrer">
                  View on Basescan
                </a>
              </>
            )
          )}
        </p>
      </div>
      {inn && (
        <p className={cx("text-sm font-medium tabular", isConvert ? "text-white" : "text-emerald-300")}>
          {money(inn.amount, inn.currency, { sign: true })}
        </p>
      )}
    </li>
  );
}

function CardRow({ tx, account, sandbox, run }: { tx: CardTx; account: Account; sandbox: boolean; run: Run }) {
  const amount = Number(tx.amountCents) / 100;
  const act = (action: "settle" | "void") =>
    run(
      () => api(`/api/users/${account.user.id}/purchases/${tx.id}`, { action }),
      action === "settle" ? "Purchase settled" : "Purchase cancelled",
    );
  return (
    <li className="px-6 py-3.5 transition hover:bg-white/[0.02]">
      <div className="flex items-center gap-4">
        <RowIcon tone="card">
          <span className="text-sm font-semibold">{tx.merchant.slice(0, 1).toUpperCase()}</span>
        </RowIcon>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{tx.merchant}</p>
          <p className="text-xs text-zinc-500">
            {tx.status === "pending" && <span className="text-amber-300">Pending · </span>}
            {tx.status === "declined" && <span className="text-red-300">Declined, {(tx.declineReason ?? "").replaceAll("_", " ").toLowerCase()} · </span>}
            {tx.status === "voided" && <span>Cancelled · </span>}
            {when(tx.createdAt)}
          </p>
          {tx.legs && tx.legs.length > 0 && tx.status !== "declined" && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {tx.legs.map((l) => (
                <span key={l.currency} className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] py-0.5 pl-0.5 pr-2 text-[11px] text-zinc-400 tabular">
                  <CurrencyBadge currency={l.currency} size="sm" />
                  {money(l.amount, l.currency)}
                </span>
              ))}
            </div>
          )}
        </div>
        <p
          className={cx(
            "text-sm font-medium tabular",
            tx.status === "declined" || tx.status === "voided" ? "text-zinc-600 line-through" : "text-white",
          )}
        >
          {money(-amount, "USD")}
        </p>
      </div>
      {sandbox && tx.status === "pending" && (
        <div className="mt-2.5 flex gap-2 pl-14">
          <button className="rounded-full bg-white px-3 py-1 text-xs font-medium text-zinc-950 hover:bg-zinc-200" onClick={() => act("settle")}>
            Merchant settles
          </button>
          <button className="rounded-full border border-white/10 px-3 py-1 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]" onClick={() => act("void")}>
            Merchant cancels
          </button>
        </div>
      )}
    </li>
  );
}

/* ---------- Modals ---------- */

function AddMoneyModal({
  open,
  initialTab,
  onClose,
  account,
  sandbox,
  run,
}: {
  open: boolean;
  initialTab: "bank" | "crypto";
  onClose: () => void;
  account: Account;
  sandbox: boolean;
  run: Run;
}) {
  const [tab, setTab] = useState<"bank" | "crypto">(initialTab);
  const [currency, setCurrency] = useState<(typeof FIAT)[number]>("AED");
  const [amount, setAmount] = useState("500");
  const [busy, setBusy] = useState(false);
  const details = account.depositInstructions.find((d) => d.currency === currency);
  const baseWallet = account.depositInstructions.find((d) => d.currency === "USDC")?.details.address ?? account.user.depositAddress;
  const [network, setNetwork] = useState<"base" | "solana">("base");
  const net = NETWORKS[network];
  const wallet = network === "base" ? baseWallet : account.user.solanaDepositAddress;

  return (
    <Modal open={open} onClose={onClose} title={tab === "bank" ? "Your bank details" : "Receive crypto"} subtitle="One account, with local details in every currency">
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "bank", label: "Bank transfer" },
          { value: "crypto", label: "Crypto" },
        ]}
      />

      {tab === "bank" ? (
        <div className="mt-5">
          <div className="grid grid-cols-3 gap-2">
            {FIAT.map((c) => (
              <button
                key={c}
                onClick={() => setCurrency(c)}
                className={cx(
                  "flex items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-sm font-medium transition",
                  currency === c ? "border-violet-400/50 bg-violet-400/10 text-white" : "border-white/[0.08] text-zinc-400 hover:border-white/20",
                )}
              >
                <CurrencyBadge currency={c} size="sm" />
                {c}
              </button>
            ))}
          </div>

          <p className="mt-4 px-1 text-xs text-zinc-500">
            {RAILS[currency]} Send from any bank account in your name.
          </p>
          {details ? (
            <div className="mt-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-1">
              <div className="divide-y divide-white/[0.06]">
                {Object.entries(details.details)
                  .filter(([k]) => k !== "note")
                  .map(([k, v]) => (
                    <CopyRow key={k} label={labelFor(k)} value={v} mono={k !== "bank"} />
                  ))}
                <CopyRow label="Account name" value={account.user.name} mono={false} />
              </div>
            </div>
          ) : (
            <div className="mt-4 flex items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-white/[0.03] py-8 text-sm text-zinc-500">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-600 border-t-zinc-200" />
              Preparing your {currency} details…
            </div>
          )}

          {sandbox && details && (
            <div className="mt-4 rounded-2xl border border-dashed border-amber-300/25 bg-amber-300/[0.04] p-4">
              <p className="text-xs font-medium text-amber-200">Sandbox: pretend a transfer arrived</p>
              <div className="mt-3 flex gap-2">
                <input className={inputClass} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
                <Button
                  busy={busy}
                  onClick={async () => {
                    setBusy(true);
                    const ok = await run(
                      () => api("/api/sandbox", { action: "deposit", customerId: account.user.providerCustomerId, currency, amount }),
                      `${money(amount, currency)} received`,
                    );
                    setBusy(false);
                    if (ok) onClose();
                  }}
                >
                  Receive
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-5">
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(NETWORKS) as (keyof typeof NETWORKS)[]).map((n) => (
              <button
                key={n}
                onClick={() => setNetwork(n)}
                className={cx(
                  "flex items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-sm font-medium transition",
                  network === n ? "border-violet-400/50 bg-violet-400/10 text-white" : "border-white/[0.08] text-zinc-400 hover:border-white/20",
                )}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: NETWORKS[n].color }} />
                {NETWORKS[n].name}
              </button>
            ))}
          </div>
          {wallet ? (
            <>
              <div className="mt-3 flex items-center gap-4 rounded-2xl border border-white/[0.06] p-4" style={{ background: `linear-gradient(135deg, ${net.color}26, transparent)` }}>
                <CurrencyBadge currency="USDC" />
                <div>
                  <p className="text-sm font-medium">USDC on {net.full}</p>
                  <p className="text-xs text-zinc-500">{net.timing}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-col items-center gap-4 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-4 sm:flex-row sm:items-center">
                <QrCode value={wallet} label={`QR code of your USDC deposit address on ${net.name}`} />
                <div className="w-full min-w-0 flex-1">
                  <CopyRow label={`Your ${net.name} deposit address`} value={wallet} wrap />
                  <p className="mt-1 text-xs text-zinc-500">Scan with any wallet app, then pick USDC on {net.full} as the token and network.</p>
                </div>
              </div>
              <p className="mt-3 flex items-start gap-2 px-1 text-xs text-zinc-500">
                <ShieldIcon />
                Held by Amper, like your bank balance. USDC on Base and Solana add up to one USDC balance.
              </p>
              <ol className="mt-5 space-y-3 text-sm text-zinc-400">
                {[
                  <>
                    Send USDC on {net.full} from any wallet, or get free test USDC from{" "}
                    <a className="text-violet-300 hover:underline" href="https://faucet.circle.com/" target="_blank" rel="noreferrer">
                      Circle&apos;s faucet
                    </a>{" "}
                    (pick {net.faucet}).
                  </>,
                  <>Amper watches the chain and credits your USDC balance automatically.</>,
                  <>Only send USDC on {net.name} to this address. Other tokens or networks won&apos;t be credited.</>,
                ].map((t, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[11px] text-zinc-300">{i + 1}</span>
                    <span>{t}</span>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p className="text-sm text-zinc-500">
              Your deposit address appears once your identity is verified.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

const NETWORKS = {
  base: { name: "Base", full: "Base Sepolia", faucet: "Base Sepolia", color: "#0052ff", timing: "Credited after 2 confirmations, about 4 seconds" },
  solana: { name: "Solana", full: "Solana devnet", faucet: "Solana Devnet", color: "#9945ff", timing: "Credited once finalized, about 15 seconds" },
} as const;

const RAILS: Record<(typeof FIAT)[number], string> = {
  AED: "Local UAE transfer to your Amper IBAN, usually instant.",
  USD: "ACH or wire to your US account, 1 to 3 business days.",
  EUR: "SEPA or SEPA Instant to your European IBAN.",
};

function labelFor(key: string) {
  return (
    { iban: "IBAN", bic: "BIC / SWIFT", bank: "Bank", accountNumber: "Account number", routingNumber: "Routing number" }[key] ?? key
  );
}

function ConvertModal({ open, onClose, account, run }: { open: boolean; onClose: () => void; account: Account; run: Run }) {
  const [from, setFrom] = useState("AED");
  const [to, setTo] = useState("USDC");
  const [amount, setAmount] = useState("100");
  const [quote, setQuote] = useState<{ amountOut: string; rate: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const available = account.balances.find((b) => b.currency === from)?.available ?? "0";
  const key = `${from}-${to}-${amount}`;

  useEffect(() => {
    if (!open || from === to || !(Number(amount) > 0)) return;
    let cancelled = false;
    const t = setTimeout(() => {
      api<{ amountOut: string; rate: string }>(`/api/quote?from=${from}&to=${to}&amount=${amount}`)
        .then((q) => !cancelled && setQuote({ ...q, key }))
        .catch(() => !cancelled && setQuote(null));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [open, from, to, amount, key]);

  const liveQuote = quote?.key === key ? quote : null;

  return (
    <Modal open={open} onClose={onClose} title="Convert" subtitle="Between currencies and stablecoins">
      <div className="space-y-1.5">
        <div className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-5">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>You pay</span>
            <button className="rounded-full bg-white/[0.06] px-2.5 py-0.5 hover:text-white" onClick={() => setAmount(available)}>
              Max {money(available, from)}
            </button>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <input
              className="w-full bg-transparent text-3xl font-semibold tracking-tight text-white outline-none tabular"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
            />
            <CurrencySelect value={from} onChange={setFrom} />
          </div>
        </div>
        <div className="relative z-10 flex justify-center">
          <button
            className="-my-5 rounded-2xl border-4 border-[#111017] bg-[#1d1b26] p-2.5 text-zinc-300 transition hover:rotate-180 hover:text-white"
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
            aria-label="Swap"
          >
            <SwapVerticalIcon />
          </button>
        </div>
        <div className="rounded-3xl bg-white/[0.05] p-5">
          <p className="text-xs text-zinc-500">You receive</p>
          <div className="mt-3 flex items-center gap-3">
            <p className="w-full text-3xl font-semibold tracking-tight text-white tabular">
              {from === to ? "—" : liveQuote ? Number(liveQuote.amountOut).toLocaleString("en-US", { maximumFractionDigits: 2 }) : "…"}
            </p>
            <CurrencySelect value={to} onChange={setTo} />
          </div>
        </div>
      </div>
      <div className="mt-4 flex items-center justify-between rounded-2xl border border-white/[0.06] px-4 py-3 text-xs">
        <span className="text-zinc-500">Rate</span>
        <span className="text-zinc-300 tabular">{liveQuote && from !== to ? `1 ${from} = ${Number(liveQuote.rate).toFixed(4)} ${to}` : "—"}</span>
      </div>
      <Button
        variant="accent"
        className="mt-4 w-full py-3.5"
        busy={busy}
        disabled={from === to || !(Number(amount) > 0)}
        onClick={async () => {
          setBusy(true);
          const ok = await run(
            () => api(`/api/users/${account.user.id}/convert`, { from, to, amount }),
            `Converted ${money(amount, from)} to ${to}`,
          );
          setBusy(false);
          if (ok) onClose();
        }}
      >
        Convert
      </Button>
    </Modal>
  );
}

function CurrencySelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative flex shrink-0 items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] py-1 pl-1 pr-8 hover:border-white/20">
      <CurrencyBadge currency={value} size="sm" />
      <span className="text-sm font-medium">{value}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="absolute inset-0 cursor-pointer opacity-0"
        aria-label="Currency"
      >
        {ALL.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-zinc-400">▼</span>
    </div>
  );
}

function SendModal({ open, onClose, account, run }: { open: boolean; onClose: () => void; account: Account; run: Run }) {
  const [tab, setTab] = useState<"bank" | "crypto">("bank");
  const [currency, setCurrency] = useState<(typeof FIAT)[number]>("AED");
  const [amount, setAmount] = useState("");
  const [accountName, setAccountName] = useState(account.user.name);
  const [iban, setIban] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [routingNumber, setRoutingNumber] = useState("");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const cur = tab === "crypto" ? "USDC" : currency;
  const available = account.balances.find((b) => b.currency === cur)?.available ?? "0";
  const ready =
    Number(amount) > 0 &&
    (tab === "crypto" ? /^0x[0-9a-fA-F]{40}$/.test(address) : currency === "USD" ? accountNumber && routingNumber : iban.length > 10);

  return (
    <Modal open={open} onClose={onClose} title="Send money" subtitle="To a bank account or any wallet">
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "bank", label: "To a bank" },
          { value: "crypto", label: "To a wallet" },
        ]}
      />
      <div className="mt-5 space-y-3">
        {tab === "bank" && (
          <div className="grid grid-cols-3 gap-2">
            {FIAT.map((c) => (
              <button
                key={c}
                onClick={() => setCurrency(c)}
                className={cx(
                  "flex items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-sm font-medium transition",
                  currency === c ? "border-violet-400/50 bg-violet-400/10 text-white" : "border-white/[0.08] text-zinc-400 hover:border-white/20",
                )}
              >
                <CurrencyBadge currency={c} size="sm" />
                {c}
              </button>
            ))}
          </div>
        )}
        <div className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-5">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Amount</span>
            <button className="rounded-full bg-white/[0.06] px-2.5 py-0.5 hover:text-white" onClick={() => setAmount(available)}>
              Max {money(available, cur)}
            </button>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <input
              className="w-full bg-transparent text-3xl font-semibold tracking-tight text-white outline-none tabular placeholder:text-zinc-700"
              value={amount}
              placeholder="0.00"
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
            />
            <span className="flex shrink-0 items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] py-1 pl-1 pr-3 text-sm font-medium">
              <CurrencyBadge currency={cur} size="sm" />
              {cur}
            </span>
          </div>
        </div>
        {tab === "crypto" ? (
          <>
            <Field label="Wallet address (Base Sepolia)">
              <input className={cx(inputClass, "font-mono")} value={address} onChange={(e) => setAddress(e.target.value.trim())} placeholder="0x…" />
            </Field>
            <p className="px-1 text-xs text-zinc-500">Only send to a wallet that supports USDC on Base. Amper pays the network fee.</p>
          </>
        ) : (
          <>
            <Field label="Account holder">
              <input className={inputClass} value={accountName} onChange={(e) => setAccountName(e.target.value)} />
            </Field>
            {currency === "USD" ? (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Account number">
                  <input className={cx(inputClass, "font-mono")} value={accountNumber} onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ""))} />
                </Field>
                <Field label="Routing number">
                  <input className={cx(inputClass, "font-mono")} value={routingNumber} maxLength={9} onChange={(e) => setRoutingNumber(e.target.value.replace(/\D/g, ""))} />
                </Field>
              </div>
            ) : (
              <Field label={currency === "AED" ? "UAE IBAN" : "IBAN"}>
                <input
                  className={cx(inputClass, "font-mono")}
                  value={iban}
                  onChange={(e) => setIban(e.target.value.toUpperCase())}
                  placeholder={currency === "AED" ? "AE07 0331 2345 6789 0123 456" : "DE89 3704 0044 0532 0130 00"}
                />
              </Field>
            )}
          </>
        )}
      </div>
      <Button
        variant="accent"
        className="mt-6 w-full py-3.5"
        busy={busy}
        disabled={!ready}
        onClick={async () => {
          setBusy(true);
          const destination =
            tab === "crypto" ? { address } : currency === "USD" ? { accountName, accountNumber, routingNumber } : { accountName, iban };
          const ok = await run(
            () => api(`/api/users/${account.user.id}/withdrawals`, { rail: tab, currency: cur, amount, destination }),
            tab === "crypto" ? `Sending ${money(amount, cur)}` : `${money(amount, cur)} withdrawal started`,
          );
          setBusy(false);
          if (ok) onClose();
        }}
      >
        Send {Number(amount) > 0 ? money(amount, cur) : ""}
      </Button>
    </Modal>
  );
}

function PurchaseModal({ open, onClose, account, run }: { open: boolean; onClose: () => void; account: Account; run: Run }) {
  const [merchant, setMerchant] = useState("Blue Bottle Coffee");
  const [amount, setAmount] = useState("12.50");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ amount: string; data: SpendPreview } | null>(null);
  const card = account.cards[0];
  const userId = account.user.id;
  const balancesKey = account.balances.map((b) => b.available).join();

  const validAmount = /^\d+(\.\d{1,2})?$/.test(amount) && Number(amount) > 0;

  useEffect(() => {
    if (!open || !validAmount) return;
    let live = true;
    const t = setTimeout(() => {
      api<SpendPreview>(`/api/users/${userId}/spend-preview?amount=${amount}`)
        .then((data) => live && setPreview({ amount, data }))
        .catch(() => live && setPreview(null));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [open, amount, validAmount, userId, balancesKey]);

  if (!card) return null;
  return (
    <Modal open={open} onClose={onClose} title="Test purchase" subtitle={`Sandbox purchase on card •••• ${card.last4}`}>
      <div className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-5 text-center">
        <p className="text-xs text-zinc-500">Amount</p>
        <div className="mt-1 flex items-center justify-center text-4xl font-semibold tracking-tight">
          <span className="text-zinc-500">$</span>
          <input
            className="w-40 bg-transparent text-center text-white outline-none tabular"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            aria-label="Amount in USD"
          />
        </div>
      </div>
      <div className="mt-4 space-y-3">
        <Field label="Merchant">
          <input className={inputClass} value={merchant} maxLength={25} onChange={(e) => setMerchant(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          {[
            ["Careem", "18.00"],
            ["Noon", "64.90"],
            ["Spotify", "11.99"],
            ["Emirates", "940.00"],
          ].map(([m, a]) => (
            <button
              key={m}
              className="rounded-full border border-white/10 px-3 py-1.5 text-xs text-zinc-300 hover:border-white/25 hover:text-white"
              onClick={() => {
                setMerchant(m);
                setAmount(a);
              }}
            >
              {m} · ${a}
            </button>
          ))}
        </div>
      </div>
      {validAmount && preview?.amount === amount && <SpendBreakdown preview={preview.data} spendable={account.summary.spendable} />}
      <Button
        variant="accent"
        className="mt-6 w-full py-3.5"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          let status = "";
          const ok = await run(async () => {
            const tx = await api<CardTx>(`/api/users/${account.user.id}/purchases`, { cardId: card.id, merchant, amount });
            status = tx.status;
            if (tx.status === "declined") throw new Error(`Declined: ${(tx.declineReason ?? "").replaceAll("_", " ").toLowerCase()}`);
          }, "Purchase approved, funds on hold");
          setBusy(false);
          if (ok || status === "declined") onClose();
        }}
      >
        Pay {money(amount || "0", "USD")}
      </Button>
    </Modal>
  );
}

/** Which balances a purchase will draw from, in spend order, before the user pays. */
function SpendBreakdown({ preview, spendable }: { preview: SpendPreview; spendable: string }) {
  if (!preview.covered)
    return (
      <div className="mt-4 rounded-2xl border border-red-400/20 bg-red-400/[0.06] px-4 py-3 text-xs text-red-200">
        Not enough across all your balances. Your card can spend up to {money(spendable, "USD")} in total, so this would be declined.
      </div>
    );
  const split = preview.legs.length > 1;
  return (
    <div className="mt-4 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3">
      <p className="text-xs text-zinc-500">{split ? "No single balance covers this, so it's split:" : "Paid from"}</p>
      <ul className="mt-2 space-y-1.5">
        {preview.legs.map((l) => (
          <li key={l.currency} className="flex items-center gap-2 text-sm">
            <CurrencyBadge currency={l.currency} size="sm" />
            <span className="flex-1 tabular">{money(l.amount, l.currency)}</span>
            <span className="text-xs text-zinc-500 tabular">{money(Number(l.usdCents) / 100, "USD")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- Icons ---------- */

const icon = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

function PlusIcon() {
  return <svg {...icon}><path d="M12 5v14M5 12h14" /></svg>;
}
function SwapIcon() {
  return <svg {...icon} width={18} height={18}><path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" /></svg>;
}
function SwapVerticalIcon() {
  return <svg {...icon} width={18} height={18}><path d="M8 3v18M4 7l4-4 4 4M16 21V3M20 17l-4 4-4-4" /></svg>;
}
function CardIcon() {
  return <svg {...icon}><rect x="2" y="5" width="20" height="14" rx="3" /><path d="M2 10h20" /></svg>;
}
function ArrowUpIcon() {
  return <svg {...icon} width={18} height={18}><path d="M12 19V5M6 11l6-6 6 6" /></svg>;
}
function ArrowDownIcon() {
  return <svg {...icon} width={18} height={18}><path d="M12 5v14M6 13l6 6 6-6" /></svg>;
}
function ArrowRightIcon() {
  return <svg {...icon} width={16} height={16}><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
}
function ShieldIcon() {
  return <svg {...icon} width={18} height={18}><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" /><path d="M9 12l2 2 4-4" /></svg>;
}
function ChevronIcon({ up }: { up?: boolean }) {
  return <svg {...icon} width={16} height={16}><path d={up ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} /></svg>;
}
function ClockIcon() {
  return <svg {...icon}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
}
