import { Notice, type SettingDefinitionPage, type SettingDefinitionRender } from "obsidian";
import { parseAllergies, validateProfileInput } from "./core/entry";
import type { ProfileNote } from "./core/types";
import { moveItem, saveOrder, type SettingsSectionContext } from "./settings-context";
import { EMPTY_PROFILE_DRAFT, ProfileModal, type ProfileDraft } from "./settings-modals";
import type { VaultSnapshot } from "./vault/reader";
import { renameProfile as renameProfileInVault, saveProfileNote, saveProfileOrder as saveProfileOrderInVault } from "./vault/writer";

/** The "Profiles" settings page: one list that orders the dashboard's profile switcher, opens each
 *  profile in a modal to edit or rename it, and adds new ones -- the profile-management half of the
 *  settings tab, split out from concern taxonomy (settings-concern-section.ts). These rows edit
 *  profile notes, not `data.json`. Owns the "add a profile" draft so it survives a rebuild. */
export class ProfileSection {
	private newProfile: ProfileDraft = { ...EMPTY_PROFILE_DRAFT };

	constructor(private readonly ctx: SettingsSectionContext) {}

	page(snapshot: VaultSnapshot | undefined): SettingDefinitionPage {
		const profiles = snapshot?.profiles ?? [];
		const status = snapshot ? `${profiles.length} ${profiles.length === 1 ? "profile" : "profiles"}, from ${this.ctx.plugin.settings.profilesFolder}.` : "Loading profiles…";
		return {
			type: "page",
			name: "Profiles",
			desc: "Drag profiles to reorder the dashboard's profile switcher; edit or add them. These edit profile notes, not plugin settings.",
			items: [
				{ type: "group", items: [this.ctx.statusRow("Profile notes", status)] },
				{
					type: "list",
					heading: "Profiles",
					emptyState: "No profiles yet.",
					addItem: { name: "Add profile", action: () => this.openAdd(snapshot) },
					onReorder: (from, to) => void this.saveProfileOrder(moveItem(profiles, from, to)).then(() => this.ctx.rebuild()),
					items: profiles.map((profile) => this.profileRow(profile)),
				},
			],
		};
	}

	private profileRow(profile: ProfileNote): SettingDefinitionRender {
		return {
			name: profile.person,
			aliases: ["profile"],
			render: (setting) => {
				setting.addExtraButton((btn) => btn.setIcon("pencil").setTooltip("Edit profile").onClick(() => this.openEdit(profile)));
			},
		};
	}

	private openAdd(snapshot: VaultSnapshot | undefined): void {
		new ProfileModal(this.ctx.app, "add", this.newProfile, async (draft) => {
			// Kept between openings, so a closed modal doesn't lose what was typed.
			this.newProfile = draft;
			const person = draft.person.trim();
			const error = validateProfileInput(person, draft.sex);
			if (error) {
				new Notice(error);
				return false;
			}
			if (snapshot?.profiles.some((p) => p.person === person)) {
				new Notice(`Profile "${person}" already exists.`);
				return false;
			}
			await this.saveProfile(person, draft);
			this.newProfile = { ...EMPTY_PROFILE_DRAFT };
			new Notice(`Added profile for ${person}.`);
			return true;
		}).open();
	}

	private openEdit(profile: ProfileNote): void {
		const initial: ProfileDraft = {
			person: profile.person,
			sex: profile.sex,
			dob: profile.dob ?? "",
			bloodType: profile.bloodType ?? "",
			allergies: (profile.allergies ?? []).join(", "),
		};
		new ProfileModal(this.ctx.app, "edit", initial, async (draft) => {
			const person = draft.person.trim();
			if (!person) {
				new Notice("Person is required.");
				return false;
			}
			if (person !== profile.person) {
				try {
					await renameProfileInVault(this.ctx.app, this.ctx.plugin.settings, profile.person, person);
				} catch (err) {
					new Notice(err instanceof Error ? err.message : String(err));
					return false;
				}
				// The rename can repoint `defaultProfile`.
				await this.ctx.save();
			}
			await this.saveProfile(person, draft);
			new Notice(person === profile.person ? `Saved profile for ${person}.` : `Renamed profile "${profile.person}" to "${person}".`);
			return true;
		}).open();
	}

	private async saveProfile(person: string, draft: ProfileDraft): Promise<void> {
		await saveProfileNote(this.ctx.app, this.ctx.plugin.settings, person, {
			sex: draft.sex,
			dob: draft.dob || undefined,
			bloodType: draft.bloodType || undefined,
			allergies: parseAllergies(draft.allergies),
		});
		await this.ctx.reload();
	}

	private async saveProfileOrder(order: ProfileNote[]): Promise<void> {
		const paths = this.ctx.plugin.settings;
		await saveOrder(this.ctx, order, (profile) => profile.person, (id, position) => saveProfileOrderInVault(this.ctx.app, paths, id, position));
	}
}
