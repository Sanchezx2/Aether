/**
 * Central configuration for all Aether Eeveelution subthemes.
 * Edit labels, swatches, HSL palettes, or splash video paths here —
 * theme.js, state.js, lilySplash.js, and eeveelutionTheme.js all read from this single file.
 */

export const AETHER_SUBTHEMES = Object.freeze([
  Object.freeze({
    id: "aether-violet",
    label: "Espeon",
    pokemon: "espeon",
    swatch: "#a78bfa",
    legacyIds: Object.freeze([]),
    hsl: Object.freeze({ hue: 266, hue2: 248, sat: 78 }),
    lily: Object.freeze({
      hues: Object.freeze([266, 274, 256, 278, 262]),
      sat: 82,
      glowInner: "rgba(139, 92, 246, 0.22)",
      glowMid: "rgba(67, 56, 202, 0.08)",
      stamen: "233, 213, 255",
      mote: "216, 180, 254",
    }),
    splash: Object.freeze({
      intro: "/assets/eeveelutions/espeon/splash-intro.webm",
      loop: "/assets/eeveelutions/espeon/splash-loop.webm",
      fallbackImg: "/assets/eeveelutions/espeon/sleep.webp",
      loopTransform: "translate(-4.67%, 1.37%) scale(0.756)",
    }),
  }),
  Object.freeze({
    id: "aether-vaporeon",
    label: "Vaporeon",
    pokemon: "vaporeon",
    swatch: "#4ea8f5",
    legacyIds: Object.freeze(["midnight-blue"]),
    hsl: Object.freeze({ hue: 208, hue2: 196, sat: 84 }),
    lily: Object.freeze({
      hues: Object.freeze([208, 218, 198, 224, 204]),
      sat: 84,
      glowInner: "rgba(56, 152, 240, 0.24)",
      glowMid: "rgba(30, 64, 175, 0.09)",
      stamen: "191, 219, 254",
      mote: "147, 197, 253",
    }),
    splash: Object.freeze({
      intro: "/assets/eeveelutions/vaporeon/splash-intro.webm",
      loop: "/assets/eeveelutions/vaporeon/splash-loop.webm",
      fallbackImg: "/assets/eeveelutions/vaporeon/sleep.webp",
      loopTransform: "translate(-5.91%, 0.88%) scale(0.778)",
    }),
  }),
  Object.freeze({
    id: "aether-jolteon",
    label: "Jolteon",
    pokemon: "jolteon",
    swatch: "#facc15",
    legacyIds: Object.freeze([]),
    hsl: Object.freeze({ hue: 48, hue2: 38, sat: 90 }),
    lily: Object.freeze({
      hues: Object.freeze([48, 56, 40, 60, 44]),
      sat: 86,
      glowInner: "rgba(250, 204, 21, 0.24)",
      glowMid: "rgba(161, 98, 7, 0.09)",
      stamen: "254, 240, 138",
      mote: "253, 224, 71",
    }),
    splash: Object.freeze({
      intro: "/assets/eeveelutions/jolteon/splash-intro.webm",
      loop: "/assets/eeveelutions/jolteon/splash-loop.webm",
      fallbackImg: "/assets/eeveelutions/jolteon/sleep.webp",
      loopTransform: "translate(-6.00%, 1.38%) scale(0.828)",
    }),
  }),
  Object.freeze({
    id: "aether-flareon",
    label: "Flareon",
    pokemon: "flareon",
    swatch: "#fb714c",
    legacyIds: Object.freeze(["crimson-dusk"]),
    hsl: Object.freeze({ hue: 13, hue2: 30, sat: 88 }),
    lily: Object.freeze({
      hues: Object.freeze([14, 26, 6, 32, 18]),
      sat: 84,
      glowInner: "rgba(251, 113, 76, 0.24)",
      glowMid: "rgba(154, 52, 18, 0.09)",
      stamen: "254, 215, 170",
      mote: "253, 186, 116",
    }),
    splash: Object.freeze({
      intro: "/assets/eeveelutions/flareon/splash-intro.webm",
      loop: "/assets/eeveelutions/flareon/splash-loop.webm",
      fallbackImg: "/assets/eeveelutions/flareon/sleep.webp",
      loopTransform: "translate(-6.99%, 1.28%) scale(0.809)",
    }),
  }),
  Object.freeze({
    id: "aether-leafeon",
    label: "Leafeon",
    pokemon: "leafeon",
    swatch: "#4ade80",
    legacyIds: Object.freeze(["emerald-noir"]),
    hsl: Object.freeze({ hue: 142, hue2: 112, sat: 72 }),
    lily: Object.freeze({
      hues: Object.freeze([142, 152, 126, 110, 136]),
      sat: 72,
      glowInner: "rgba(74, 222, 128, 0.22)",
      glowMid: "rgba(21, 128, 61, 0.09)",
      stamen: "187, 247, 208",
      mote: "134, 239, 172",
    }),
    splash: Object.freeze({
      intro: "/assets/eeveelutions/leafeon/splash-intro.webm",
      loop: "/assets/eeveelutions/leafeon/splash-loop.webm",
      fallbackImg: "/assets/eeveelutions/leafeon/sleep.webp",
      loopTransform: "translate(-7.37%, 0.59%) scale(0.835)",
    }),
  }),
  Object.freeze({
    id: "aether-glaceon",
    label: "Glaceon",
    pokemon: "glaceon",
    swatch: "#67e8f9",
    legacyIds: Object.freeze([]),
    hsl: Object.freeze({ hue: 187, hue2: 199, sat: 82 }),
    lily: Object.freeze({
      hues: Object.freeze([187, 196, 178, 202, 184]),
      sat: 80,
      glowInner: "rgba(103, 232, 249, 0.24)",
      glowMid: "rgba(14, 116, 144, 0.09)",
      stamen: "207, 250, 254",
      mote: "165, 243, 252",
    }),
    splash: Object.freeze({
      intro: "/assets/eeveelutions/glaceon/splash-intro.webm",
      loop: "/assets/eeveelutions/glaceon/splash-loop.webm",
      fallbackImg: "/assets/eeveelutions/glaceon/sleep.webp",
      loopTransform: "translate(0%, 0%) scale(1)",
    }),
  }),
  Object.freeze({
    id: "aether-sylveon",
    label: "Sylveon",
    pokemon: "sylveon",
    swatch: "#f9a8d4",
    legacyIds: Object.freeze([]),
    hsl: Object.freeze({ hue: 328, hue2: 206, sat: 76 }),
    lily: Object.freeze({
      hues: Object.freeze([328, 338, 208, 320, 344]),
      sat: 76,
      glowInner: "rgba(249, 168, 212, 0.24)",
      glowMid: "rgba(147, 197, 253, 0.09)",
      stamen: "252, 231, 243",
      mote: "251, 207, 232",
    }),
    splash: Object.freeze({
      intro: "/assets/eeveelutions/sylveon/splash-intro.webm",
      loop: "/assets/eeveelutions/sylveon/splash-loop.webm",
      fallbackImg: "/assets/eeveelutions/sylveon/sleep.webp",
      loopTransform: "translate(-6.90%, 1.54%) scale(0.806)",
    }),
  }),
  Object.freeze({
    id: "aether-umbreon",
    label: "Umbreon",
    pokemon: "umbreon",
    swatch: "#cbd5e1",
    legacyIds: Object.freeze(["obsidian-mono"]),
    hsl: Object.freeze({ hue: 218, hue2: 212, sat: 18 }),
    lily: Object.freeze({
      hues: Object.freeze([218, 224, 46, 214, 220]),
      sat: 22,
      glowInner: "rgba(148, 163, 184, 0.20)",
      glowMid: "rgba(234, 179, 8, 0.06)",
      stamen: "253, 224, 71",
      mote: "203, 213, 225",
    }),
    splash: Object.freeze({
      intro: "/assets/eeveelutions/umbreon/splash-intro.webm",
      loop: "/assets/eeveelutions/umbreon/splash-loop.webm",
      fallbackImg: "/assets/eeveelutions/umbreon/sleep.gif",
      loopTransform: "translate(-3.83%, 10.57%) scale(0.565)",
    }),
  }),
  Object.freeze({
    id: "aether-eevee",
    label: "Eevee",
    pokemon: "eevee",
    swatch: "#d6a06e",
    legacyIds: Object.freeze([]),
    hsl: Object.freeze({ hue: 29, hue2: 38, sat: 58 }),
    lily: Object.freeze({
      hues: Object.freeze([29, 36, 24, 42, 32]),
      sat: 60,
      glowInner: "rgba(214, 160, 110, 0.22)",
      glowMid: "rgba(146, 92, 46, 0.09)",
      stamen: "245, 222, 195",
      mote: "236, 196, 157",
    }),
    splash: Object.freeze({
      intro: "/assets/eeveelutions/eevee/splash-intro.webm",
      loop: "/assets/eeveelutions/eevee/splash-loop.webm",
      fallbackImg: "/assets/eeveelutions/eevee/sleep.webp",
      loopTransform: "translate(0.01%, 1.85%) scale(0.894)",
    }),
  }),
]);

