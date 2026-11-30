// The board's colours (Settings › Look › Colours): an accent, a base for the
// surfaces, the corners and the font, each chosen apart or together from a
// theme. They are drawn as CSS variables over index.css's own (the Classic
// theme, clay on warm, is index.css as it is). Kept in this browser
// ("ac.palette"), and the CSS made from it too ("ac.paletteCss"), so
// index.html puts it before the first paint and a reload never flashes orange.
import { persistedStore } from "./store"

type Pair = { light: string; dark: string }

export const ACCENTS: { key: string; label: string; color: Pair }[] = [
  { key: "clay", label: "Clay", color: { light: "#c25a32", dark: "#e8825a" } },
  { key: "blue", label: "Blue", color: { light: "#2563eb", dark: "#6ea8ff" } },
  { key: "indigo", label: "Indigo", color: { light: "#4f46e5", dark: "#8b8cf8" } },
  { key: "violet", label: "Violet", color: { light: "#7c3aed", dark: "#a78bfa" } },
  { key: "grape", label: "Grape", color: { light: "#9333ea", dark: "#c084fc" } },
  { key: "pink", label: "Pink", color: { light: "#db2777", dark: "#f472b6" } },
  { key: "rose", label: "Rose", color: { light: "#e11d48", dark: "#fb7185" } },
  { key: "red", label: "Red", color: { light: "#dc2626", dark: "#f87171" } },
  { key: "amber", label: "Amber", color: { light: "#b45309", dark: "#fbbf24" } },
  { key: "lime", label: "Lime", color: { light: "#4d7c0f", dark: "#a3e635" } },
  { key: "green", label: "Green", color: { light: "#15803d", dark: "#4ade80" } },
  { key: "emerald", label: "Emerald", color: { light: "#047857", dark: "#34d399" } },
  { key: "teal", label: "Teal", color: { light: "#0f766e", dark: "#2dd4bf" } },
  { key: "cyan", label: "Cyan", color: { light: "#0e7490", dark: "#22d3ee" } },
  { key: "sky", label: "Sky", color: { light: "#0369a1", dark: "#38bdf8" } },
  { key: "graphite", label: "Graphite", color: { light: "#27272a", dark: "#e4e4e7" } },
]

type Surfaces = { bg: string; side: string; surface: string; raised: string; text: string; "text-muted": string; faint: string; line: string; "line-strong": string }
export const BASES: { key: string; label: string; light?: Surfaces; dark?: Surfaces }[] = [
  { key: "warm", label: "Warm" }, // index.css as it is
  {
    key: "neutral", label: "Neutral",
    light: { bg: "#f4f4f5", side: "#ebebed", surface: "#ffffff", raised: "#ffffff", text: "#18181b", "text-muted": "#63636b", faint: "#7c7c85", line: "#e4e4e7", "line-strong": "#d4d4d8" },
    dark: { bg: "#0f0f11", side: "#08080a", surface: "#1b1b1e", raised: "#242428", text: "#ededef", "text-muted": "#95959e", faint: "#74747d", line: "rgb(255 255 255 / 0.07)", "line-strong": "rgb(255 255 255 / 0.12)" },
  },
  {
    key: "cool", label: "Slate",
    light: { bg: "#f1f4f8", side: "#e7ecf2", surface: "#ffffff", raised: "#ffffff", text: "#0f172a", "text-muted": "#5b6678", faint: "#76839a", line: "#e2e8f0", "line-strong": "#cfd8e3" },
    dark: { bg: "#0b111c", side: "#060a12", surface: "#151d2b", raised: "#1c2637", text: "#e6ebf2", "text-muted": "#94a3b8", faint: "#738299", line: "rgb(148 163 184 / 0.12)", "line-strong": "rgb(148 163 184 / 0.2)" },
  },
  {
    key: "midnight", label: "Midnight",
    light: { bg: "#f3f2f8", side: "#e9e7f3", surface: "#ffffff", raised: "#ffffff", text: "#1a1730", "text-muted": "#646080", faint: "#7e7a99", line: "#e4e1ef", "line-strong": "#d3cfe4" },
    dark: { bg: "#0e0c19", side: "#08070f", surface: "#1a1729", raised: "#231f36", text: "#ebe9f5", "text-muted": "#9d98b8", faint: "#7a7596", line: "rgb(196 186 255 / 0.08)", "line-strong": "rgb(196 186 255 / 0.14)" },
  },
  {
    key: "forest", label: "Forest",
    light: { bg: "#f0f3ef", side: "#e6ebe4", surface: "#ffffff", raised: "#ffffff", text: "#16201a", "text-muted": "#5d6b62", faint: "#77867c", line: "#dfe6dc", "line-strong": "#cdd7c9" },
    dark: { bg: "#0b110e", side: "#060a08", surface: "#16201b", raised: "#1e2a24", text: "#e6efe9", "text-muted": "#93a69a", faint: "#728579", line: "rgb(180 230 200 / 0.08)", "line-strong": "rgb(180 230 200 / 0.14)" },
  },
  {
    key: "paper", label: "Paper",
    light: { bg: "#f4eee2", side: "#ebe3d2", surface: "#fffbf3", raised: "#fffdf8", text: "#2b2418", "text-muted": "#6b604c", faint: "#857a64", line: "#e5dbc6", "line-strong": "#d6c9ae" },
    dark: { bg: "#16130e", side: "#0f0d09", surface: "#221e17", raised: "#2b261d", text: "#eee5d2", "text-muted": "#a89c84", faint: "#857a64", line: "rgb(255 240 210 / 0.08)", "line-strong": "rgb(255 240 210 / 0.14)" },
  },
  {
    key: "oled", label: "Pure",
    light: { bg: "#fafafa", side: "#f2f2f2", surface: "#ffffff", raised: "#ffffff", text: "#0a0a0a", "text-muted": "#5f5f5f", faint: "#7a7a7a", line: "#ececec", "line-strong": "#dcdcdc" },
    dark: { bg: "#000000", side: "#000000", surface: "#111111", raised: "#1a1a1a", text: "#f2f2f2", "text-muted": "#9a9a9a", faint: "#767676", line: "rgb(255 255 255 / 0.09)", "line-strong": "rgb(255 255 255 / 0.15)" },
  },
]

