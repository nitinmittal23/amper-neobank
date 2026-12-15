"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export const CURRENCY_META: Record<
  string,
  { name: string; symbol: string; glyph: string; gradient: string; color: string; network?: string }
> = {
  AED: { name: "UAE Dirham", symbol: "AED", glyph: "د.إ", gradient: "from-emerald-400 to-teal-600", color: "#34d399" },
  USD: { name: "US Dollar", symbol: "$", glyph: "$", gradient: "from-sky-300 to-blue-600", color: "#60a5fa" },
  EUR: { name: "Euro", symbol: "€", glyph: "€", gradient: "from-amber-200 to-orange-500", color: "#fbbf24" },
  USDC: { name: "USD Coin", symbol: "USDC", glyph: "$", gradient: "from-blue-500 to-blue-700", color: "#3b82f6", network: "Base" },
  EURC: { name: "Euro Coin", symbol: "EURC", glyph: "€", gradient: "from-violet-400 to-indigo-700", color: "#a78bfa", network: "Base" },
};

export function money(amount: string | number, currency: string, opts: { sign?: boolean } = {}) {
  const n = typeof amount === "string" ? Number(amount) : amount;
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = opts.sign ? (n > 0 ? "+" : n < 0 ? "−" : "") : n < 0 ? "−" : "";
  const sym = CURRENCY_META[currency]?.symbol ?? currency;
  return sym.length === 1 ? `${sign}${sym}${abs}` : `${sign}${abs} ${sym}`;
}

/** A big number with dimmed cents, the way premium wallets show balances. */
export function BigMoney({ value, className }: { value: number; className?: string }) {
  const [whole, cents] = Math.abs(value)
    .toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .split(".");
  return (
    <span className={cx("tabular", className)}>
      <span className="text-gradient">${whole}</span>
      <span className="text-white/35">.{cents}</span>
    </span>
  );
}