export const AETHER_SUBTHEME_MAP = Object.freeze(
  Object.fromEntries(AETHER_SUBTHEMES.map((sub) => [sub.id, sub]))
);

export const LEGACY_THEME_ALIASES = Object.freeze(
  Object.fromEntries(
    AETHER_SUBTHEMES.flatMap((sub) =>
      (sub.legacyIds || []).map((oldId) => [oldId, sub.id])
    )
  )
);

export function normalizeAetherThemeId(themeId) {
  const clean = String(themeId || "").trim().toLowerCase();
  if (!clean) return "aether-violet";
  if (clean === "classic-shelf" || clean === "umbra") return clean;
  if (LEGACY_THEME_ALIASES[clean]) return LEGACY_THEME_ALIASES[clean];
  if (AETHER_SUBTHEME_MAP[clean]) return clean;
  return clean;
}

export function getAetherSubtheme(themeId) {
  const norm = normalizeAetherThemeId(themeId);
  return AETHER_SUBTHEME_MAP[norm] || AETHER_SUBTHEME_MAP["aether-violet"];
}

export function getSplashMascotForTheme(themeId) {
  const sub = getAetherSubtheme(themeId);
  const espeon = AETHER_SUBTHEME_MAP["aether-violet"];
  const hasOwnMedia = Boolean(sub.splash.intro || sub.splash.loop);
  if (!hasOwnMedia) {
    return {
      pokemon: espeon.pokemon,
      label: sub.label,
      intro: espeon.splash.intro,
      loop: espeon.splash.loop,
      fallbackImg: espeon.splash.fallbackImg,
      loopTransform: espeon.splash.loopTransform,
      usedFallback: true,
    };
  }
  return {
    pokemon: sub.pokemon,
    label: sub.label,
    intro: sub.splash.intro,
    loop: sub.splash.loop,
    fallbackImg: sub.splash.fallbackImg || espeon.splash.fallbackImg,
    loopTransform: sub.splash.loopTransform || "translate(0%, 0%) scale(1)",
    usedFallback: false,
  };
}
