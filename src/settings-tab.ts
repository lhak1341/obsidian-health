import { normalizePath, Notice, PluginSettingTab, type App, type SettingDefinition, type SettingDefinitionItem, type SettingDefinitionRender } from "obsidian";
import { fontRoleDefinitions, type FontRole } from "@lhak/style/obsidian-helpers";
import { BaseViewSyncModal, notifySyncAborted, notifySyncResult } from "./base-view-sync-modal";
import type { DesiredBaseView } from "./core/base-views";
import type HealthPlugin from "./main";
import { ConcernSection } from "./settings-concern-section";
import type { SettingsSectionContext } from "./settings-context";
import { deadbandError, maxRowsError, readControl, writeControl } from "./settings-controls";
import { SettingsDirtyTracker } from "./settings-dirty-tracker";
import { ProfileSection } from "./settings-profile-section";
import { SettingsSnapshot } from "./settings-snapshot";
import { applyBaseViewSync, planBaseViewSync, type BaseViewSyncPlan } from "./vault/base-view-sync";
import type { VaultSnapshot } from "./vault/reader";

/** The settings tab, declared as definitions (Obsidian 1.13), so Obsidian renders the rows and finds
 *  them in its settings search. `control` rows read and write through `settings-controls.ts`; rows
 *  built from the vault (default profile, Concerns, Profiles) read a snapshot that loads lazily --
 *  never in `getSettingDefinitions()`, which Obsidian also calls at plugin load to index search. */
export class HealthSettingTab extends PluginSettingTab {
	// The settings modal is an overlay -- an open dashboard behind it can't be seen anyway, so
	// there's no point refreshing it after every single drag. Batch to one rescan on tab close.
	private readonly tracker: SettingsDirtyTracker;
	private readonly snapshot: SettingsSnapshot<VaultSnapshot>;

	private readonly concernSection: ConcernSection;
	private readonly profileSection: ProfileSection;

	constructor(
		app: App,
		private readonly plugin: HealthPlugin,
	) {
		super(app, plugin);
		this.snapshot = new SettingsSnapshot(
			() => this.plugin.scanVault(this.plugin.settings),
			() => {
				const { markersFolder, profilesFolder, plansFolder, visitsFolder } = this.plugin.settings;
				return JSON.stringify([markersFolder, profilesFolder, plansFolder, visitsFolder]);
			},
		);
		this.tracker = new SettingsDirtyTracker(
			() => this.plugin.saveSettings(),
			() => this.rescan(),
		);
		const ctx: SettingsSectionContext = {
			app: this.app,
			plugin: this.plugin,
			markDirty: () => this.tracker.markDirty(),
			save: () => this.tracker.save(),
			saveQuiet: () => this.tracker.saveQuiet(),
			rebuild: () => this.rebuild(),
			reload: () => this.tracker.reload(),
			statusRow: (name, desc) => this.statusRow(name, desc),
		};
		this.concernSection = new ConcernSection(ctx);
		this.profileSection = new ProfileSection(ctx);
	}

	override getControlValue(key: string): unknown {
		return readControl(this.plugin.settings, key);
	}

	/** Every control write goes through the dirty tracker, which saves now and refreshes open
	 *  dashboards once on tab close; the default write would skip both. A changed folder only marks
	 *  the snapshot stale: a rebuild here would empty the field being typed in, so the rescan waits
	 *  until a page built from the vault renders. */
	override async setControlValue(key: string, value: unknown): Promise<void> {
		const effect = writeControl(this.plugin.settings, key, value, normalizePath);
		await this.tracker.save();
		if (effect.fonts) this.plugin.applyFonts();
		if (effect.visibility) this.refreshDomState();
	}

	hide(): void {
		if (this.tracker.consumeDirty()) this.plugin.refreshOpenViews();
		// Notes may change while the tab is closed; the next opening rescans.
		this.snapshot.invalidate();
	}

	private async rescan(): Promise<void> {
		this.snapshot.invalidate();
		await this.snapshot.load();
		this.rebuild();
	}

	/** Rebuilds the rows where the user is. Rebuilding empties the tab first, which collapses its
	 *  scroll container and clamps its scroll to the top, so the position is read before and
	 *  restored after. Never from a text field's keystroke: the rebuilt field comes back empty. */
	private rebuild(): void {
		const scroller = scrollingAncestor(this.containerEl);
		const top = scroller?.scrollTop ?? 0;
		this.update();
		if (scroller) scroller.scrollTop = top;
	}

	private ensureSnapshot(): void {
		this.snapshot.ensureFresh(() => this.rebuild());
	}

	private statusRow(name: string, desc: string): SettingDefinitionRender {
		return {
			name,
			desc,
			searchable: false,
			render: () => this.ensureSnapshot(),
		};
	}

