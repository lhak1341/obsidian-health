import { describe, expect, it, vi } from "vitest";
import { SettingsSnapshot } from "./settings-snapshot";

function setup() {
	let paths = "a";
	let n = 0;
	const scan = vi.fn(async () => `scan ${++n} of ${paths}`);
	const snap = new SettingsSnapshot(scan, () => paths);
	return { snap, scan, setPaths: (p: string) => (paths = p) };
}

/** Lets a resolved scan's promise chain (then, finally, the ensureFresh callback) run out. */
async function flush(): Promise<void> {
	for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe("SettingsSnapshot", () => {
	it("has nothing before the first scan, and never scans on its own", () => {
		const { snap, scan } = setup();
		expect(snap.current).toBeUndefined();
		expect(snap.isFresh()).toBe(false);
		expect(scan).not.toHaveBeenCalled();
	});

	it("scans once for repeated loads of the same paths, in flight or done", async () => {
		const { snap, scan } = setup();
		const [a, b] = await Promise.all([snap.load(), snap.load()]);
		await snap.load();
		expect([a, b]).toEqual(["scan 1 of a", "scan 1 of a"]);
		expect(scan).toHaveBeenCalledOnce();
	});

	it("goes stale when the paths change, and keeps the old snapshot to show meanwhile", async () => {
		const { snap, scan, setPaths } = setup();
		await snap.load();
		setPaths("b");
		expect(snap.isFresh()).toBe(false);
		expect(snap.current).toBe("scan 1 of a");
		expect(await snap.load()).toBe("scan 2 of b");
		expect(scan).toHaveBeenCalledTimes(2);
	});

	it("rescans after invalidate, for a tab reopened after the vault changed", async () => {
		const { snap, scan } = setup();
		await snap.load();
		snap.invalidate();
		await snap.load();
		expect(scan).toHaveBeenCalledTimes(2);
	});

	it("ensureFresh starts one scan per stale state and calls back once it lands", async () => {
		const { snap, scan } = setup();
		const onLoaded = vi.fn();
		expect(snap.ensureFresh(onLoaded)).toBe(true);
		expect(snap.ensureFresh(onLoaded)).toBe(false);
		await flush();
		expect(onLoaded).toHaveBeenCalledOnce();
		expect(snap.ensureFresh(onLoaded)).toBe(false);
		expect(scan).toHaveBeenCalledOnce();
	});

	it("ensureFresh logs a failed scan instead of throwing", async () => {
		const snap = new SettingsSnapshot(() => Promise.reject(new Error("boom")), () => "a");
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const onLoaded = vi.fn();
		snap.ensureFresh(onLoaded);
		await flush();
		expect(onLoaded).not.toHaveBeenCalled();
		expect(error).toHaveBeenCalled();
		// The failed scan is not left in flight: a later request retries.
		expect(snap.ensureFresh(onLoaded)).toBe(true);
		await flush();
		error.mockRestore();
	});
});
