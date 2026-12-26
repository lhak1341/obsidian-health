import type { App, TFile } from "obsidian";
import type {
	Direction,
	MarkerKind,
	MarkerNote,
	MarkerRange,
	PersonSex,
	PlanNote,
	Priority,
	ProfileNote,
	RangeSex,
	VisitNote,
} from "../core/types";

export interface VaultPaths {
	markersFolder: string;
	profilesFolder: string;
	plansFolder: string;
	visitsFolder: string;
}

export const DEFAULT_VAULT_PATHS: VaultPaths = {
	markersFolder: "09 about-me/markers",
	profilesFolder: "09 about-me/profiles",
	plansFolder: "09 about-me/health/plans",
	visitsFolder: "09 about-me/health/labs",
};

/** Every folder setting `scanVault` reads; derived, so a new folder is also watched by `WidgetRefresh`. */
export const VAULT_PATH_KEYS = Object.keys(DEFAULT_VAULT_PATHS) as (keyof VaultPaths)[];

export interface VaultSnapshot {
	markers: MarkerNote[];
	visits: VisitNote[];
	profiles: ProfileNote[];
	plans: PlanNote[];
}

export async function scanVault(app: App, paths: VaultPaths = DEFAULT_VAULT_PATHS): Promise<VaultSnapshot> {
	const [markers, visits, profiles, plans] = await Promise.all([
		collect(app, paths.markersFolder, async (file, fm) =>
			parseMarkerNote(file.basename, fm, stripFrontmatter(await app.vault.cachedRead(file))),
		),
		collect(app, paths.visitsFolder, (_file, fm) => parseVisitNote(fm)),
		collect(app, paths.profilesFolder, (file, fm) => parseProfileNote(file.basename, fm)),
		collect(app, paths.plansFolder, async (file, fm) =>
			parsePlanNote(fm, stripFrontmatter(await app.vault.cachedRead(file)), file.path),
		),
	]);

	profiles.sort((a, b) => (a.order ?? Number.POSITIVE_INFINITY) - (b.order ?? Number.POSITIVE_INFINITY) || a.person.localeCompare(b.person));

	return { markers, visits, profiles, plans };
}

async function collect<T>(
	app: App,
	folder: string,
	parse: (file: TFile, frontmatter: Record<string, unknown>) => T | null | Promise<T | null>,
): Promise<T[]> {
	const results: T[] = [];
	for (const file of filesUnder(app, folder)) {
		const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!frontmatter) continue;
		const parsed = await Promise.resolve(parse(file, frontmatter));
		if (parsed) results.push(parsed);
	}
	return results;
}

/** Walks down from the folder node itself instead of scanning every markdown file in the vault --
 *  matters once a vault has thousands of notes outside these four folders. Duck-typed (`"children"
 *  in node`) rather than `instanceof TFolder`, matching this module's existing `TFile` duck-typing
 *  (see writer.ts's `findMarkerFile`/`findProfileFile`) -- `obsidian` has no runtime package, so a
 *  value import of `TFolder` would break vitest, which loads this module directly. */
export function filesUnder(app: App, folder: string): TFile[] {
	const root = app.vault.getAbstractFileByPath(folder);
	if (!root) return [];

	const files: TFile[] = [];
	const walk = (node: object): void => {
		if ("children" in node) {
			for (const child of node.children as object[]) walk(child);
		} else if ("extension" in node) {
			files.push(node as TFile);
		}
	};
	walk(root);
	return files;
}

function stripFrontmatter(content: string): string {
	return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
}

const MARKER_KINDS: MarkerKind[] = ["numeric", "qualitative", "derived"];
const DIRECTIONS: Direction[] = ["lower_better", "higher_better", "within"];
const PRIORITIES: Priority[] = ["essential", "lifestyle", "secondary"];
const RANGE_SEXES: RangeSex[] = ["m", "f", "any"];
const PERSON_SEXES: PersonSex[] = ["m", "f"];

