"use client";

import { useState, useSyncExternalStore } from "react";

export type CardFinish = "obsidian" | "titanium" | "aurora";

export const CARD_FINISHES: { id: CardFinish; name: string; swatch: string }[] = [
  { id: "obsidian", name: "Obsidian", swatch: "linear-gradient(135deg,#2b2838,#07060b)" },
  { id: "titanium", name: "Titanium", swatch: "linear-gradient(135deg,#f1f1f4,#9a9aa6)" },
  { id: "aurora", name: "Aurora", swatch: "linear-gradient(135deg,#7c3aed,#0ea5e9)" },
];

const KEY = "amper:card-finish";
const listeners = new Set<() => void>();
const read = (): CardFinish => {
  const v = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
  return v === "titanium" || v === "aurora" ? v : "obsidian";
};

/** The chosen card finish, remembered on this device and shared by every card on screen. */
export function useCardFinish(): [CardFinish, (f: CardFinish) => void] {
  const finish = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    () => "obsidian" as CardFinish,
  );
  const set = (f: CardFinish) => {
    localStorage.setItem(KEY, f);
    listeners.forEach((l) => l());
  };
  return [finish, set];
}

/** Geometric "A" whose crossbar is a spark: the card's big etched monogram. */
function Monogram({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden fill="none">
      <path d="M30 186 L100 18 L170 186" stroke="currentColor" strokeWidth="22" strokeLinejoin="round" />
      <path d="M58 128 L96 112 L88 134 L142 116" stroke="currentColor" strokeWidth="12" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function Chip() {
  return (
    <svg viewBox="0 0 50 38" className="h-[30px] w-[40px] drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]" aria-hidden>
      <defs>
        <linearGradient id="chip-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fbe7b0" />
          <stop offset="0.45" stopColor="#d9a845" />
          <stop offset="1" stopColor="#8a6420" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="49" height="37" rx="7" fill="url(#chip-g)" stroke="rgba(0,0,0,0.25)" />
      <g stroke="rgba(70,45,10,0.55)" strokeWidth="1.1" fill="none">
        <path d="M0 13 H16 M0 25 H16 M34 13 H50 M34 25 H50 M16 0 V38 M34 0 V38" />
        <rect x="16" y="9" width="18" height="20" rx="4" />
      </g>
    </svg>
  );
}

function Contactless() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <path d="M8.5 7.5a7 7 0 0 1 0 9M12 5a10.5 10.5 0 0 1 0 14M15.5 3a14 14 0 0 1 0 18" strokeLinecap="round" />
    </svg>
  );
}

export function AmperCard({
  last4,
  name,
  frozen,
  finish: forced,
}: {
  last4: string;
  name: string;
  frozen?: boolean;
  finish?: CardFinish;
}) {
  const [stored] = useCardFinish();
  const finish = forced ?? stored;
  const [pt, setPt] = useState({ x: 0.3, y: 0.2, on: false });
  const tiltX = pt.on ? (pt.y - 0.5) * -12 : 0;
  const tiltY = pt.on ? (pt.x - 0.5) * 16 : 0;
  const light = finish === "titanium";

  return (
    <div
      className="[perspective:1400px]"
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setPt({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, on: true });
      }}
      onMouseLeave={() => setPt({ x: 0.3, y: 0.2, on: false })}
    >
      <div
        className={`amper-card amper-card--${finish} relative aspect-[1.586] overflow-hidden rounded-[22px] transition-transform duration-300 ease-out ${frozen ? "grayscale" : ""}`}
        style={{
          transform: `rotateX(${tiltX}deg) rotateY(${tiltY}deg)`,
          ["--mx" as string]: `${pt.x * 100}%`,
          ["--my" as string]: `${pt.y * 100}%`,
        }}
      >
        {/* brushed metal, guilloche lines and the etched monogram */}
        <div className="amper-card__brush absolute inset-0" />
        <svg className="amper-card__guilloche absolute inset-0 h-full w-full" viewBox="0 0 400 252" preserveAspectRatio="none" aria-hidden>
          {Array.from({ length: 14 }, (_, i) => (
            <path
              key={i}
              d={`M-20 ${150 + i * 9} C 90 ${60 + i * 6}, 210 ${250 - i * 4}, 420 ${110 + i * 8}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="0.6"
            />
          ))}
        </svg>
        <Monogram className="amper-card__monogram absolute -right-[8%] -top-[18%] h-[135%] w-auto" />
        <div className="amper-card__glare absolute inset-0" />

        <div className={`relative flex h-full flex-col justify-between p-[6.5%] ${light ? "text-zinc-900" : "text-white"}`}>
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[15px] font-semibold tracking-[0.32em]">AMPER</p>
              <p className={`mt-0.5 text-[9px] font-medium uppercase tracking-[0.3em] ${light ? "text-zinc-600" : "text-white/45"}`}>
                Multi-currency
              </p>
            </div>
            <span className={light ? "text-zinc-700" : "text-white/70"}>
              <Contactless />
            </span>
          </div>

          <Chip />

          <div className="flex items-end justify-between gap-4">
            <div className="min-w-0">
              <p className={`font-mono text-[15px] tracking-[0.24em] ${light ? "text-zinc-800" : "text-white/90"}`}>•••• {last4}</p>
              <p className={`mt-1.5 truncate text-[11px] font-medium uppercase tracking-[0.2em] ${light ? "text-zinc-600" : "text-white/55"}`}>
                {name}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className={`text-[26px] font-black italic leading-none tracking-tighter ${light ? "text-[#1a1f71]" : "text-white"}`}>VISA</p>
              <p className={`mt-0.5 text-[8px] font-semibold uppercase tracking-[0.25em] ${light ? "text-zinc-600" : "text-white/50"}`}>Debit</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CardFinishPicker() {
  const [finish, setFinish] = useCardFinish();
  return (
    <div className="flex items-center justify-center gap-3">
      {CARD_FINISHES.map((f) => (
        <button
          key={f.id}
          onClick={() => setFinish(f.id)}
          aria-label={`${f.name} finish`}
          aria-pressed={finish === f.id}
          className={`group flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition ${
            finish === f.id ? "border-white/40 bg-white/[0.06] text-white" : "border-white/10 text-zinc-400 hover:border-white/25"
          }`}
        >
          <span className="h-3.5 w-3.5 rounded-full ring-1 ring-white/20" style={{ background: f.swatch }} />
          {f.name}
        </button>
      ))}
    </div>
  );
}
