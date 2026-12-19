/** The settings tab's cached vault snapshot, tagged with the vault paths it was scanned from.
 *  `getSettingDefinitions()` reads `current` synchronously (it also runs at plugin load, so it must
 *  never scan); a `render` row calls `ensureFresh` to start a scan when the paths changed or nothing
 *  was scanned yet. Concurrent requests for the same paths share one scan. Obsidian-free. */
export class SettingsSnapshot<S> {
	private snapshot: S | undefined;
	private scannedFor: string | undefined;
	private inflight: { key: string; promise: Promise<S> } | undefined;

	constructor(
		private readonly scan: () => Promise<S>,
		private readonly pathsKey: () => string,
	) {}

	/** The last scan, even if the paths changed since; undefined before the first one lands. */
	get current(): S | undefined {
		return this.snapshot;
	}

	isFresh(): boolean {
		return this.snapshot !== undefined && this.scannedFor === this.pathsKey();
	}

	/** Forgets which paths the snapshot is for, so the next `ensureFresh` rescans (vault may have
	 *  changed while the tab was closed). Keeps `current` to show meanwhile. */
	invalidate(): void {
		this.scannedFor = undefined;
	}

	/** Resolves a snapshot for the current paths, scanning only when needed. */
	async load(): Promise<S> {
		if (this.isFresh()) return this.snapshot as S;
		const key = this.pathsKey();
		if (this.inflight?.key === key) return this.inflight.promise;
		const promise: Promise<S> = this.scan()
			.then((snapshot) => {
				this.snapshot = snapshot;
				this.scannedFor = key;
				return snapshot;
			})
			.finally(() => {
				// Cleared on failure too, so a later request can retry.
				if (this.inflight?.promise === promise) this.inflight = undefined;
			});
		this.inflight = { key, promise };
		return promise;
	}

	/** Starts a scan if the snapshot is stale and none is running for these paths; `onLoaded` runs
	 *  once it lands. Returns whether a scan was started. Never throws. */
	ensureFresh(onLoaded: () => void): boolean {
		if (this.isFresh() || this.inflight?.key === this.pathsKey()) return false;
		this.load().then(onLoaded, (err: unknown) => console.error("Health: vault scan failed", err));
		return true;
	}
}
