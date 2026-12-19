import { Notice, type SettingDefinitionItem, type SettingDefinitionList, type SettingDefinitionPage, type SettingDefinitionRender } from "obsidian";
import { IconSuggest } from "@lhak/style/obsidian-helpers";
import { groupByConcern, normalizeConcernKey } from "./core/concern";
import { labelForConcern } from "./core/concern-registry";
import type { MarkerNote } from "./core/types";
import { iconForConcern } from "./render/icons";
import { moveItem, saveOrder, type SettingsSectionContext } from "./settings-context";
import { ConcernOverrideModal } from "./settings-modals";
import type { VaultSnapshot } from "./vault/reader";
import { renameConcern as renameConcernInVault, saveMarkerOrder } from "./vault/writer";

/** The "Concerns" settings page: concern → base view overrides, then one sub-page per concern with
 *  its rename, icon and marker order -- the concern-taxonomy half of the settings tab, split out from
 *  profile management (settings-profile-section.ts). Builds definitions only; the tab renders them. */
export class ConcernSection {
	constructor(private readonly ctx: SettingsSectionContext) {}

	page(snapshot: VaultSnapshot | undefined): SettingDefinitionPage {
		return {
			type: "page",
			name: "Concerns",
			desc: "Base view overrides, and each concern's name, icon and marker order.",
			items: [this.overridesList(), ...this.concernGroups(snapshot)],
		};
	}

	private overridesList(): SettingDefinitionList {
		const overrides = this.ctx.plugin.settings.concernViewOverrides;
		const concerns = Object.keys(overrides);
		return {
			type: "list",
			heading: "Base view overrides",
			emptyState:
				"A concern header switches the base file (see base file path) to the view named after the concern. Add an override when that view has another name.",
			addItem: {
				name: "Add override",
				action: () =>
					new ConcernOverrideModal(this.ctx.app, (concern, viewName) => {
						overrides[normalizeConcernKey(concern)] = viewName;
						void this.ctx.saveQuiet().then(() => this.ctx.rebuild());
					}).open(),
			},
			onDelete: (index) => {
				const concern = concerns[index];
				if (concern === undefined) return;
				delete overrides[concern];
				void this.ctx.saveQuiet().then(() => this.ctx.rebuild());
			},
			items: concerns.map(
				(concern): SettingDefinitionRender => ({
					name: labelForConcern(concern),
					desc: "Base view this concern's header opens.",
					aliases: ["base view", "override"],
					render: (setting) => {
						setting.addText((text) =>
							text.setValue(overrides[concern] ?? "").onChange((value) => {
								overrides[concern] = value;
								void this.ctx.saveQuiet();
							}),
						);
					},
				}),
			),
		};
	}

	/** Which dashboard column (left/center/right) a concern lands in is NOT configurable here --
	 *  it's a hardcoded, deliberately-stable pin (CONCERN_CONFIG in core/concern-registry.ts).
	 *  Marker order only controls marker order within a concern. */
	private concernGroups(snapshot: VaultSnapshot | undefined): SettingDefinitionItem[] {
		const byConcern = groupByConcern(snapshot?.markers ?? [], (marker) => marker.concern.map(normalizeConcernKey));
		const concerns = [...byConcern.keys()].sort((a, b) => a.localeCompare(b));
		const markerCount = snapshot?.markers.length ?? 0;
		const status = snapshot
			? concerns.length === 0
				? `No markers with a concern yet in ${this.ctx.plugin.settings.markersFolder}.`
				: `${markerCount} markers in ${concerns.length} concerns, from ${this.ctx.plugin.settings.markersFolder}.`
			: "Loading markers…";
		return [
			{
				type: "group",
				heading: "Concerns",
				items: [
					this.ctx.statusRow("Markers", status),
					...concerns.map((concern) => {
						const markers = byConcern
							.get(concern)!
							.sort((a, b) => (a.order ?? Number.POSITIVE_INFINITY) - (b.order ?? Number.POSITIVE_INFINITY) || a.name.localeCompare(b.name));
						return this.concernPage(concern, markers, snapshot);
					}),
				],
			},
		];
	}

	private concernPage(concern: string, markers: MarkerNote[], snapshot: VaultSnapshot | undefined): SettingDefinitionPage {
		return {
			type: "page",
			name: labelForConcern(concern),
			// Said once here, not on every marker row: there it repeated down the list and matched
			// every marker in a settings search for "marker" or "order".
			desc: `${markers.length} ${markers.length === 1 ? "marker" : "markers"}. Drag them to reorder; a drop writes order: to each marker note.`,
			items: [
				{ type: "group", items: [this.renameRow(concern, snapshot), this.iconRow(concern)] },
				{
					type: "list",
					heading: "Marker order",
					emptyState: "No markers.",
					onReorder: (from, to) => void this.saveConcernOrder(moveItem(markers, from, to)).then(() => this.ctx.rebuild()),
					items: markers.map((marker) => ({ name: marker.name })),
				},
			],
		};
	}

	private renameRow(concern: string, snapshot: VaultSnapshot | undefined): SettingDefinitionRender {
		return {
			name: "Rename concern",
			desc: "Rewrites concern: on every marker note in this group -- a real rename, not a display override. Carries over its base view override and icon, if either is set.",
			render: (setting) => {
				let renameTo = "";
				setting
					.addText((text) => text.setPlaceholder(labelForConcern(concern)).onChange((value) => (renameTo = value)))
					.addButton((btn) => btn.setButtonText("Rename").onClick(() => void this.renameConcern(snapshot, concern, renameTo)));
			},
		};
	}

	private iconRow(concern: string): SettingDefinitionRender {
		return {
			name: "Icon",
			desc: 'Lucide icon name (e.g. "activity", "droplet") shown next to this column\'s header. Leave blank for the built-in default.',
			aliases: ["lucide"],
			render: (setting) => {
				const icons = this.ctx.plugin.settings.concernIcons;
				const preview = setting.controlEl.createSpan({ cls: "hlth-icon-preview" });
				preview.appendChild(iconForConcern(concern, icons));
				setting.addText((text) => {
					new IconSuggest(this.ctx.app, text.inputEl);
					text.setPlaceholder("(Default)")
						.setValue(icons[concern] ?? "")
						.onChange((value) => {
							if (value.trim()) icons[concern] = value.trim();
							else delete icons[concern];
							preview.empty();
							preview.appendChild(iconForConcern(concern, icons));
							void this.ctx.save();
						});
				});
			},
		};
	}

	private async renameConcern(snapshot: VaultSnapshot | undefined, oldConcern: string, newConcernRaw: string): Promise<void> {
		const newConcern = newConcernRaw.trim();
		if (!newConcern || newConcern === oldConcern) {
			new Notice("Enter a different name.");
			return;
		}

		await renameConcernInVault(this.ctx.app, this.ctx.plugin.settings, snapshot?.markers ?? [], oldConcern, newConcern);

		await this.ctx.save();
		new Notice(`Renamed "${oldConcern}" to "${newConcern}".`);
		await this.ctx.reload();
	}

	private async saveConcernOrder(order: MarkerNote[]): Promise<void> {
		const paths = this.ctx.plugin.settings;
		await saveOrder(this.ctx, order, (marker) => marker.id, (id, position) => saveMarkerOrder(this.ctx.app, paths, id, position));
	}
}