export const RADII: { key: string; label: string; px: number }[] = [
  { key: "sharp", label: "Sharp", px: 4 },
  { key: "soft", label: "Soft", px: 10 },
  { key: "round", label: "Round", px: 16 },
]

export const FONTS: { key: string; label: string; stack: string | null }[] = [
  { key: "system", label: "System", stack: null },
  { key: "rounded", label: "Rounded", stack: 'ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif' },
  { key: "serif", label: "Serif", stack: 'ui-serif, "New York", Georgia, serif' },
  { key: "mono", label: "Mono", stack: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace' },
]

export type Palette = { accent: string; custom?: string; base: string; radius: string; font: string }
export const CLASSIC: Palette = { accent: "clay", base: "warm", radius: "soft", font: "system" }

// Ready-made combinations; each can be changed after, piece by piece.
export const THEMES: { key: string; label: string; palette: Palette }[] = [
  { key: "classic", label: "Classic", palette: CLASSIC },
  { key: "ocean", label: "Ocean", palette: { accent: "blue", base: "cool", radius: "soft", font: "system" } },
  { key: "midnight", label: "Midnight", palette: { accent: "indigo", base: "midnight", radius: "soft", font: "system" } },
  { key: "grape", label: "Grape", palette: { accent: "grape", base: "midnight", radius: "round", font: "rounded" } },
  { key: "forest", label: "Forest", palette: { accent: "emerald", base: "forest", radius: "soft", font: "system" } },
  { key: "mint", label: "Mint", palette: { accent: "teal", base: "cool", radius: "round", font: "rounded" } },
  { key: "sakura", label: "Sakura", palette: { accent: "pink", base: "neutral", radius: "round", font: "rounded" } },
  { key: "ruby", label: "Ruby", palette: { accent: "rose", base: "neutral", radius: "soft", font: "system" } },
  { key: "arctic", label: "Arctic", palette: { accent: "sky", base: "oled", radius: "soft", font: "system" } },
  { key: "neon", label: "Neon", palette: { accent: "lime", base: "oled", radius: "sharp", font: "mono" } },
  { key: "terminal", label: "Terminal", palette: { accent: "green", base: "oled", radius: "sharp", font: "mono" } },
  { key: "mono", label: "Mono", palette: { accent: "graphite", base: "neutral", radius: "sharp", font: "system" } },
  { key: "paper", label: "Paper", palette: { accent: "amber", base: "paper", radius: "soft", font: "serif" } },
  { key: "cyber", label: "Cyber", palette: { accent: "cyan", base: "midnight", radius: "sharp", font: "mono" } },
]

export const palette = persistedStore<Palette>("palette", CLASSIC)

const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s)

