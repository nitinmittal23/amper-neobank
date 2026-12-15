"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { PRIVY_ENABLED, useAuth, type Auth as AuthState } from "./auth";
import {
  Button,
  CopyRow,
  CurrencyBadge,
  CURRENCY_META,
  cx,
  Field,
  inputClass,
  Logo,
  Modal,
  money,
  Panel,
  Segmented,
  shortAddress,
  Toast,
} from "./ui";

const EXPLORER = "https://sepolia.basescan.org";
const FIAT = ["AED", "USD", "EUR"] as const;
const CRYPTO = ["USDC", "EURC"] as const;
const ALL = [...FIAT, ...CRYPTO];

type Balance = { currency: string; kind: string; ledger: string; held: string; available: string; usdValue: string };
type Instructions = { id: string; currency: string; provider: string; details: Record<string, string> };
type Card = { id: string; providerCardId: string; last4: string; status: string; provider: string };
type CardTx = {
  id: string;
  merchant: string;
  amountCents: string;
  status: "pending" | "settled" | "voided" | "declined";
  declineReason: string | null;
  createdAt: string;
};
type ActivityItem = {
  id: string;
  kind: string;
  description: string | null;
  createdAt: string;
  metadata: { txHash?: string; from?: string } | null;
  legs: { amount: string; currency: string }[];
};
type Account = {
  user: { id: string; name: string; email: string; kycStatus: string; providerCustomerId: string; walletAddress: string | null };
  balances: Balance[];
  depositInstructions: Instructions[];
  cards: Card[];
  cardTransactions: CardTx[];
  activity: ActivityItem[];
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

export function Dashboard({ sandbox }: { sandbox: boolean }) {
  const auth = useAuth();
  const { userId } = auth;
  const [account, setAccount] = useState<Account | null>(null);
  const [version, setVersion] = useState(0);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const [modal, setModal] = useState<null | "add" | "convert" | "purchase">(null);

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
  const wallet = account?.user.walletAddress;
  useEffect(() => {
    if (!wallet) return;
    const tick = async () => {
      try {
        const { credited } = await api<{ credited: number }>("/api/chain/sync", {});
        if (credited > 0) {
          notify(`USDC deposit received`);
          refresh();
        }
      } catch {
        // The chain is unreachable for now; try again on the next tick.
      }
    };
    tick();
    const t = setInterval(tick, 8000);
    return () => clearInterval(t);
  }, [wallet, notify, refresh]);

  const run = useCallback(
    async (fn: () => Promise<unknown>, done?: string) => {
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

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-zinc-200/70 bg-[#f5f5f3]/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
          <Logo />
          {signedIn && account && (
            <div className="flex items-center gap-2">
              {sandbox && (
                <span className="hidden rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 sm:inline">Sandbox</span>
              )}
              {account.user.walletAddress && (
                <a
                  href={`${EXPLORER}/address/${account.user.walletAddress}`}
                  target="_blank"
                  rel="noreferrer"
                  className="hidden rounded-full border border-zinc-200 bg-white px-3 py-1.5 font-mono text-xs text-zinc-600 hover:border-zinc-300 sm:inline"
                >
                  {shortAddress(account.user.walletAddress)}
                </a>
              )}
              <Button
                variant="ghost"
                onClick={async () => {
                  await auth.logout();
                  setAccount(null);
                }}
              >
                Sign out
              </Button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-8">
        {!auth.ready || (userId && !signedIn) ? (
          <Loading />
        ) : !signedIn ? (
          <SignIn auth={auth} notify={notify} />
        ) : (
          <Home account={account!} sandbox={sandbox} run={run} openModal={setModal} />
        )}
      </main>

      {account && signedIn && (
        <>
          <AddMoneyModal open={modal === "add"} onClose={() => setModal(null)} account={account} sandbox={sandbox} run={run} />
          <ConvertModal open={modal === "convert"} onClose={() => setModal(null)} account={account} run={run} />
          <PurchaseModal open={modal === "purchase"} onClose={() => setModal(null)} account={account} run={run} />
        </>
      )}
      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}

function Loading() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-zinc-400">
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900" />
      <p className="text-sm">Loading Amper…</p>
    </div>
  );
}

/* ---------- Sign in ---------- */

function SignIn({ auth, notify }: { auth: AuthState; notify: Notify }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="mx-auto grid max-w-5xl items-center gap-10 py-10 lg:grid-cols-2">
      <div>
        <p className="text-sm font-medium text-indigo-600">Fiat &amp; crypto in one account</p>
        <h1 className="mt-3 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          Hold dirhams, dollars, euros and stablecoins. Spend them anywhere.
        </h1>
        <ul className="mt-8 space-y-3 text-zinc-600">
          {[
            "Local bank details in AED, USD and EUR",
            "Your own wallet for USDC on Base",
            "Convert between any two balances in seconds",
            "A virtual card that spends your balance",
          ].map((t) => (
            <li key={t} className="flex items-center gap-3">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-zinc-900 text-[10px] text-white">✓</span>
              {t}
            </li>
          ))}
        </ul>
      </div>

      <Panel flush className="p-8">
        {auth.userId ? (
          <p className="text-sm text-zinc-500">Opening your account…</p>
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
              <h2 className="text-xl font-semibold tracking-tight">Open your account</h2>
              <p className="mt-1 text-sm text-zinc-500">
                {PRIVY_ENABLED ? "Sign in with your email. We create your wallet automatically." : "Local mode: no Privy keys set."}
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
            <Button className="w-full py-3" busy={busy} disabled={!PRIVY_ENABLED && (!name || !email)}>
              {PRIVY_ENABLED ? "Continue with email" : "Create account"}
            </Button>
            <p className="text-center text-xs text-zinc-400">Sandbox prototype. No real money moves.</p>
          </form>
        )}
      </Panel>
    </div>
  );
}

/* ---------- Home ---------- */

function Home({
  account,
  sandbox,
  run,
  openModal,
}: {
  account: Account;
  sandbox: boolean;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
  openModal: (m: "add" | "convert" | "purchase") => void;
}) {
  const { user, balances } = account;
  const kycApproved = user.kycStatus === "approved";
  const total = balances.reduce((s, b) => s + Number(b.usdValue), 0);
  const firstName = user.name.split(" ")[0];

  return (
    <div className="space-y-6">
      {!kycApproved && (
        <div className="flex flex-col gap-4 rounded-3xl border border-amber-200 bg-amber-50 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-semibold text-amber-950">Verify your identity to open accounts</p>
            <p className="text-sm text-amber-800">
              Your KYC provider confirms this by webhook. {sandbox && "In sandbox you can approve it yourself."}
            </p>
          </div>
          {sandbox && (
            <Button
              onClick={() => run(() => api("/api/sandbox", { action: "approve-kyc", customerId: user.providerCustomerId }), "Identity verified")}
            >
              Approve KYC
            </Button>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="relative overflow-hidden rounded-3xl bg-zinc-900 p-7 text-white shadow-xl">
            <div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-indigo-500/30 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 left-10 h-56 w-56 rounded-full bg-emerald-400/20 blur-3xl" />
            <p className="relative text-sm text-zinc-400">Good to see you, {firstName}</p>
            <p className="relative mt-6 text-sm text-zinc-400">Total balance</p>
            <p className="relative mt-1 text-4xl font-semibold tracking-tight tabular sm:text-5xl">{money(total, "USD")}</p>
            <p className="relative mt-1 text-xs text-zinc-500">Across all accounts, at indicative rates</p>
            <div className="relative mt-7 flex flex-wrap gap-2">
              <Button variant="light" disabled={!kycApproved} onClick={() => openModal("add")}>
                <PlusIcon /> Add money
              </Button>
              <Button variant="light" disabled={!kycApproved} onClick={() => openModal("convert")}>
                <SwapIcon /> Convert
              </Button>
              {sandbox && account.cards[0] && (
                <Button variant="light" onClick={() => openModal("purchase")}>
                  <CardIcon /> Test purchase
                </Button>
              )}
            </div>
          </div>

          <AccountsGrid title="Currencies" balances={FIAT.map((c) => balances.find((b) => b.currency === c)!).filter(Boolean)} />
          <AccountsGrid title="Stablecoins" subtitle="Held on Base" balances={CRYPTO.map((c) => balances.find((b) => b.currency === c)!).filter(Boolean)} />
        </div>

        <div className="space-y-6">
          <CardPanel account={account} run={run} kycApproved={kycApproved} />
          <ActivityPanel account={account} sandbox={sandbox} run={run} />
        </div>
      </div>
    </div>
  );
}

function AccountsGrid({ title, subtitle, balances }: { title: string; subtitle?: string; balances: Balance[] }) {
  return (
    <div>
      <div className="mb-3 flex items-baseline gap-2 px-1">
        <h2 className="font-semibold tracking-tight">{title}</h2>
        {subtitle && <span className="text-xs text-zinc-400">{subtitle}</span>}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {balances.map((b) => (
          <div key={b.currency} className="rounded-2xl border border-zinc-200/80 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-3">
              <CurrencyBadge currency={b.currency} />
              <div className="min-w-0">
                <p className="text-sm font-medium">{CURRENCY_META[b.currency]?.name ?? b.currency}</p>
                <p className="text-xs text-zinc-400">{b.currency}</p>
              </div>
            </div>
            <p className="mt-4 text-xl font-semibold tracking-tight tabular">{money(b.available, b.currency)}</p>
            <p className={cx("mt-0.5 text-xs tabular", Number(b.held) > 0 ? "text-amber-600" : "text-zinc-400")}>
              {Number(b.held) > 0 ? `${money(b.held, b.currency)} on hold` : "Available"}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- Card ---------- */

function CardPanel({
  account,
  run,
  kycApproved,
}: {
  account: Account;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
  kycApproved: boolean;
}) {
  const card = account.cards[0];
  const usdc = account.balances.find((b) => b.currency === "USDC");
  const [busy, setBusy] = useState(false);
  return (
    <Panel>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-semibold tracking-tight">Card</h2>
        {card && <span className="text-xs text-zinc-400">{card.provider === "lithic" ? "Lithic sandbox" : "Mock issuer"}</span>}
      </div>
      {card ? (
        <>
          <div className="relative aspect-[1.586] overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-600 via-indigo-700 to-zinc-900 p-5 text-white shadow-lg">
            <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/10 blur-2xl" />
            <div className="flex items-start justify-between">
              <span className="text-lg font-semibold">&amp; Amper</span>
              <span className="rounded-md bg-white/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider">Virtual</span>
            </div>
            <div className="absolute bottom-5 left-5 right-5 flex items-end justify-between">
              <div>
                <p className="font-mono text-base tracking-[0.2em]">•••• {card.last4}</p>
                <p className="mt-1 text-[11px] text-white/60">Spends from USDC</p>
              </div>
              <p className="text-lg font-bold italic tracking-tight">VISA</p>
            </div>
          </div>
          <p className="mt-3 text-sm text-zinc-500">
            Available to spend <span className="font-medium text-zinc-900 tabular">{money(usdc?.available ?? "0", "USD")}</span>
          </p>
        </>
      ) : (
        <div className="rounded-2xl border border-dashed border-zinc-300 p-6 text-center">
          <p className="text-sm text-zinc-500">A virtual card that spends your USDC balance.</p>
          <Button
            className="mt-4"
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
        </div>
      )}
    </Panel>
  );
}

/* ---------- Activity ---------- */

type FeedItem =
  | { type: "ledger"; at: string; item: ActivityItem }
  | { type: "card"; at: string; item: CardTx };

function ActivityPanel({
  account,
  sandbox,
  run,
}: {
  account: Account;
  sandbox: boolean;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
}) {
  const feed = useMemo<FeedItem[]>(() => {
    const ledger: FeedItem[] = account.activity
      .filter((a) => a.kind !== "card.clearing")
      .map((item) => ({ type: "ledger", at: item.createdAt, item }));
    const cards: FeedItem[] = account.cardTransactions.map((item) => ({ type: "card", at: item.createdAt, item }));
    return [...ledger, ...cards].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 25);
  }, [account]);

  return (
    <Panel flush className="pb-2">
      <h2 className="px-6 pt-6 font-semibold tracking-tight">Activity</h2>
      {feed.length === 0 ? (
        <p className="px-6 pb-6 pt-3 text-sm text-zinc-500">No activity yet. Add money to get started.</p>
      ) : (
        <ul className="mt-2 divide-y divide-zinc-100">
          {feed.map((f) =>
            f.type === "ledger" ? (
              <LedgerRow key={f.item.id} item={f.item} />
            ) : (
              <CardRow key={f.item.id} tx={f.item} account={account} sandbox={sandbox} run={run} />
            ),
          )}
        </ul>
      )}
    </Panel>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function LedgerRow({ item }: { item: ActivityItem }) {
  const isConvert = item.kind === "convert";
  const out = item.legs.find((l) => Number(l.amount) < 0);
  const inn = item.legs.find((l) => Number(l.amount) > 0);
  const title =
    item.kind === "deposit.fiat.completed"
      ? "Bank deposit"
      : item.kind === "deposit.crypto.confirmed"
        ? "USDC received"
        : isConvert
          ? `${out?.currency} → ${inn?.currency}`
          : (item.description ?? item.kind);
  const sub =
    item.kind === "deposit.crypto.confirmed" && item.metadata?.from
      ? `From ${shortAddress(item.metadata.from)}`
      : isConvert && out
        ? money(out.amount, out.currency)
        : when(item.createdAt);
  return (
    <li className="flex items-center gap-3 px-6 py-3.5">
      <span
        className={cx(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
          isConvert ? "bg-indigo-50 text-indigo-600" : "bg-emerald-50 text-emerald-600",
        )}
      >
        {isConvert ? <SwapIcon /> : <ArrowDownIcon />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="truncate text-xs text-zinc-400">
          {sub}
          {item.metadata?.txHash?.startsWith("0x") && item.metadata.txHash.length > 20 && (
            <>
              {" · "}
              <a className="text-indigo-600 hover:underline" href={`${EXPLORER}/tx/${item.metadata.txHash}`} target="_blank" rel="noreferrer">
                View tx
              </a>
            </>
          )}
        </p>
      </div>
      {inn && <p className="text-sm font-medium text-emerald-600 tabular">{money(inn.amount, inn.currency, { sign: true })}</p>}
    </li>
  );
}

function CardRow({
  tx,
  account,
  sandbox,
  run,
}: {
  tx: CardTx;
  account: Account;
  sandbox: boolean;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
}) {
  const amount = Number(tx.amountCents) / 100;
  const act = (action: "settle" | "void") =>
    run(
      () => api(`/api/users/${account.user.id}/purchases/${tx.id}`, { action }),
      action === "settle" ? "Purchase settled" : "Purchase cancelled",
    );
  return (
    <li className="px-6 py-3.5">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-600">
          <CardIcon />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{tx.merchant}</p>
          <p className="text-xs text-zinc-400">
            {tx.status === "pending" && <span className="text-amber-600">Pending · </span>}
            {tx.status === "declined" && <span className="text-red-600">Declined ({(tx.declineReason ?? "").replaceAll("_", " ")}) · </span>}
            {tx.status === "voided" && <span>Cancelled · </span>}
            {when(tx.createdAt)}
          </p>
        </div>
        <p
          className={cx(
            "text-sm font-medium tabular",
            tx.status === "declined" || tx.status === "voided" ? "text-zinc-400 line-through" : "text-zinc-900",
          )}
        >
          {money(-amount, "USD")}
        </p>
      </div>
      {sandbox && tx.status === "pending" && (
        <div className="mt-2 flex gap-2 pl-12">
          <button className="rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-800" onClick={() => act("settle")}>
            Merchant settles
          </button>
          <button className="rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium hover:bg-zinc-50" onClick={() => act("void")}>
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
  onClose,
  account,
  sandbox,
  run,
}: {
  open: boolean;
  onClose: () => void;
  account: Account;
  sandbox: boolean;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
}) {
  const [tab, setTab] = useState<"bank" | "crypto">("bank");
  const [currency, setCurrency] = useState<(typeof FIAT)[number]>("AED");
  const [amount, setAmount] = useState("500");
  const [busy, setBusy] = useState(false);
  const details = account.depositInstructions.find((d) => d.currency === currency);
  const wallet = account.user.walletAddress;

  return (
    <Modal open={open} onClose={onClose} title="Add money" subtitle="By bank transfer or from any crypto wallet">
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
          <div className="flex gap-2">
            {FIAT.map((c) => (
              <button
                key={c}
                onClick={() => setCurrency(c)}
                className={cx(
                  "flex flex-1 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition",
                  currency === c ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 hover:border-zinc-300",
                )}
              >
                {c}
              </button>
            ))}
          </div>

          {details ? (
            <div className="mt-4 rounded-2xl bg-zinc-50 px-4 py-1">
              <div className="divide-y divide-zinc-200/70">
                {Object.entries(details.details)
                  .filter(([k]) => k !== "note")
                  .map(([k, v]) => (
                    <CopyRow key={k} label={labelFor(k)} value={v} mono={k !== "bank"} />
                  ))}
                <CopyRow label="Account name" value={account.user.name} mono={false} />
              </div>
            </div>
          ) : (
            <Button
              variant="secondary"
              className="mt-4 w-full"
              busy={busy}
              onClick={async () => {
                setBusy(true);
                await run(() => api(`/api/users/${account.user.id}/deposit-instructions`, { currency }), `${currency} account opened`);
                setBusy(false);
              }}
            >
              Open {CURRENCY_META[currency].name} account
            </Button>
          )}

          {sandbox && details && (
            <div className="mt-5 rounded-2xl border border-dashed border-amber-300 bg-amber-50/50 p-4">
              <p className="text-xs font-medium text-amber-800">Sandbox: pretend a transfer arrived</p>
              <div className="mt-2 flex gap-2">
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
          {wallet ? (
            <>
              <div className="rounded-2xl bg-zinc-50 px-4 py-1">
                <div className="divide-y divide-zinc-200/70">
                  <CopyRow label="Your USDC address" value={wallet} />
                  <CopyRow label="Network" value="Base Sepolia (testnet)" mono={false} />
                </div>
              </div>
              <ol className="mt-4 space-y-2 text-sm text-zinc-600">
                <li>
                  1. Send USDC on Base Sepolia from any wallet, or get free test USDC from{" "}
                  <a className="text-indigo-600 hover:underline" href="https://faucet.circle.com/" target="_blank" rel="noreferrer">
                    Circle&apos;s faucet
                  </a>
                  .
                </li>
                <li>2. We credit your balance after 2 block confirmations, usually within 10 seconds.</li>
                <li>3. Only send USDC on Base. Other tokens or networks won&apos;t be credited.</li>
              </ol>
            </>
          ) : (
            <p className="text-sm text-zinc-500">
              Sign in with Privy to get your own wallet address. In local mode, crypto deposits can only be simulated.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

function labelFor(key: string) {
  return (
    { iban: "IBAN", bic: "BIC / SWIFT", bank: "Bank", accountNumber: "Account number", routingNumber: "Routing number" }[key] ?? key
  );
}

function ConvertModal({
  open,
  onClose,
  account,
  run,
}: {
  open: boolean;
  onClose: () => void;
  account: Account;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
}) {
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
      <div className="space-y-2">
        <div className="rounded-2xl border border-zinc-200 p-4">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>You pay</span>
            <button className="hover:text-zinc-900" onClick={() => setAmount(available)}>
              Available {money(available, from)}
            </button>
          </div>
          <div className="mt-2 flex items-center gap-3">
            <input
              className="w-full bg-transparent text-2xl font-semibold tracking-tight outline-none tabular"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
            />
            <CurrencySelect value={from} onChange={setFrom} />
          </div>
        </div>
        <div className="flex justify-center">
          <button
            className="-my-4 z-10 rounded-full border border-zinc-200 bg-white p-2 text-zinc-500 shadow-sm hover:text-zinc-900"
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
            aria-label="Swap"
          >
            <SwapIcon />
          </button>
        </div>
        <div className="rounded-2xl bg-zinc-50 p-4">
          <p className="text-xs text-zinc-500">You get</p>
          <div className="mt-2 flex items-center gap-3">
            <p className="w-full text-2xl font-semibold tracking-tight text-zinc-900 tabular">
              {from === to ? "—" : liveQuote ? Number(liveQuote.amountOut).toLocaleString("en-US", { maximumFractionDigits: 2 }) : "…"}
            </p>
            <CurrencySelect value={to} onChange={setTo} />
          </div>
        </div>
      </div>
      <p className="mt-3 text-center text-xs text-zinc-500">
        {liveQuote && from !== to ? `1 ${from} = ${Number(liveQuote.rate).toFixed(4)} ${to} · sandbox rate` : " "}
      </p>
      <Button
        className="mt-4 w-full py-3"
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
    <div className="relative shrink-0">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="appearance-none rounded-full border border-zinc-200 bg-white py-1.5 pl-3 pr-8 text-sm font-medium outline-none hover:border-zinc-300"
      >
        {ALL.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-zinc-400">▾</span>
    </div>
  );
}

function PurchaseModal({
  open,
  onClose,
  account,
  run,
}: {
  open: boolean;
  onClose: () => void;
  account: Account;
  run: (fn: () => Promise<unknown>, done?: string) => Promise<boolean>;
}) {
  const [merchant, setMerchant] = useState("Blue Bottle Coffee");
  const [amount, setAmount] = useState("12.50");
  const [busy, setBusy] = useState(false);
  const card = account.cards[0];
  return (
    <Modal open={open} onClose={onClose} title="Test purchase" subtitle={`Sandbox card purchase on •••• ${card?.last4 ?? ""}`}>
      <div className="space-y-3">
        <Field label="Merchant">
          <input className={inputClass} value={merchant} maxLength={25} onChange={(e) => setMerchant(e.target.value)} />
        </Field>
        <Field label="Amount (USD)">
          <input className={inputClass} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </Field>
        <div className="flex flex-wrap gap-2">
          {[
            ["Careem", "18.00"],
            ["Noon", "64.90"],
            ["Spotify", "11.99"],
          ].map(([m, a]) => (
            <button
              key={m}
              className="rounded-full border border-zinc-200 px-3 py-1 text-xs hover:border-zinc-300"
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
      <Button
        className="mt-5 w-full py-3"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          let status = "";
          const ok = await run(async () => {
            const tx = await api<CardTx>(`/api/users/${account.user.id}/purchases`, { cardId: card.id, merchant, amount });
            status = tx.status;
            if (tx.status === "declined") throw new Error(`Declined: ${(tx.declineReason ?? "").replaceAll("_", " ")}`);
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

/* ---------- Icons ---------- */

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
function SwapIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />
    </svg>
  );
}
function CardIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="2" y="5" width="20" height="14" rx="3" />
      <path d="M2 10h20" />
    </svg>
  );
}
function ArrowDownIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 5v14M6 13l6 6 6-6" />
    </svg>
  );
}
