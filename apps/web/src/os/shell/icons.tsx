import type { ReactNode, SVGProps } from "react";

/** Clean 16x16 line glyphs. No emoji anywhere in the UI. */
const G: Record<string, ReactNode> = {
  play: <path d="M5 3.2 12.6 8 5 12.8Z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <rect x="4" y="3" width="3" height="10" fill="currentColor" stroke="none" />
      <rect x="9" y="3" width="3" height="10" fill="currentColor" stroke="none" />
    </>
  ),
  reset: (
    <>
      <path d="M3.3 8a4.7 4.7 0 1 0 1.4-3.3" />
      <path d="M3 2.6v3h3" />
    </>
  ),
  chevron: <path d="m6 3.5 4.5 4.5L6 12.5" />,
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  detach: (
    <>
      <path d="M9.5 3H13v3.5" />
      <path d="m13 3-4.5 4.5" />
      <path d="M11 9.5v3H3.5V5h3" />
    </>
  ),
  dockback: (
    <>
      <rect x="3" y="3.5" width="10" height="9" />
      <path d="M3 9.5h10" />
    </>
  ),
  theme: (
    <>
      <circle cx="8" cy="8" r="5" />
      <path d="M8 3a5 5 0 0 1 0 10Z" fill="currentColor" />
    </>
  ),
  speaker: (
    <>
      <path d="M2.8 6.3h2.3L8.4 3.7v8.6L5.1 9.7H2.8Z" />
      <path d="M10.6 5.9a3 3 0 0 1 0 4.2M12.3 4.3a5.3 5.3 0 0 1 0 7.4" />
    </>
  ),
  speakerOff: (
    <>
      <path d="M2.8 6.3h2.3L8.4 3.7v8.6L5.1 9.7H2.8Z" />
      <path d="m10.8 6 3.4 4M14.2 6l-3.4 4" />
    </>
  ),
  gear: (
    <>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M12.4 3.6 11 5M5 11l-1.4 1.4" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4" />
      <path d="m10 10 3.5 3.5" />
    </>
  ),
  fork: (
    <>
      <circle cx="4.5" cy="3.8" r="1.6" />
      <circle cx="4.5" cy="12.2" r="1.6" />
      <circle cx="11.5" cy="6.2" r="1.6" />
      <path d="M4.5 5.4v5.2M4.5 9c0-2.4 7-.6 7-1.2" />
    </>
  ),
  compare: (
    <>
      <path d="M5 2.5v11M11 2.5v11" />
      <path d="m2.8 5.5 2.2-3 2.2 3M8.8 10.5l2.2 3 2.2-3" />
    </>
  ),
  exit: (
    <>
      <path d="M6.5 3H3.5v10h3" />
      <path d="M7 8h6.5M11 5.5 13.5 8 11 10.5" />
    </>
  ),
  agent: (
    <>
      <path d="m8 1.8 5.2 3v6.4L8 14.2l-5.2-3V4.8Z" />
      <circle cx="8" cy="8" r="1.4" fill="currentColor" />
    </>
  ),
  help: (
    <>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M8 7.2v3.6M8 5v.1" />
    </>
  ),
  copy: (
    <>
      <rect x="5.5" y="5.5" width="7" height="7" />
      <path d="M3.5 10.5v-7h7" />
    </>
  ),
  check: <path d="m3.5 8.4 3 3 6-6.8" />,
  plus: <path d="M8 3v10M3 8h10" />,
  alert: (
    <>
      <path d="M8 2.4 14 13H2Z" />
      <path d="M8 6.4v3.2M8 11.3v.1" />
    </>
  ),
  slice: (
    <>
      <path d="M2 10.5 5.5 6h8.5l-3.5 4.5Z" />
      <path d="M8 2.5v3" />
    </>
  ),
  cell: (
    <>
      <circle cx="8" cy="8" r="5.6" />
      <circle cx="6.2" cy="6.6" r=".9" fill="currentColor" />
      <circle cx="9.8" cy="9.4" r=".9" fill="currentColor" />
      <circle cx="9.6" cy="5.8" r=".6" fill="currentColor" />
    </>
  ),
  hud: (
    <>
      <path d="M2.5 5V2.5H5M11 2.5h2.5V5M13.5 11v2.5H11M5 13.5H2.5V11" />
      <circle cx="8" cy="8" r="1.4" />
    </>
  ),
  trash: <path d="M3.5 4.5h9M6.5 4.5V3h3v1.5M5 4.5l.6 8h4.8l.6-8" />,
  kbd: (
    <>
      <rect x="2" y="4" width="12" height="8" />
      <path d="M4.5 6.8h.1M7 6.8h.1M9.5 6.8h.1M11.5 6.8h.1M5 9.5h6" />
    </>
  ),
  dna: (
    <>
      <path d="M5 2.5c0 4 6 7 6 11M11 2.5c0 4-6 7-6 11" />
      <path d="M5.6 5h4.8M5.6 11h4.8" />
    </>
  ),
  flask: (
    <>
      <path d="M6.5 2.5h3M7 2.5v4L3.5 13h9L9 6.5v-4" />
    </>
  ),
  bolt: <path d="M9 2 4 9h3.5L7 14l5-7H8.5Z" />,
  link: (
    <>
      <path d="M6.8 9.2a2.4 2.4 0 0 0 3.4 0l2-2a2.4 2.4 0 0 0-3.4-3.4l-.7.7" />
      <path d="M9.2 6.8a2.4 2.4 0 0 0-3.4 0l-2 2a2.4 2.4 0 0 0 3.4 3.4l.7-.7" />
    </>
  ),
  // generic panel glyphs (picked deterministically per panel id)
  g0: <path d="m8 2 5.2 3v6L8 14l-5.2-3V5Z" />,
  g1: <path d="M8 2.5 14 13H2Z" />,
  g2: <path d="m8 2 6 6-6 6-6-6Z" />,
  g3: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="8" cy="8" r="1.6" fill="currentColor" />
    </>
  ),
  g4: <path d="M4 3H2.5v10H4M12 3h1.5v10H12M6 6h4M6 8h4M6 10h2.5" />,
  g5: <path d="M8 2.5v11M2.5 8h11M4.5 4.5l7 7M11.5 4.5l-7 7" />,
  g6: (
    <>
      <circle cx="8" cy="8" r="2.5" />
      <circle cx="8" cy="8" r="5.6" />
    </>
  ),
  g7: <path d="M3 13V8M6.3 13V3.5M9.7 13V6M13 13V9.5" />,
};

export type IconName = keyof typeof G;

export function Icon({ name, size = 16, ...rest }: { name: IconName; size?: number } & Omit<SVGProps<SVGSVGElement>, "name">) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {G[name] ?? G.g3}
    </svg>
  );
}

export function panelGlyph(id: string): IconName {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `g${h % 8}`;
}

/** Wordmark glyph: a cell with a nucleoid arc, drawn as geometry. */
export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m12 1.8 8.8 5.1v10.2L12 22.2l-8.8-5.1V6.9Z" stroke="var(--cyan)" strokeWidth="1.3" />
      <circle cx="12" cy="12" r="4.2" stroke="var(--cyan)" strokeWidth="1.1" opacity=".55" />
      <path d="M8.6 12.4c1.2-2.6 2.4-2.6 3.4 0s2.2 2.6 3.4 0" stroke="var(--emerald)" strokeWidth="1.2" />
    </svg>
  );
}