function parseMarkerNote(id: string, fm: Record<string, unknown>, blurb: string): MarkerNote | null {
	if (typeof fm.name !== "string") return null;
	if (typeof fm.type !== "string" || !MARKER_KINDS.includes(fm.type as MarkerKind)) return null;

	return {
		id,
		name: fm.name,
		aliases: asStringArray(fm.aliases),
		type: fm.type as MarkerKind,
		unit: asOptionalString(fm.unit),
		altUnit: asOptionalString(fm.alt_unit),
		altFactor: asOptionalNumber(fm.alt_factor),
		panel: typeof fm.panel === "string" ? fm.panel : "",
		sex: PERSON_SEXES.includes(fm.sex as PersonSex) ? (fm.sex as PersonSex) : undefined,
		concern: asStringArray(fm.concern),
		ranges: parseRanges(fm.ranges),
		normal: parseNormal(fm.normal),
		optimalLow: asOptionalNumber(fm.optimal_low),
		optimalHigh: asOptionalNumber(fm.optimal_high),
		direction: DIRECTIONS.includes(fm.direction as Direction) ? (fm.direction as Direction) : undefined,
		curated: fm.curated === true,
		formula: asOptionalString(fm.formula),
		pair: asOptionalString(fm.pair),
		order: asOptionalNumber(fm.order),
		baseOrder: asOptionalNumber(fm.base_order),
		status: fm.status === "candidate" ? (fm.status) : undefined,
		cost: asOptionalNumber(fm.cost),
		priority: PRIORITIES.includes(fm.priority as Priority) ? (fm.priority as Priority) : undefined,
		sourceUrl: asOptionalString(fm.source_url),
		yearPlanned: asOptionalNumber(fm.year_planned),
		blurb,
	};
}

function parseVisitNote(fm: Record<string, unknown>): VisitNote | null {
	if (fm.type !== "lab-visit") return null;
	if (typeof fm.person !== "string") return null;
	if (typeof fm.date !== "string") return null;

	const values: Record<string, number | string> = {};
	const units: Record<string, string> = {};
	// `_unit` suffix is reserved for a value's original-unit sibling key (e.g. `uric_acid_unit`); a
	// marker id that itself ends in `_unit` would collide with this and never round-trip its own value.
	for (const [key, value] of Object.entries(fm)) {
		if (key === "type" || key === "person" || key === "date" || key === "facility") continue;
		if (key.endsWith("_unit") && typeof value === "string") {
			units[key.slice(0, -"_unit".length)] = value;
			continue;
		}
		if (typeof value === "number" || typeof value === "string") {
			values[key] = value;
		}
	}

	const facility = typeof fm.facility === "string" ? fm.facility : undefined;
	return { person: fm.person, date: fm.date, values, ...(Object.keys(units).length > 0 ? { units } : {}), ...(facility ? { facility } : {}) };
}

function parseProfileNote(person: string, fm: Record<string, unknown>): ProfileNote | null {
	if (fm.sex !== "m" && fm.sex !== "f") return null;

	return {
		person,
		sex: fm.sex,
		dob: asOptionalString(fm.dob),
		bloodType: asOptionalString(fm.blood_type),
		allergies: fm.allergies === undefined ? undefined : asStringArray(fm.allergies),
		order: asOptionalNumber(fm.order),
		targets: parseTargets(fm.targets),
	};
}

function parseTargets(raw: unknown): Record<string, { low?: number; high?: number }> | undefined {
	if (typeof raw !== "object" || raw === null) return undefined;

	const targets: Record<string, { low?: number; high?: number }> = {};
	for (const [markerId, value] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof value !== "object" || value === null) continue;
		const record = value as Record<string, unknown>;
		targets[markerId] = { low: asOptionalNumber(record.low), high: asOptionalNumber(record.high) };
	}
	return Object.keys(targets).length > 0 ? targets : undefined;
}

function parsePlanNote(fm: Record<string, unknown>, body: string, path: string): PlanNote | null {
	if (typeof fm.person !== "string") return null;
	if (typeof fm.year !== "number") return null;

	return { person: fm.person, year: fm.year, body, path };
}

function parseRanges(raw: unknown): MarkerRange[] | undefined {
	if (!Array.isArray(raw)) return undefined;

	const ranges: MarkerRange[] = [];
	for (const entry of raw) {
		if (typeof entry !== "object" || entry === null) continue;
		const record = entry as Record<string, unknown>;
		if (!RANGE_SEXES.includes(record.sex as RangeSex)) continue;

		ranges.push({
			sex: record.sex as RangeSex,
			age: parseAgeBand(record.age),
			low: asOptionalNumber(record.low),
			high: asOptionalNumber(record.high),
		});
	}
	return ranges;
}

function parseAgeBand(raw: unknown): [number, number] | undefined {
	if (!Array.isArray(raw) || raw.length !== 2) return undefined;
	const low: unknown = raw[0];
	const high: unknown = raw[1];
	if (typeof low !== "number" || typeof high !== "number") return undefined;
	return [low, high];
}

function parseNormal(raw: unknown): string | string[] | undefined {
	if (typeof raw === "string") return raw;
	if (Array.isArray(raw)) return raw.map(String);
	return undefined;
}

function asStringArray(raw: unknown): string[] {
	return Array.isArray(raw) ? raw.map(String) : [];
}

function asOptionalString(raw: unknown): string | undefined {
	return typeof raw === "string" ? raw : undefined;
}

function asOptionalNumber(raw: unknown): number | undefined {
	return typeof raw === "number" ? raw : undefined;
}
