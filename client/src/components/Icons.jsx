const AVATAR_PALETTES = [
  'from-indigo-500/25 to-violet-500/25 text-indigo-200 ring-indigo-400/30',
  'from-cyan-500/25 to-sky-500/25 text-cyan-200 ring-cyan-400/30',
  'from-emerald-500/25 to-teal-500/25 text-emerald-200 ring-emerald-400/30',
  'from-amber-500/25 to-orange-500/25 text-amber-200 ring-amber-400/30',
  'from-rose-500/25 to-pink-500/25 text-rose-200 ring-rose-400/30',
  'from-fuchsia-500/25 to-purple-500/25 text-fuchsia-200 ring-fuchsia-400/30',
];

function hashString(str = '') {
  let h = 0;
  for (let i = 0; i < str.length; i += 1) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function getInitials(name = '?') {
  const clean = name.trim();
  if (!clean) return '?';
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function Avatar({ name = '?', size = 'sm', online = null, className = '' }) {
  const palette = AVATAR_PALETTES[hashString(name) % AVATAR_PALETTES.length];
  const sizeClass =
    size === 'xs'
      ? 'h-6 w-6 text-[10px]'
      : size === 'md'
        ? 'h-9 w-9 text-xs'
        : size === 'lg'
          ? 'h-10 w-10 text-sm'
          : 'h-7 w-7 text-[11px]';

  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center ${className}`}>
      <span
        className={`inline-flex ${sizeClass} items-center justify-center rounded-full bg-gradient-to-br font-semibold tracking-tight ring-1 ring-inset ${palette}`}
      >
        {getInitials(name)}
      </span>
      {online !== null && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0c0f17] ${
            online ? 'bg-emerald-400' : 'bg-slate-600'
          }`}
        />
      )}
    </span>
  );
}

export function BrandMark({ size = 'md' }) {
  const box =
    size === 'lg'
      ? 'h-12 w-12 rounded-2xl'
      : size === 'sm'
        ? 'h-8 w-8 rounded-xl'
        : 'h-9 w-9 rounded-xl';
  const iconSize = size === 'lg' ? 24 : size === 'sm' ? 16 : 19;
  return (
    <div
      className={`flex shrink-0 ${box} items-center justify-center bg-gradient-to-br from-indigo-400 via-indigo-500 to-cyan-400 shadow-lg shadow-indigo-500/25 ring-1 ring-inset ring-white/25`}
    >
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 24 24"
        fill="none"
        stroke="#090b11"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M2 12.5h4.2l2.3-6 4 11 2.4-5H22" />
      </svg>
    </div>
  );
}

function Svg({ children, className = 'h-4 w-4', strokeWidth = 1.9, viewBox = '0 0 24 24' }) {
  return (
    <svg
      className={className}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const HashIcon = (p) => (
  <Svg {...p}>
    <line x1="4" y1="9" x2="20" y2="9" />
    <line x1="4" y1="15" x2="20" y2="15" />
    <line x1="10" y1="3" x2="8" y2="21" />
    <line x1="16" y1="3" x2="14" y2="21" />
  </Svg>
);

export const LockIcon = (p) => (
  <Svg {...p}>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </Svg>
);

export const TimerIcon = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="13" r="8" />
    <path d="M12 9v4l2.5 2.5" />
    <path d="M9 2h6" />
  </Svg>
);

export const PlusIcon = (p) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

export const KeyIcon = (p) => (
  <Svg {...p}>
    <circle cx="8" cy="15" r="4" />
    <path d="m10.8 12.2 8.2-8.2M16 7l3 3M19 4l2 2" />
  </Svg>
);

export const SendIcon = (p) => (
  <Svg {...p}>
    <path d="m22 2-7 20-4-9-9-4Z" />
    <path d="M22 2 11 13" />
  </Svg>
);

export const LogoutIcon = (p) => (
  <Svg {...p}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" y1="12" x2="9" y2="12" />
  </Svg>
);

export const MenuIcon = (p) => (
  <Svg {...p}>
    <line x1="4" y1="7" x2="20" y2="7" />
    <line x1="4" y1="12" x2="20" y2="12" />
    <line x1="4" y1="17" x2="20" y2="17" />
  </Svg>
);

export const CloseIcon = (p) => (
  <Svg {...p}>
    <path d="M18 6 6 18M6 6l12 12" />
  </Svg>
);

export const ArrowDownIcon = (p) => (
  <Svg {...p}>
    <path d="M12 5v14" />
    <path d="m19 12-7 7-7-7" />
  </Svg>
);

export const CopyIcon = (p) => (
  <Svg {...p}>
    <rect x="9" y="9" width="12" height="12" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </Svg>
);

export const CheckIcon = (p) => (
  <Svg {...p} strokeWidth={2.2}>
    <polyline points="20 6 9 17 4 12" />
  </Svg>
);

export const DoubleCheckIcon = (p) => (
  <Svg {...p} strokeWidth={2.1}>
    <path d="m2 12 4.5 4.5L15 8" />
    <path d="m8.5 15.5 1 1L18 8" />
  </Svg>
);

export const MailIcon = (p) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3 7 9 6 9-6" />
  </Svg>
);

export const UserIcon = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="8" r="4" />
    <path d="M5 20a7 7 0 0 1 14 0" />
  </Svg>
);

export const SparkleIcon = (p) => (
  <Svg {...p}>
    <path d="M12 3l1.9 5.3L19 10l-5.1 1.7L12 17l-1.9-5.3L5 10l5.1-1.7Z" />
    <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8Z" />
  </Svg>
);

export const MessageIcon = (p) => (
  <Svg {...p}>
    <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
  </Svg>
);

export const UsersIcon = (p) => (
  <Svg {...p}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M3 19a6 6 0 0 1 12 0" />
    <path d="M16 5.5a3.2 3.2 0 0 1 0 6.1" />
    <path d="M18 19a5.5 5.5 0 0 0-2.5-4.6" />
  </Svg>
);

export const GlobeIcon = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3.6 9h16.8M3.6 15h16.8" />
    <path d="M12 3a13 13 0 0 0 0 18M12 3a13 13 0 0 1 0 18" />
  </Svg>
);

export const AlertIcon = (p) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v4M12 16h.01" />
  </Svg>
);

export const TrashIcon = (p) => (
  <Svg {...p}>
    <path d="M3 6h18" />
    <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <line x1="10" y1="11" x2="10" y2="17" />
    <line x1="14" y1="11" x2="14" y2="17" />
  </Svg>
);
