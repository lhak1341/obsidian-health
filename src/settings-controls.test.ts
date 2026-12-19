import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, settingsFromSaved } from "./settings";
import { deadbandError, maxRowsError, readControl, writeControl } from "./settings-controls";

const fresh = () => settingsFromSaved({});
/** Stands in for Obsidian's normalizePath: trims slashes and collapses repeats. */
const normalize = (p: string) => p.replace(/\/+/g, "/").replace(/^\/|\/$/g, "") || "/";

describe("settings control keys", () => {
	it("shows the deadband as a percent and stores it as a fraction", () => {
		const s = fresh();
		expect(readControl(s, "deadbandPct")).toBe(3);
		writeControl(s, "deadbandPct", 12.5, normalize);
		expect(s.deadbandPct).toBe(0.125);
		expect(readControl(s, "deadbandPct")).toBe(12.5);
	});

	it("ignores a negative deadband or a max-row count below 1", () => {
		const s = fresh();
		writeControl(s, "deadbandPct", -1, normalize);
		writeControl(s, "widgetMaxRows", 0, normalize);
		writeControl(s, "widgetMaxRows", 2.5, normalize);
		expect([s.deadbandPct, s.widgetMaxRows]).toEqual([0.03, 4]);
		writeControl(s, "widgetMaxRows", 7, normalize);
		expect(s.widgetMaxRows).toBe(7);
	});

	it("validates deadband and max rows with an inline message", () => {
		expect(deadbandError(0)).toBeUndefined();
		expect(deadbandError(-0.5)).toMatch(/0 or more/);
		expect(maxRowsError(1)).toBeUndefined();
		expect(maxRowsError(0)).toMatch(/above 0/);
		expect(maxRowsError(1.5)).toMatch(/whole number/);
	});

	it('reads an unset default profile as "" and stores "" as unset', () => {
		const s = fresh();
		expect(readControl(s, "defaultProfile")).toBe("");
		writeControl(s, "defaultProfile", "Alex", normalize);
		expect(s.defaultProfile).toBe("Alex");
		writeControl(s, "defaultProfile", "", normalize);
		expect(s.defaultProfile).toBeUndefined();
	});

	it("normalizes a folder and reports a path change only when the path differs", () => {
		const s = fresh();
		expect(writeControl(s, "markersFolder", " notes//markers/ ", normalize).pathsChanged).toBe(true);
		expect(s.markersFolder).toBe("notes/markers");
		expect(writeControl(s, "markersFolder", "notes/markers", normalize).pathsChanged).toBe(false);
	});

	it("keeps a cleared base file path empty instead of normalizing it to the root", () => {
		const s = fresh();
		writeControl(s, "basePath", "/base//Health.base", normalize);
		expect(s.basePath).toBe("base/Health.base");
		writeControl(s, "basePath", "", normalize);
		expect(s.basePath).toBe("");
	});

	it("asks for a font re-apply on any font write, and a visibility refresh on a source change", () => {
		const s = fresh();
		expect(writeControl(s, "fontHeading", "custom", normalize)).toEqual({ pathsChanged: false, fonts: true, visibility: true });
		expect(writeControl(s, "fontHeadingCustom", "  Iosevka ", normalize)).toEqual({ pathsChanged: false, fonts: true, visibility: false });
		expect([s.fontHeading, s.fontHeadingCustom]).toEqual(["custom", "Iosevka"]);
	});

	it("reads toggles and the tier by their own names", () => {
		const s = fresh();
		writeControl(s, "showAllDefault", true, normalize);
		writeControl(s, "widgetShowSparkline", false, normalize);
		writeControl(s, "widgetTier", "chip", normalize);
		writeControl(s, "widgetTier", "grid", normalize);
		expect([readControl(s, "showAllDefault"), readControl(s, "widgetShowSparkline"), readControl(s, "widgetTier")]).toEqual([true, false, "chip"]);
	});

	it("throws on a key no row has, so a typo cannot read undefined or write a stray key", () => {
		const s = fresh();
		expect(() => readControl(s, "deadband")).toThrow(/unknown settings control "deadband"/);
		expect(() => writeControl(s, "managedBaseViews", [], normalize)).toThrow(/unknown settings control/);
		expect(s.managedBaseViews).toEqual([]);
	});

	it("never writes into DEFAULT_SETTINGS", () => {
		writeControl(fresh(), "deadbandPct", 50, normalize);
		expect(DEFAULT_SETTINGS.deadbandPct).toBe(0.03);
	});
});