export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function CurrencyBadge({ currency, size = "md" }: { currency: string; size?: "sm" | "md" | "lg" }) {
  const meta = CURRENCY_META[currency];
  const crypto = Boolean(meta?.network);
  return (
    <span className="relative inline-flex shrink-0">
      <span
        className={cx(
          "inline-flex items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]",
          meta?.gradient ?? "from-zinc-500 to-zinc-700",
          size === "lg" && "h-12 w-12 text-base",
          size === "md" && "h-10 w-10 text-sm",
          size === "sm" && "h-7 w-7 text-[10px]",
          crypto && "ring-2 ring-white/15 ring-offset-2 ring-offset-[#0b0b10]",
        )}
      >
        {meta?.glyph ?? currency.slice(0, 1)}
      </span>
      {crypto && size !== "sm" && (
        <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-[#0b0b10] bg-[#0052ff]">
          <span className="h-1.5 w-1.5 rounded-full bg-white" />
        </span>
      )}
    </span>
  );
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "accent";
  busy?: boolean;
};

export function Button({ variant = "primary", busy, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-medium transition duration-200",
        "disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400",
        variant === "primary" && "bg-white text-zinc-950 hover:bg-zinc-200 shadow-[0_8px_30px_-8px_rgba(255,255,255,0.35)]",
        variant === "accent" &&
          "bg-gradient-to-b from-violet-400 to-violet-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_30px_-10px_rgba(139,92,246,0.8)] hover:from-violet-300 hover:to-violet-500",
        variant === "secondary" && "border border-white/10 bg-white/[0.06] text-white hover:bg-white/[0.1]",
        variant === "ghost" && "text-zinc-400 hover:bg-white/[0.06] hover:text-white",
        className,
      )}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

/** Round icon button with a label underneath, like the action row in wallet apps. */
export function ActionButton({
  icon,
  label,
  onClick,
  disabled,
  primary,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <button onClick={onClick} disabled={disabled} className="group flex flex-col items-center gap-2 disabled:cursor-not-allowed disabled:opacity-40">
      <span
        className={cx(
          "flex h-14 w-14 items-center justify-center rounded-full transition duration-200 group-enabled:group-hover:-translate-y-0.5",
          primary
            ? "bg-white text-zinc-950 shadow-[0_10px_30px_-10px_rgba(255,255,255,0.5)]"
            : "border border-white/10 bg-white/[0.06] text-white group-enabled:group-hover:bg-white/[0.12]",
        )}
      >
        {icon}
      </span>
      <span className="text-xs font-medium text-zinc-400 group-enabled:group-hover:text-white">{label}</span>
    </button>
  );
}

export function Spinner() {
  return <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />;
}

export function Panel({ className, flush, children }: { className?: string; flush?: boolean; children: React.ReactNode }) {
  return <section className={cx("glass rounded-[28px]", !flush && "p-6", className)}>{children}</section>;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-md sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="rise w-full max-w-md rounded-[28px] border border-white/10 bg-[#111017]/95 p-6 shadow-[0_40px_120px_-20px_rgba(124,92,255,0.35)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
            {subtitle && <p className="mt-1 text-sm text-zinc-500">{subtitle}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-full bg-white/[0.06] p-2 text-zinc-400 hover:bg-white/10 hover:text-white">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex rounded-full border border-white/[0.06] bg-white/[0.04] p-1">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            "flex-1 rounded-full px-4 py-2 text-sm font-medium transition",
            value === o.value ? "bg-white text-zinc-950 shadow" : "text-zinc-400 hover:text-white",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function CopyRow({ label, value, mono = true, wrap }: { label: string; value: string; mono?: boolean; wrap?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wider text-zinc-500">{label}</p>
        <p className={cx("mt-0.5 text-sm text-white", wrap ? "break-all" : "truncate", mono && "font-mono")}>{value}</p>
      </div>
      <button
        className={cx(
          "shrink-0 rounded-full px-3 py-1 text-xs font-medium transition",
          copied ? "bg-emerald-400/15 text-emerald-300" : "bg-white/[0.06] text-zinc-300 hover:bg-white/10 hover:text-white",
        )}
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export const inputClass =
  "w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white outline-none transition placeholder:text-zinc-600 focus:border-violet-400/60 focus:bg-white/[0.06] focus:ring-4 focus:ring-violet-500/15";

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-xs font-medium text-zinc-400">{label}</span>
      {children}
    </label>
  );
}

export function Toast({ message, tone, onDone }: { message: string; tone: "success" | "error"; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 3500);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <div className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2">
      <div className="rise flex items-center gap-3 rounded-full border border-white/10 bg-[#16151d]/95 py-2 pl-2 pr-5 text-sm font-medium text-white shadow-2xl backdrop-blur">
        <span
          className={cx(
            "flex h-7 w-7 items-center justify-center rounded-full text-xs",
            tone === "success" ? "bg-emerald-400/15 text-emerald-300" : "bg-red-500/15 text-red-300",
          )}
        >
          {tone === "success" ? "✓" : "!"}
        </span>
        {message}
      </div>
    </div>
  );
}

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <defs>
        <linearGradient id="amper-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c4b5fd" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="10" fill="url(#amper-g)" />
      <path d="M9 23 L16 8 L23 23 M12 18 H20" stroke="white" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

export function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark className="h-8 w-8" />
      <span className="text-lg font-semibold tracking-tight">Amper</span>
    </div>
  );
}

/** A scannable QR code for `value`, dark modules on a white tile so any camera reads it. */
export function QrCode({ value, size = 168, label }: { value: string; size?: number; label: string }) {
  const [svg, setSvg] = useState<{ value: string; markup: string } | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toString(value, { type: "svg", errorCorrectionLevel: "M", margin: 1, color: { dark: "#09090b", light: "#ffffff" } })
      .then((markup) => live && setSvg({ value, markup }))
      .catch(() => live && setSvg(null));
    return () => {
      live = false;
    };
  }, [value]);
  return (
    <div
      role="img"
      aria-label={label}
      className="shrink-0 overflow-hidden rounded-2xl bg-white p-2"
      style={{ width: size, height: size }}
    >
      {svg?.value === value ? (
        <div className="h-full w-full [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg.markup }} />
      ) : (
        <div className="h-full w-full animate-pulse rounded-xl bg-zinc-200" />
      )}
    </div>
  );
}
