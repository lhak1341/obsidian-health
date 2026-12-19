import { Modal, Notice, Setting, type App } from "obsidian";
import type { PersonSex } from "./core/types";

/** "Add override" for the Concerns page's base-view override list: a concern and the base view its
 *  header should open. Closes once `onSubmit` accepts both. */
export class ConcernOverrideModal extends Modal {
	private concern = "";
	private viewName = "";

	constructor(
		app: App,
		private readonly onSubmit: (concern: string, viewName: string) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle("Add base view override");
		this.contentEl.createEl("p", {
			cls: "setting-item-description",
			text: "A concern header switches the base file to the view named after the concern. Add an override when that view has another name.",
		});
		new Setting(this.contentEl).setName("Concern").addText((text) => text.onChange((value) => (this.concern = value)));
		new Setting(this.contentEl).setName("View name").addText((text) => text.onChange((value) => (this.viewName = value)));
		new Setting(this.contentEl).addButton((btn) =>
			btn
				.setButtonText("Add")
				.setCta()
				.onClick(() => {
					if (!this.concern.trim() || !this.viewName.trim()) {
						new Notice("Both concern and view name are required.");
						return;
					}
					this.onSubmit(this.concern, this.viewName.trim());
					this.close();
				}),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export interface ProfileDraft {
	person: string;
	sex: PersonSex;
	dob: string;
	bloodType: string;
	allergies: string;
}

export const EMPTY_PROFILE_DRAFT: Readonly<ProfileDraft> = { person: "", sex: "m", dob: "", bloodType: "", allergies: "" };

/** Adds or edits a profile note. The fields collect a draft and one button writes it, so a profile
 *  note is never rewritten per keystroke. Stays open when `onSubmit` resolves false (a validation
 *  or rename error it has already reported). */
export class ProfileModal extends Modal {
	private readonly draft: ProfileDraft;

	constructor(
		app: App,
		private readonly mode: "add" | "edit",
		initial: ProfileDraft,
		private readonly onSubmit: (draft: ProfileDraft) => Promise<boolean>,
	) {
		super(app);
		this.draft = { ...initial };
	}

	onOpen(): void {
		const { contentEl, draft } = this;
		this.setTitle(this.mode === "add" ? "Add profile" : `Edit ${draft.person}`);

		new Setting(contentEl)
			.setName("Person")
			.setDesc(this.mode === "edit" ? "Changing it renames the profile note, its labs subfolder, and person: on every visit and plan note." : "")
			.addText((text) => text.setValue(draft.person).onChange((value) => (draft.person = value)));
		new Setting(contentEl).setName("Sex").addDropdown((dropdown) =>
			dropdown
				.addOption("m", "Male")
				.addOption("f", "Female")
				.setValue(draft.sex)
				.onChange((value) => (draft.sex = value as PersonSex)),
		);
		new Setting(contentEl).setName("Date of birth").addText((text) => {
			text.inputEl.type = "date";
			text.setValue(draft.dob).onChange((value) => (draft.dob = value));
		});
		new Setting(contentEl).setName("Blood type").addText((text) => text.setValue(draft.bloodType).onChange((value) => (draft.bloodType = value)));
		new Setting(contentEl)
			.setName("Allergies")
			.setDesc("Comma-separated.")
			.addText((text) => text.setValue(draft.allergies).onChange((value) => (draft.allergies = value)));

		new Setting(contentEl).addButton((btn) =>
			btn
				.setButtonText(this.mode === "add" ? "Add profile" : "Save")
				.setCta()
				.onClick(() => {
					btn.setDisabled(true);
					void this.onSubmit({ ...draft }).then((ok) => {
						if (ok) this.close();
						else btn.setDisabled(false);
					});
				}),
		);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
