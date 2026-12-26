import { ItemView, Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { HEALTH_BASES_VIEW_TYPE, HealthBasesView } from "./bases-view";
import { computeDashboardModel, resolveDefaultProfile } from "./core/dashboard";
import { applyFontRoles } from "@lhak/style/obsidian-helpers/font-roles";
import { HEALTH_PLANNER_VIEW_TYPE, HealthPlannerView } from "./planner-view";
import { applyTooltipFonts } from "./render/tooltip";
import { renderHealthWidget, renderHealthWidgetEmpty } from "./render/widget-view";
import { HealthSettingTab } from "./settings-tab";
import { DEFAULT_SETTINGS, settingsFromSaved, type HealthPluginSettings, type WidgetTier } from "./settings";
import { HEALTH_VIEW_TYPE, HealthView } from "./dashboard-view";
import { HEALTH_VISIT_EDITOR_VIEW_TYPE, HealthVisitEditorView } from "./visit-editor-view";
import { scanVault, type VaultPaths, type VaultSnapshot } from "./vault/reader";
import { WidgetRefresh } from "./widget-refresh";

export interface HealthWidgetHandle {
	destroy(): void;
}

export interface HealthWidgetOptions {
	tier?: WidgetTier;
	maxRows?: number;
	onOpenMarker?: (markerId: string) => void;
}

export default class HealthPlugin extends Plugin {
	settings: HealthPluginSettings = DEFAULT_SETTINGS;
	/** One per mounted widget, so a settings save reaches them and unload stops any the host still holds. */
	private readonly widgetRefreshes = new Set<WidgetRefresh>();

	async onload(): Promise<void> {
		this.settings = settingsFromSaved(await this.loadData());
		this.applyFonts();

		this.registerView(HEALTH_VIEW_TYPE, (leaf) => new HealthView(leaf, this));
		this.registerView(HEALTH_PLANNER_VIEW_TYPE, (leaf) => new HealthPlannerView(leaf, this));
		this.registerView(HEALTH_VISIT_EDITOR_VIEW_TYPE, (leaf) => new HealthVisitEditorView(leaf, this));
		this.registerBasesView(HEALTH_BASES_VIEW_TYPE, {
			name: "Health markers",
			icon: "heart-pulse",
			factory: (controller, containerEl) => new HealthBasesView(controller, containerEl, this),
		});
		this.register(() => {
			for (const refresh of this.widgetRefreshes) refresh.stop();
			this.widgetRefreshes.clear();
		});
		this.addSettingTab(new HealthSettingTab(this.app, this));

		this.addCommand({
			id: "open-health-dashboard",
			name: "Open dashboard",
			callback: () => this.activateView(),
		});
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		for (const refresh of this.widgetRefreshes) refresh.schedule();
	}

	/** Dashboard/Planner/Visit-editor share a single tab -- switching between them swaps that one
	 *  leaf's view type in place instead of spawning a new tab per view. Finds any leaf already
	 *  showing one of the three, preferring an exact match so a same-type reopen doesn't re-tab. */
	private findHealthLeaf(exactType: string): WorkspaceLeaf | undefined {
		const { workspace } = this.app;
		return (
			workspace.getLeavesOfType(exactType)[0] ??
			workspace.getLeavesOfType(HEALTH_VIEW_TYPE)[0] ??
			workspace.getLeavesOfType(HEALTH_PLANNER_VIEW_TYPE)[0] ??
			workspace.getLeavesOfType(HEALTH_VISIT_EDITOR_VIEW_TYPE)[0]
		);
	}

	async openVisitEditor(initialDate?: string, mode: "add" | "edit" = "add", person?: string): Promise<void> {
		const snapshot = await this.scanVault();
		const targetPerson = resolveDefaultProfile(snapshot.profiles, this.settings.defaultProfile, person)?.person;
		if (!targetPerson) {
			new Notice("Add a profile note before recording a lab visit.");
			return;
		}

		const { workspace } = this.app;
		const leaf = this.findHealthLeaf(HEALTH_VISIT_EDITOR_VIEW_TYPE) ?? workspace.getLeaf("tab");
		await leaf.setViewState({
			type: HEALTH_VISIT_EDITOR_VIEW_TYPE,
			active: true,
			state: { person: targetPerson, initialDate, mode },
		});
		await workspace.revealLeaf(leaf);
	}

	refreshOpenViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(HEALTH_VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof HealthView) void view.reload();
		}
	}

	/** Makes `el` a view root: `.lk-root` scopes the @lhak/style alias layer to it, and the font
	 *  settings go on it inline (`applyFontRoles`), which beats the alias layer's `.lk-root` rule.
	 *  The default choice removes the property, so the theme's font shows through. */
	applyViewRoot(el: HTMLElement): void {
		el.addClass("lk-root");
		applyFontRoles(el, this.settings);
	}

	/** Applies current font settings to every already-open Dashboard/Planner/Visit-editor leaf
	 *  and the shared tooltip -- called after a font setting changes. Freshly-opened views apply
	 *  their own fonts via `applyViewRoot` in their render entry point, so this only needs to
	 *  cover the "already open while settings changed" case. */
	applyFonts(): void {
		for (const type of [HEALTH_VIEW_TYPE, HEALTH_PLANNER_VIEW_TYPE, HEALTH_VISIT_EDITOR_VIEW_TYPE]) {
			for (const leaf of this.app.workspace.getLeavesOfType(type)) {
				if (leaf.view instanceof ItemView) this.applyViewRoot(leaf.view.contentEl);
			}
		}
		applyTooltipFonts(this.settings);
	}

	scanVault(paths?: VaultPaths): Promise<VaultSnapshot> {
		return scanVault(this.app, paths ?? this.settings);
	}

	/** Public API — mounts a compact widget (e.g. into the lhak-dashboard host). It keeps itself up to
	 *  date (`WidgetRefresh`) until `destroy()`; the host sends it no refresh events. */
	mountHealthWidget(container: HTMLElement, opts: HealthWidgetOptions = {}): HealthWidgetHandle {
		const root = createDiv();
		container.appendChild(root);

		const refresh = new WidgetRefresh({
			watchVault: (cb) => this.watchVault(cb),
			paths: () => this.settings,
			redraw: (isCurrent) => this.renderWidgetInto(root, opts, isCurrent),
		});
		this.widgetRefreshes.add(refresh);

		return {
			destroy: () => {
				this.widgetRefreshes.delete(refresh);
				refresh.stop();
				root.remove();
			},
		};
	}

	/** Metadata `changed`, not vault `modify`: the scan reads frontmatter from the metadata cache, which
	 *  lags the write. It does not fire for a rename or delete, so those are watched as well. */
	private watchVault(cb: (paths: string[]) => void): () => void {
		const { metadataCache, vault } = this.app;
		const changed = metadataCache.on("changed", (file) => cb([file.path]));
		const renamed = vault.on("rename", (file, oldPath) => cb([file.path, oldPath]));
		const deleted = vault.on("delete", (file) => cb([file.path]));
		return () => {
			metadataCache.offref(changed);
			vault.offref(renamed);
			vault.offref(deleted);
		};
	}

	private async renderWidgetInto(root: HTMLElement, opts: HealthWidgetOptions, isCurrent: () => boolean): Promise<void> {
		const snapshot = await this.scanVault();
		if (!isCurrent()) return;

		const profile = resolveDefaultProfile(snapshot.profiles, this.settings.defaultProfile);

		if (!profile) {
			renderHealthWidgetEmpty(root, "No profile configured yet.");
			return;
		}

		const model = computeDashboardModel(snapshot.markers, snapshot.visits, profile, { deadbandPct: this.settings.deadbandPct });
		if (model.markers.length === 0) {
			renderHealthWidgetEmpty(root, "No visits recorded yet.");
			return;
		}

		renderHealthWidget(root, model, {
			tier: opts.tier ?? this.settings.widgetTier,
			maxRows: opts.maxRows ?? this.settings.widgetMaxRows,
			showSparkline: this.settings.widgetShowSparkline,
			onOpenDashboard: () => void this.activateView(),
			onOpenMarker: opts.onOpenMarker,
		});
	}

	async activateView(person?: string): Promise<void> {
		const { workspace } = this.app;

		const leaf = this.findHealthLeaf(HEALTH_VIEW_TYPE) ?? workspace.getLeaf("tab");
		if (leaf.view.getViewType() !== HEALTH_VIEW_TYPE) {
			await leaf.setViewState({ type: HEALTH_VIEW_TYPE, active: true, state: person ? { person } : undefined });
		}

		await workspace.revealLeaf(leaf);
	}

	async activatePlannerView(): Promise<void> {
		const { workspace } = this.app;

		const leaf = this.findHealthLeaf(HEALTH_PLANNER_VIEW_TYPE) ?? workspace.getLeaf("tab");
		if (leaf.view.getViewType() !== HEALTH_PLANNER_VIEW_TYPE) await leaf.setViewState({ type: HEALTH_PLANNER_VIEW_TYPE, active: true });

		await workspace.revealLeaf(leaf);
	}
}