// A colour of your own: as chosen in light; in dark, mixed toward white so it reads on the dark surfaces.
const accentOf = (p: Palette): Pair | null => {
  if (p.accent === "custom" && isHex(p.custom)) return { light: p.custom, dark: `color-mix(in oklab, ${p.custom} 72%, white)` }
  return ACCENTS.find(a => a.key === p.accent)?.color ?? null
}

// Readable text on the accent: white on a dark one, near black on a light one.
function textOn(color: string) {
  if (!isHex(color)) return null
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  const lum = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  return lum > 0.4 ? "#111114" : "#ffffff"
}

function vars(mode: "light" | "dark", p: Palette) {
  const out: Record<string, string> = {}
  const base = BASES.find(b => b.key === p.base)?.[mode]
  if (base) for (const [k, v] of Object.entries(base)) out[`--${k}`] = v
  const accent = accentOf(p)?.[mode]
  if (accent && p.accent !== "clay") {
    out["--brand"] = accent
    out["--brand-text"] = textOn(accent) ?? (mode === "dark" ? "#111114" : "#ffffff")
    out["--brand-soft"] = `color-mix(in srgb, ${accent} ${mode === "dark" ? 14 : 10}%, transparent)`
    out["--select"] = `color-mix(in srgb, ${accent} ${mode === "dark" ? 10 : 8}%, transparent)`
    // A command running took the orange of the classic theme: now it takes the accent.
    out["--run"] = accent
    out["--run-soft"] = `color-mix(in srgb, ${accent} 14%, transparent)`
  }
  return out
}

/** The CSS for `p`: empty for the Classic theme (index.css as it is). */
export function paletteCss(p: Palette) {
  const block = (sel: string, v: Record<string, string>) => (Object.keys(v).length ? `${sel}{${Object.entries(v).map(([k, x]) => `${k}:${x}`).join(";")}}` : "")
  const radius = RADII.find(r => r.key === p.radius)
  const font = FONTS.find(f => f.key === p.font)?.stack
  const common: Record<string, string> = {}
  if (radius && radius.key !== "soft") common["--radius"] = `${radius.px}px`
  if (font) common["--font-sans"] = font
  return [
    block(":root:root", { ...common, ...vars("light", p) }),
    block(":root:root[data-theme=dark]", vars("dark", p)),
    font ? `html body{font-family:${font}}` : "",
    radius && radius.key !== "soft" ? cornerCss(radius.px / 10) : "",
  ].join("")
}

// The corners written into the components (rounded-[10px]…), scaled as --radius is.
const CORNERS = [5, 6, 7, 8, 9, 10, 11, 12, 14, 16]
const cornerCss = (scale: number) =>
  CORNERS.map(px => `.rounded-\\[${px}px\\]{border-radius:${Math.round(px * scale)}px}`).join("") +
  [5, 6, 7, 8, 9, 10, 12, 14, 16].map(px => `.rounded-t-\\[${px}px\\]{border-top-left-radius:${Math.round(px * scale)}px;border-top-right-radius:${Math.round(px * scale)}px}`).join("")

const STYLE_ID = "ac-palette"
function paint(p: Palette) {
  if (typeof document === "undefined") return
  const css = paletteCss(p)
  let el = document.getElementById(STYLE_ID)
  if (!el) {
    el = document.createElement("style")
    el.id = STYLE_ID
    document.head.appendChild(el)
  }
  el.textContent = css
  try {
    localStorage.setItem("ac.paletteCss", JSON.stringify(css))
  } catch {}
}
paint(palette.get())

export function choosePalette(next: Palette) {
  palette.set(next)
  paint(next)
}

export const themeOf = (p: Palette) => THEMES.find(t => JSON.stringify(t.palette) === JSON.stringify({ accent: p.accent, base: p.base, radius: p.radius, font: p.font }))
export const swatch = (p: Palette, mode: "light" | "dark") => ({
  accent: accentOf(p)?.[mode] ?? ACCENTS[0]!.color[mode],
  bg: BASES.find(b => b.key === p.base)?.[mode]?.bg ?? (mode === "dark" ? "#101012" : "#f2f1ee"),
  surface: BASES.find(b => b.key === p.base)?.[mode]?.surface ?? (mode === "dark" ? "#1d1d20" : "#ffffff"),
  side: BASES.find(b => b.key === p.base)?.[mode]?.side ?? (mode === "dark" ? "#09090a" : "#ebeae5"),
})
