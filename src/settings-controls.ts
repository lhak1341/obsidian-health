import { FONT_ROLE_KEYS, type FontSource } from "@lhak/style/obsidian-helpers/font-roles";
import type { HealthPluginSettings, WidgetTier } from "./settings";

/** The keys of the settings tab's `control` rows, which Obsidian passes to
 *  `getControlValue`/`setControlValue`. Each names a top-level setting; `deadbandPct` is shown
 *  as a percent and stored as a fraction, and `defaultProfile` reads `""` for "first profile". */
const CONTROL_KEYS = [
	"markersFolder",
	"profilesFolder",
	"plansFolder",
	"visitsFolder",
	"basePath",
	"fontHeading",
	"fontHeadingCustom",
	"fontBody",
	"fontBodyCustom",
	"fontMono",
	"fontMonoCustom",
	"deadbandPct",
	"showAllDefault",
	"defaultProfile",
	"widgetTier",
	"widgetMaxRows",
	"widgetShowSparkline",
] as const;
export type ControlKey = (typeof CONTROL_KEYS)[number];

const PATH_KEYS: readonly ControlKey[] = ["markersFolder", "profilesFolder", "plansFolder", "visitsFolder"];
const FONT_SOURCE_KEYS: readonly string[] = Object.values(FONT_ROLE_KEYS).map((k) => k.source);
const FONT_CUSTOM_KEYS: readonly string[] = Object.values(FONT_ROLE_KEYS).map((k) => k.custom);

/** What the tab must do after a write, beyond saving. */
export interface ControlEffect {
	/** A vault folder changed, so the cached vault snapshot no longer matches the settings. */
	pathsChanged: boolean;
	/** A font setting changed: re-apply fonts to open views. */
	fonts: boolean;
	/** A font source changed, which shows or hides its custom row: call `refreshDomState()`. */
	visibility: boolean;
}

function controlKey(key: string): ControlKey {
	const known = CONTROL_KEYS.find((k) => k === key);
	// A typo in a definition would otherwise read undefined and write a stray key.
	if (!known) throw new Error(`Health: unknown settings control "${key}"`);
	return known;
}

/** The value a control row shows. Throws on a key no row has. */
export function readControl(settings: HealthPluginSettings, key: string): unknown {
	const k = controlKey(key);
	if (k === "deadbandPct") return Math.round(settings.deadbandPct * 1000) / 10;
	if (k === "defaultProfile") return settings.defaultProfile ?? "";
	return settings[k];
}

/** Rejects a deadband that is not a percent of 0 or more; a `number` control's `validate`. */
export function deadbandError(pct: number): string | undefined {
	return Number.isFinite(pct) && pct >= 0 ? undefined : "Enter a percent of 0 or more.";
}

/** Rejects a row count that is not a whole number above 0; a `number` control's `validate`. */
export function maxRowsError(rows: number): string | undefined {
	return Number.isInteger(rows) && rows > 0 ? undefined : "Enter a whole number above 0.";
}

/** Writes a control row's new value into `settings` and says what else the write needs. Paths go
 *  through `normalize` (Obsidian's `normalizePath`, passed in so this module never loads
 *  `obsidian`). An invalid number is ignored, as the old text fields did. Throws on a key no row has. */
export function writeControl(settings: HealthPluginSettings, key: string, value: unknown, normalize: (path: string) => string): ControlEffect {
	const k = controlKey(key);
	const effect: ControlEffect = { pathsChanged: false, fonts: false, visibility: false };
	const text = typeof value === "string" ? value.trim() : "";
	if (PATH_KEYS.includes(k)) {
		const before = settings[k as keyof HealthPluginSettings];
		const next = normalize(text);
		(settings as unknown as Record<string, string>)[k] = next;
		effect.pathsChanged = before !== next;
		return effect;
	}
	if (FONT_SOURCE_KEYS.includes(k)) {
		(settings as unknown as Record<string, FontSource>)[k] = value as FontSource;
		return { ...effect, fonts: true, visibility: true };
	}
	if (FONT_CUSTOM_KEYS.includes(k)) {
		(settings as unknown as Record<string, string>)[k] = text;
		return { ...effect, fonts: true };
	}
	switch (k) {
		case "basePath":
			// The file picker's clear button writes "": keep it empty rather than normalizing to "/".
			settings.basePath = text ? normalize(text) : "";
			break;
		case "deadbandPct":
			if (typeof value === "number" && !deadbandError(value)) settings.deadbandPct = value / 100;
			break;
		case "widgetMaxRows":
			if (typeof value === "number" && !maxRowsError(value)) settings.widgetMaxRows = value;
			break;
		case "defaultProfile":
			settings.defaultProfile = text || undefined;
			break;
		case "widgetTier":
			if (value === "chip" || value === "list") settings.widgetTier = value satisfies WidgetTier;
			break;
		case "showAllDefault":
		case "widgetShowSparkline":
			settings[k] = value === true;
			break;
	}
	return effect;
}
