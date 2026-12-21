import { cn } from "@/lib/utils";

interface GameIconProps {
  slug: string;
  className?: string;
}

interface GameStyle {
  ring: string;
  bg: string;
  render: () => React.ReactNode;
}

const GAME_STYLES: Record<string, GameStyle> = {
  pokemon: {
    ring: "ring-red-500/30",
    bg: "bg-gradient-to-br from-red-500/20 via-zinc-900 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        <circle cx="16" cy="16" r="12" stroke="#F87171" strokeWidth="1.8" />
        <path d="M4.2 16h7.3m9 0h7.3" stroke="#F87171" strokeWidth="1.8" />
        <path
          d="M4.5 15.2A11.8 11.8 0 0 1 27.5 15.2H20.4a4.4 4.4 0 0 0-8.8 0H4.5Z"
          fill="#EF4444"
          fillOpacity="0.85"
        />
        <circle cx="16" cy="16" r="3.6" fill="#09090B" stroke="#FAFAFA" strokeWidth="1.8" />
        <circle cx="16" cy="16" r="1.4" fill="#FAFAFA" />
      </svg>
    ),
  },
  mtg: {
    ring: "ring-amber-400/30",
    bg: "bg-gradient-to-br from-amber-500/20 via-zinc-900 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* Five-color mana pentagon + planeswalker spark */}
        <circle cx="16" cy="6.5" r="2.2" fill="#FEF3C7" />
        <circle cx="25" cy="13" r="2.2" fill="#60A5FA" />
        <circle cx="21.5" cy="23.5" r="2.2" fill="#A78BFA" />
        <circle cx="10.5" cy="23.5" r="2.2" fill="#F87171" />
        <circle cx="7" cy="13" r="2.2" fill="#34D399" />
        <path
          d="M16 10.5L17.4 14.6L21.5 16L17.4 17.4L16 21.5L14.6 17.4L10.5 16L14.6 14.6L16 10.5Z"
          fill="#FBBF24"
        />
      </svg>
    ),
  },
  yugioh: {
    ring: "ring-yellow-400/30",
    bg: "bg-gradient-to-br from-yellow-500/20 via-zinc-900 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* Millennium inverted pyramid + eye */}
        <path
          d="M5 7.5H27L16 26.5L5 7.5Z"
          fill="#F59E0B"
          fillOpacity="0.18"
          stroke="#FBBF24"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M11.5 13.5C13 11.7 19 11.7 20.5 13.5C19 15.3 13 15.3 11.5 13.5Z"
          stroke="#FDE68A"
          strokeWidth="1.5"
        />
        <circle cx="16" cy="13.5" r="1.4" fill="#FDE68A" />
        <path d="M16 15.5V20.5" stroke="#FBBF24" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    ),
  },
  riftbound: {
    ring: "ring-cyan-400/30",
    bg: "bg-gradient-to-br from-cyan-500/20 via-indigo-950/60 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* Arcane nexus crystal */}
        <path
          d="M16 4L25 16L16 28L7 16L16 4Z"
          fill="#22D3EE"
          fillOpacity="0.16"
          stroke="#38BDF8"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M16 9L20.5 16L16 23L11.5 16L16 9Z"
          fill="#38BDF8"
          fillOpacity="0.85"
        />
        <path d="M16 4V28M7 16H25" stroke="#E0F2FE" strokeOpacity="0.45" strokeWidth="1" />
      </svg>
    ),
  },
  lorcana: {
    ring: "ring-indigo-400/35",
    bg: "bg-gradient-to-br from-indigo-500/25 via-zinc-900 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* Radiant ink star */}
        <path
          d="M16 3.5L19.1 12.9L28.5 16L19.1 19.1L16 28.5L12.9 19.1L3.5 16L12.9 12.9L16 3.5Z"
          fill="#818CF8"
          fillOpacity="0.25"
          stroke="#A5B4FC"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <circle cx="16" cy="16" r="2.6" fill="#FDE68A" />
      </svg>
    ),
  },
  "one-piece": {
    ring: "ring-amber-400/30",
    bg: "bg-gradient-to-br from-amber-500/20 via-red-950/40 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* Iconic straw hat silhouette */}
        <path
          d="M9 18.5C9 13.5 12 10 16 10C20 10 23 13.5 23 18.5"
          fill="#FBBF24"
          fillOpacity="0.85"
          stroke="#FDE68A"
          strokeWidth="1.5"
        />
        <path d="M9.5 16.5H22.5" stroke="#EF4444" strokeWidth="2.6" />
        <ellipse
          cx="16"
          cy="19.5"
          rx="11.5"
          ry="3.2"
          fill="#F59E0B"
          fillOpacity="0.3"
          stroke="#FDE68A"
          strokeWidth="1.6"
        />
      </svg>
    ),
  },
  naruto: {
    ring: "ring-orange-400/30",
    bg: "bg-gradient-to-br from-orange-500/20 via-zinc-900 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* Leaf spiral emblem */}
        <path
          d="M16 16C16 13.5 18 12 20 12.5C22.5 13.1 23.5 16 22.2 18.8C20.5 22.2 15.5 23.5 11.8 21.2C8 18.8 7.5 13 10.8 9.2C13.6 6 18.8 5.5 22.8 7.8"
          stroke="#FB923C"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path d="M9 21.5L5.5 24.5" stroke="#FDBA74" strokeWidth="2" strokeLinecap="round" />
      </svg>
    ),
  },
  "star-wars-unlimited": {
    ring: "ring-sky-400/30",
    bg: "bg-gradient-to-br from-sky-500/20 via-rose-950/35 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* Crossed twin sabers */}
        <path d="M7 25L24 8" stroke="#38BDF8" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M25 25L8 8" stroke="#FB7185" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M6 26L9.5 22.5M26 26L22.5 22.5" stroke="#E4E4E7" strokeWidth="2.6" strokeLinecap="round" />
        <circle cx="16" cy="16" r="2" fill="#FFFFFF" />
      </svg>
    ),
  },
  "flesh-and-blood": {
    ring: "ring-rose-500/35",
    bg: "bg-gradient-to-br from-rose-600/25 via-zinc-900 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* Crimson battle crest & blade */}
        <path
          d="M16 4.5L25 8.5V15.5C25 21.2 21.2 25.5 16 27.5C10.8 25.5 7 21.2 7 15.5V8.5L16 4.5Z"
          fill="#E11D48"
          fillOpacity="0.2"
          stroke="#FB7185"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path d="M16 9V22M12.5 13.5H19.5" stroke="#FECDD3" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    ),
  },
  digimon: {
    ring: "ring-teal-400/30",
    bg: "bg-gradient-to-br from-teal-500/20 via-amber-950/30 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* Digital crest sun */}
        <circle cx="16" cy="16" r="5" fill="#2DD4BF" fillOpacity="0.25" stroke="#2DD4BF" strokeWidth="1.8" />
        <circle cx="16" cy="16" r="1.8" fill="#FBBF24" />
        <path
          d="M16 5V8.5M16 23.5V27M5 16H8.5M23.5 16H27M8.2 8.2L10.7 10.7M21.3 21.3L23.8 23.8M23.8 8.2L21.3 10.7M10.7 21.3L8.2 23.8"
          stroke="#5EEAD4"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  "dragon-ball-super": {
    ring: "ring-orange-400/35",
    bg: "bg-gradient-to-br from-orange-500/25 via-amber-950/40 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* 4-Star Dragon Ball */}
        <circle cx="16" cy="16" r="11" fill="#F97316" fillOpacity="0.85" stroke="#FDBA74" strokeWidth="1.6" />
        <circle cx="13" cy="13" r="1.35" fill="#DC2626" />
        <circle cx="19" cy="13" r="1.35" fill="#DC2626" />
        <circle cx="13" cy="19" r="1.35" fill="#DC2626" />
        <circle cx="19" cy="19" r="1.35" fill="#DC2626" />
        <path d="M10.5 10.5C11.8 8.8 13.8 8 16 8" stroke="#FFF7ED" strokeOpacity="0.6" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    ),
  },
  sports: {
    ring: "ring-emerald-400/30",
    bg: "bg-gradient-to-br from-emerald-500/20 via-zinc-900 to-zinc-950",
    render: () => (
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
        {/* Championship shield & trophy */}
        <path
          d="M11 7H21V13.5C21 16.5 18.8 19 16 19C13.2 19 11 16.5 11 13.5V7Z"
          fill="#10B981"
          fillOpacity="0.22"
          stroke="#34D399"
          strokeWidth="1.7"
        />
        <path d="M11 9H7.5C7.5 12.2 8.8 14 11 14.5M21 9H24.5C24.5 12.2 23.2 14 21 14.5" stroke="#34D399" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M16 19V23.5M12 24.5H20" stroke="#6EE7B7" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    ),
  },
};

export function GameIcon({ slug, className }: GameIconProps) {
  const style = GAME_STYLES[slug] ?? GAME_STYLES.sports;

  return (
    <span
      className={cn(
        "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 shadow-inner",
        style.bg,
        style.ring,
        className
      )}
    >
      {style.render()}
    </span>
  );
}
