import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REDRAW_DELAY_MS, WidgetRefresh } from "./widget-refresh";

const PATHS = { markersFolder: "me/markers", profilesFolder: "me/profiles", plansFolder: "me/health/plans", visitsFolder: "me/health/labs" };

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("window", { setTimeout, clearTimeout });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** A fake vault to fire changes by hand, and a redraw that records what reached the screen. */
function setup(paths = { ...PATHS }) {
	const listeners = new Set<(paths: string[]) => void>();
	const draws: { finish: () => void; fail: () => void }[] = [];
	const drawn: number[] = [];
	const widget = new WidgetRefresh({
		watchVault: (cb) => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		},
		paths: () => paths,
		redraw: (isCurrent) => {
			const n = draws.length;
			return new Promise<void>((resolve, reject) => {
				draws.push({
					finish: () => {
						if (isCurrent()) drawn.push(n);
						resolve();
					},
					fail: () => reject(new Error("scan failed")),
				});
			});
		},
	});
	const change = (...changed: string[]) => listeners.forEach((cb) => cb(changed));
	const settle = () => vi.advanceTimersByTime(REDRAW_DELAY_MS);
	return { widget, listeners, draws, drawn, paths, change, settle };
}

describe("WidgetRefresh", () => {
	it("draws once at mount, without waiting", () => {
		const { draws } = setup();
		expect(draws).toHaveLength(1);
	});

	it.each(["me/markers/ldl.md", "me/profiles/A.md", "me/health/plans/2026.md", "me/health/labs/A/2026-01-02.md"])("redraws after a change to %s", (path) => {
		const { draws, change, settle } = setup();
		change(path);
		expect(draws).toHaveLength(1);
		settle();
		expect(draws).toHaveLength(2);
	});

	it.each(["other/note.md", "me/markers-old/ldl.md", "me/health/notes.md"])("ignores a change to %s", (path) => {
		const { draws, change, settle } = setup();
		change(path);
		settle();
		expect(draws).toHaveLength(1);
	});

	it("redraws when a note moves out of a watched folder", () => {
		const { draws, change, settle } = setup();
		change("archive/ldl.md", "me/markers/ldl.md");
		settle();
		expect(draws).toHaveLength(2);
	});

	it.each(["me/markers", "me"])("redraws when the folder %s itself is renamed or deleted", (path) => {
		const { draws, change, settle } = setup();
		change(path);
		settle();
		expect(draws).toHaveLength(2);
	});

	it("watches the whole vault when a folder setting is the vault root", () => {
		const { draws, change, settle } = setup({ ...PATHS, markersFolder: "/" });
		change("anywhere/ldl.md");
		settle();
		expect(draws).toHaveLength(2);
	});

	it("a run of changes redraws once, after the last one settles", () => {
		const { draws, change, settle } = setup();
		change("me/markers/a.md");
		vi.advanceTimersByTime(REDRAW_DELAY_MS - 1);
		change("me/markers/b.md");
		vi.advanceTimersByTime(REDRAW_DELAY_MS - 1);
		expect(draws).toHaveLength(1);
		settle();
		expect(draws).toHaveLength(2);
	});

	it("a settings save redraws, and a changed folder is watched from then on", () => {
		const { widget, draws, change, settle, paths } = setup();
		paths.markersFolder = "new/markers";
		widget.schedule();
		settle();
		expect(draws).toHaveLength(2);
		change("me/markers/a.md");
		settle();
		expect(draws).toHaveLength(2);
		change("new/markers/a.md");
		settle();
		expect(draws).toHaveLength(3);
	});

	it("an older redraw that finishes late does not replace a newer one", () => {
		const { draws, drawn, change, settle } = setup();
		change("me/markers/a.md");
		settle();
		draws[1]?.finish();
		draws[0]?.finish();
		expect(drawn).toEqual([1]);
	});

	it("a failed redraw is logged and the next change still redraws", async () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const { draws, change, settle } = setup();
		draws[0]?.fail();
		await vi.advanceTimersByTimeAsync(0);
		expect(error).toHaveBeenCalledTimes(1);
		change("me/markers/a.md");
		settle();
		expect(draws).toHaveLength(2);
	});

	it("stop releases the vault listener, drops a pending redraw and blocks one in flight", () => {
		const { widget, listeners, draws, drawn, change, settle } = setup();
		change("me/markers/a.md");
		widget.stop();
		expect(listeners.size).toBe(0);
		widget.schedule();
		settle();
		expect(draws).toHaveLength(1);
		draws[0]?.finish();
		expect(drawn).toEqual([]);
	});
});