	override getSettingDefinitions(): SettingDefinitionItem[] {
		const snapshot = this.snapshot.current;
		const font = (role: FontRole, name: string, desc: string) =>
			fontRoleDefinitions({ role, name, desc, defaultLabel: "Health default (theme fonts)", settings: () => this.plugin.settings });
		const folder = (name: string, key: "markersFolder" | "profilesFolder" | "plansFolder" | "visitsFolder"): SettingDefinition => ({
			name,
			aliases: ["folder", "path"],
			control: { type: "folder", key },
		});

		return [
			{
				type: "group",
				heading: "Vault paths",
				items: [
					folder("Markers folder", "markersFolder"),
					folder("Profiles folder", "profilesFolder"),
					folder("Plans folder", "plansFolder"),
					folder("Visits folder", "visitsFolder"),
					{
						name: "Base file path",
						desc: "Single .base file a concern header switches views on -- not a folder. Doesn't affect vault scanning.",
						aliases: ["bases"],
						control: { type: "file", key: "basePath", placeholder: "No base file", filter: (file) => file.extension === "base" },
					},
					{
						name: "Sync base views",
						desc: "Generates/updates the concern and per-profile views in the base file above from current markers and profiles. Shows what would change before writing anything.",
						aliases: ["bases"],
						action: () => void this.syncBaseViews(),
					},
				],
			},
			{
				type: "group",
				heading: "Appearance",
				items: [
					...font("heading", "Heading font", "Font for marker names, concern headers, and the tooltip."),
					...font("body", "Body font", "Font for descriptions and other body text."),
					...font("mono", "Monospace font", "Font for lab values and other numeric/data-style text."),
				],
			},
			{
				type: "group",
				heading: "Dashboard",
				items: [
					{
						name: "Arrow deadband",
						desc: "Percent change below which the trend arrow shows flat.",
						aliases: ["trend", "percent"],
						control: { type: "number", key: "deadbandPct", min: 0, step: "any", validate: deadbandError },
					},
					{
						name: "Show all markers by default",
						desc: "Opens the dashboard with the full marker list instead of just the curated set.",
						control: { type: "toggle", key: "showAllDefault" },
					},
					this.defaultProfileRow(snapshot),
				],
			},
			{
				type: "group",
				heading: "Lhak-dashboard widget",
				items: [
					{ name: "Tier", aliases: ["widget"], control: { type: "dropdown", key: "widgetTier", options: { chip: "Chip", list: "List" } } },
					{
						name: "Max rows",
						desc: "Applies to the list tier.",
						aliases: ["widget"],
						control: { type: "number", key: "widgetMaxRows", min: 1, step: 1, validate: maxRowsError },
					},
					{ name: "Show sparkline", desc: "Applies to the list tier.", aliases: ["widget"], control: { type: "toggle", key: "widgetShowSparkline" } },
				],
			},
			{
				type: "group",
				heading: "Concerns and profiles",
				items: [this.concernSection.page(snapshot), this.profileSection.page(snapshot)],
			},
		];
	}

	/** A dropdown whose options come from the vault, so a `render` row: it starts the first scan
	 *  when the tab opens, and fills in once the rebuild after it lands. Writes route through
	 *  `setControlValue` like the control rows. A saved profile no note has any more stays listed,
	 *  so opening the tab doesn't silently show "(First profile)" for it. */
	private defaultProfileRow(snapshot: VaultSnapshot | undefined): SettingDefinitionRender {
		return {
			name: "Default profile",
			desc: "Profile the dashboard loads on open.",
			aliases: ["person"],
			render: (setting) => {
				this.ensureSnapshot();
				const current = readControl(this.plugin.settings, "defaultProfile") as string;
				setting.addDropdown((dropdown) => {
					dropdown.addOption("", snapshot ? "(First profile)" : "(First profile) -- loading profiles…");
					const people = (snapshot?.profiles ?? []).map((p) => p.person);
					if (current && !people.includes(current)) people.push(current);
					for (const person of people) dropdown.addOption(person, person);
					dropdown.setValue(current);
					dropdown.onChange((value) => void this.setControlValue("defaultProfile", value));
				});
			},
		};
	}

	/** Adapter for the "Sync base views" action: builds the plan, shows it in a confirm modal, and on
	 *  confirm applies it -- see `vault/base-view-sync.ts` for the plan/apply split and ticket 08's
	 *  Resolution for the full design rationale (surgical splice, ownership manifest, single
	 *  preview-then-confirm, re-verify-before-write). Waits for the vault scan if it hasn't landed. */
	private async syncBaseViews(): Promise<void> {
		const snapshot = await this.snapshot.load();
		const plan = await planBaseViewSync(this.app, this.plugin.settings, snapshot.markers, snapshot.profiles);
		if (!plan) {
			new Notice(`Base file not found: ${this.plugin.settings.basePath}`);
			return;
		}

		new BaseViewSyncModal(this.app, plan, (collisionsApproved) => void this.confirmBaseViewSync(plan, collisionsApproved)).open();
	}

	private async confirmBaseViewSync(plan: BaseViewSyncPlan, collisionsApproved: DesiredBaseView[]): Promise<void> {
		const ok = await applyBaseViewSync(this.app, this.plugin.settings, plan, collisionsApproved);
		if (!ok) {
			notifySyncAborted();
			return;
		}
		notifySyncResult(plan.diff);
		await this.tracker.save();
	}
}

/** The element that scrolls `el` (itself or its nearest ancestor with scrolled content), if any. */
function scrollingAncestor(el: HTMLElement): HTMLElement | null {
	for (let node: HTMLElement | null = el; node; node = node.parentElement) {
		if (node.scrollTop > 0) return node;
	}
	return null;
}
