import { DEFAULT_FONT_ROLE_SETTINGS, parseFontRoleSettings, type FontRoleSettings } from "@lhak/style/obsidian-helpers/font-roles";
import { normalizeConcernKey } from "./core/concern";
import { labelForConcern } from "./core/concern-registry";
import { DEFAULT_VAULT_PATHS, type VaultPaths } from "./vault/reader";

export type WidgetTier = "chip" | "list";

/** The font keys (`fontHeading`, `fontHeadingCustom`, ...) are the shared @lhak/style font-role
 *  setting's, saved under the same names HLTH always used. */
export interface HealthPluginSettings extends VaultPaths, FontRoleSettings {
	deadbandPct: number;
	widgetTier: WidgetTier;
	widgetMaxRows: number;
	widgetShowSparkline: boolean;
	showAllDefault: boolean;
	/** Path to the single Base file whose views a concern header click switches between --
	 *  see `openConcernBase` in dashboard-view.ts. */
	basePath: string;
	/** Per-concern override of the Base *view name* to switch to, for when it differs from the
	 *  concern's display label (dashboard-view.ts falls back to the label when no override is set). */
	concernViewOverrides: Record<string, string>;
	/** Icon override per concern id, for concerns not in the hardcoded CONCERN_CONFIG map
	 *  (core/concern-registry.ts) -- e.g. after renaming a concern, or a wholly new one.
	 *  Purely cosmetic, no vault write. */
	concernIcons: Record<string, string>;
	defaultProfile?: string;
	/** Exact Base view names the "Sync Base views" settings action wrote last run -- the ownership
	 *  manifest deciding which views it may safely regenerate/remove (ticket 08's Resolution,
	 *  decision 3). A same-named view NOT in this list is a pre-existing/hand-authored one and is
	 *  never silently touched -- see `core/base-views.ts`'s `diffBaseViews`. */
	managedBaseViews: string[];
}

/** Renames a concern's key in both settings maps -- the settings-side half of a concern rename
 *  (the vault-side half, rewriting marker `concern:` frontmatter, is renameConcern in vault/writer.ts).
 *  `oldConcern` is already a normalized key; `newConcern` is the raw text the user typed, so it's
 *  re-normalized here to keep both maps keyed by identity, not display casing. */
export function renameConcernInSettings(settings: HealthPluginSettings, oldConcern: string, newConcern: string): void {
	const newKey = normalizeConcernKey(newConcern);
	if (settings.concernViewOverrides[oldConcern] !== undefined) {
		settings.concernViewOverrides[newKey] = settings.concernViewOverrides[oldConcern];
		delete settings.concernViewOverrides[oldConcern];
	} else {
		// No override existed, so the concern header was defaulting to its old label as the Base
		// view name. Renaming would otherwise silently break that lookup -- the Base file's view
		// keeps the old name, but the new label is what gets looked up post-rename. Seed an
		// explicit override pointing back at the old (still-correct) view name.
		settings.concernViewOverrides[newKey] = labelForConcern(oldConcern);
	}
	if (settings.concernIcons[oldConcern] !== undefined) {
		settings.concernIcons[newKey] = settings.concernIcons[oldConcern];
		delete settings.concernIcons[oldConcern];
	}
}

export const DEFAULT_SETTINGS: HealthPluginSettings = {
	...DEFAULT_VAULT_PATHS,
	...DEFAULT_FONT_ROLE_SETTINGS,
	deadbandPct: 0.03,
	widgetTier: "list",
	widgetMaxRows: 4,
	widgetShowSparkline: true,
	showAllDefault: false,
	basePath: "base/Health.base",
	concernViewOverrides: {},
	concernIcons: {},
	defaultProfile: undefined,
	managedBaseViews: [],
};

/** The settings `loadData()` returned, over the defaults. Font keys go through the shared
 *  font-role reader, which keeps every saved choice and reads HLTH's old `"health"` default as
 *  `"default"` (both mean "follow the theme"). Nested maps are copied, never shared with
 *  DEFAULT_SETTINGS. Only keys DEFAULT_SETTINGS has are kept, so a key no code reads any more
 *  (`basesFolder`, `concernBaseOverrides`, `profileLabels`, `concernLabels`) is dropped from
 *  `data.json` on the next save instead of being written back forever. */
export function settingsFromSaved(data: unknown): HealthPluginSettings {
	// Saved data predates the current types (an old font choice is `"health"`), so it is read as unknown.
	const raw = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
	const saved = Object.fromEntries(Object.entries(raw).filter(([key]) => key in DEFAULT_SETTINGS)) as Partial<HealthPluginSettings>;
	return {
		...DEFAULT_SETTINGS,
		...saved,
		...parseFontRoleSettings(saved),
		concernViewOverrides: { ...DEFAULT_SETTINGS.concernViewOverrides, ...saved.concernViewOverrides },
		concernIcons: { ...DEFAULT_SETTINGS.concernIcons, ...saved.concernIcons },
		managedBaseViews: [...(saved.managedBaseViews ?? DEFAULT_SETTINGS.managedBaseViews)],
	};
}
