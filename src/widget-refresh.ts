import { VAULT_PATH_KEYS, type VaultPaths } from "./vault/reader";

/** How long a run of edits must be quiet before the widget redraws. */
export const REDRAW_DELAY_MS = 500;

export interface WidgetRefreshHost {
	/** Calls back with every path a vault change involves (both ends of a rename); returns the release. */
	watchVault(cb: (paths: string[]) => void): () => void;
	/** The watched folders, read on each change so a folder setting applies at once. */
	paths(): VaultPaths;
	/** Scans and draws. The scan is async, so it must check `isCurrent()` before it touches the DOM. */
	redraw(isCurrent: () => boolean): Promise<void>;
}

/** Keeps one mounted widget up to date: draws at construction, then again once changes to the four
 *  vault folders (or a settings save, through `schedule()`) settle. A redraw that a newer one or
 *  `stop()` has overtaken is not current and must not draw. Obsidian-free: main.ts is the adapter. */
export class WidgetRefresh {
	private readonly release: () => void;
	private timer: number | undefined;
	private latest = 0;
	private stopped = false;

	constructor(private readonly host: WidgetRefreshHost) {
		this.release = host.watchVault((paths) => {
			if (paths.some((path) => this.isWatched(path))) this.schedule();
		});
		this.redraw();
	}

	schedule(): void {
		if (this.stopped) return;
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => this.redraw(), REDRAW_DELAY_MS);
	}

	stop(): void {
		this.stopped = true;
		window.clearTimeout(this.timer);
		this.release();
	}

	private redraw(): void {
		const n = ++this.latest;
		this.host.redraw(() => !this.stopped && n === this.latest).catch((err: unknown) => console.error("Health: widget redraw failed", err));
	}

	/** A path in a watched folder, or a watched folder itself or its parent (renamed or deleted whole). */
	private isWatched(path: string): boolean {
		const paths = this.host.paths();
		return VAULT_PATH_KEYS.some((key) => {
			const folder = paths[key];
			return folder === "/" || path === folder || path.startsWith(`${folder}/`) || folder.startsWith(`${path}/`);
		});
	}
}
