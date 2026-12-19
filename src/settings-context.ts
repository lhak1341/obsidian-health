import type { App, SettingDefinitionRender } from "obsidian";
import type HealthPlugin from "./main";

/** Shared handle a settings-tab section needs from its host tab: identity (app/plugin), the two
 *  lifecycle callbacks every mutating action ends with (persist, then rebuild the definitions so
 *  other sections reading the same snapshot stay in sync), and the dirty flag that defers the
 *  open-dashboard refresh to tab close instead of firing on every drag/keystroke. */
export interface SettingsSectionContext {
	app: App;
	plugin: HealthPlugin;
	markDirty(): void;
	save(): Promise<void>;
	/** Persists without marking dirty -- only for mutations that don't affect the open dashboard
	 *  (e.g. Concern -> Base override CRUD, which only changes a header's clicked-through link). */
	saveQuiet(): Promise<void>;
	/** Rebuild the tab's definitions from the cached snapshot (keeping the scroll position) -- no
	 *  vault rescan. Never from a text field's keystroke: the rebuilt field comes back empty. */
	rebuild(): void;
	/** Rescan the vault, then rebuild. Needed after a write whose effect on the snapshot isn't safe
	 *  to hand-patch in memory (a rename, a profile save). */
	reload(): Promise<void>;
	/** A row that shows where the snapshot stands (counts, or "Loading…") and, whenever it renders,
	 *  starts a rescan if the snapshot is missing or the vault paths changed since it was taken.
	 *  Each page built from the snapshot carries one, so opening the page refreshes it. */
	statusRow(name: string, desc: string): SettingDefinitionRender;
}

/** `items` with the entry at `from` moved to `to`, as a `list` definition's `onReorder(old, new)`
 *  reports a drag. A copy; out-of-range indices return the list unchanged. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
	const next = [...items];
	if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
	const [moved] = next.splice(from, 1);
	next.splice(to, 0, moved);
	return next;
}

/** Writes sparse `order:` values (10, 20, 30…) for a full drag-reordered list, one vault write per
 *  item via `persistOne`, then marks the tab dirty -- shared by ConcernSection.saveConcernOrder and
 *  ProfileSection.saveProfileOrder, which otherwise duplicated this exact algorithm. Mutates each
 *  item's `order` field in place, matching how both callers already read it back for re-rendering.
 *  Deliberately calls `markDirty()`, not `reload()` -- the items' `order` is patched in place, so a
 *  rescan would only cost a vault pass. */
export async function saveOrder<T extends { order?: number }>(
	ctx: SettingsSectionContext,
	order: T[],
	getId: (item: T) => string,
	persistOne: (id: string, order: number) => Promise<void>,
): Promise<void> {
	order.forEach((item, i) => (item.order = (i + 1) * 10));
	await Promise.all(order.map((item) => persistOne(getId(item), item.order!)));
	ctx.markDirty();
}
