// The user's filters: what the app has to know about each to process what was taken through it. They are part
// of the settings (settings.ts), entered once, and offered wherever a composite shows a filter choice
// (workflow/promoted.ts): choosing one there writes these values into the steps inside.
import {
  duplicates,
  isArray,
  isBoolean,
  isEqual,
  isNonEmptyString,
  isNumber,
  isObject,
  isSome,
  isString,
  refine,
  type ValidatedType,
} from "./validator.ts";

/** A filter the user's frames are taken through. */
export const isUserFilter = isObject({
  /** What the frames taken through it say in their FILTER header: how its lights and flats are found. */
  name: isNonEmptyString,
  /** Its central wavelength and its bandwidth, in nm: what colour calibration takes for a narrowband filter. */
  wavelength: isNumber,
  bandwidth: isNumber,
  narrowband: isBoolean,
  /**
   * What the filter is called in Siril's database of sensors and filters, which spectrophotometric colour
   * calibration reads its transmission from ("Astronomik Deep-Sky R"); "" while none has been named.
   */
  spccName: isString,
});
export type UserFilter = ValidatedType<typeof isUserFilter>;

/** A list of filters, each name once. */
const eachNameOnce = (filters: readonly { readonly name: string }[], path: string): string[] =>
  duplicates(filters.map((filter) => filter.name)).map((name) => `${path} has more than one filter called "${name}"`);
export const isUserFilters = refine(isArray(isUserFilter), eachNameOnce);

/** What a filter says about itself, one at a time: what one setting inside a composite can take from the filter chosen. */
export const FILTER_PARTS = ["name", "wavelength", "bandwidth", "narrowband", "spccName"] as const satisfies readonly (keyof UserFilter)[];
export type FilterPart = (typeof FILTER_PARTS)[number];
export const isFilterPart = isSome(
  isEqual("name"),
  isEqual("wavelength"),
  isEqual("bandwidth"),
  isEqual("narrowband"),
  isEqual("spccName"),
);

/** What the parts are called, where one is to be picked. */
export const FILTER_PART_LABELS: Readonly<Record<FilterPart, string>> = {
  name: "Name in the FILTER header",
  wavelength: "Wavelength (nm)",
  bandwidth: "Bandwidth (nm)",
  narrowband: "Narrowband",
  spccName: "Name in Siril's filter database",
};

/**
 * The sensor the frames are taken with, as Siril's database of sensors and filters calls it ("ZWO ASI2600MM"),
 * and whether it is a colour sensor; "" for none named. A new spectrophotometric colour calibration step starts
 * with it (settings.ts newStepUnder).
 */
export const isUserSensor = isObject({ spccName: isString, colour: isBoolean });
export type UserSensor = ValidatedType<typeof isUserSensor>;
export const NO_SENSOR: UserSensor = { spccName: "", colour: false };

/** The filters of a new installation: a broadband set and 3 nm narrowband filters, named by their letters. */
export function defaultFilters(): UserFilter[] {
  return [
    { name: "L", wavelength: 550, bandwidth: 300, narrowband: false, spccName: "" },
    { name: "R", wavelength: 640, bandwidth: 100, narrowband: false, spccName: "" },
    { name: "G", wavelength: 530, bandwidth: 100, narrowband: false, spccName: "" },
    { name: "B", wavelength: 450, bandwidth: 100, narrowband: false, spccName: "" },
    { name: "S", wavelength: 671.6, bandwidth: 3, narrowband: true, spccName: "" },
    { name: "H", wavelength: 656.3, bandwidth: 3, narrowband: true, spccName: "" },
    { name: "O", wavelength: 500.7, bandwidth: 3, narrowband: true, spccName: "" },
  ];
}

/**
 * The kinds of filter the setup wizard offers, so that nobody has to know a filter's wavelength to list it:
 * choosing one fills it in (`filterOfKind`). "other" kinds keep a wavelength of their own.
 */
export const FILTER_KINDS = [
  { id: "L", label: "Luminance (L)", wavelength: 550, bandwidth: 300, narrowband: false },
  { id: "R", label: "Red (R)", wavelength: 640, bandwidth: 100, narrowband: false },
  { id: "G", label: "Green (G)", wavelength: 530, bandwidth: 100, narrowband: false },
  { id: "B", label: "Blue (B)", wavelength: 450, bandwidth: 100, narrowband: false },
  { id: "Ha", label: "Hydrogen-alpha (Hα)", wavelength: 656.3, bandwidth: 3, narrowband: true },
  { id: "OIII", label: "Oxygen III (OIII)", wavelength: 500.7, bandwidth: 3, narrowband: true },
  { id: "SII", label: "Sulphur II (SII)", wavelength: 671.6, bandwidth: 3, narrowband: true },
  { id: "broadband", label: "Other broadband", wavelength: 550, bandwidth: 100, narrowband: false },
  { id: "narrowband", label: "Other narrowband", wavelength: 656.3, bandwidth: 7, narrowband: true },
] as const satisfies readonly (Omit<UserFilter, "name" | "spccName"> & { id: string; label: string })[];
export type FilterKind = (typeof FILTER_KINDS)[number]["id"];

/** A filter of a kind, named as the frames name it, with the kind's values (a narrowband one with `bandwidth` if given). */
export function filterOfKind(name: string, kind: FilterKind, bandwidth?: number): UserFilter {
  const { id: _id, label: _label, ...values } = FILTER_KINDS.find((one) => one.id === kind) ?? FILTER_KINDS[7];
  return { name, ...values, ...(bandwidth !== undefined && values.narrowband ? { bandwidth } : {}), spccName: "" };
}

/** The kind a filter is, by its values: the named kind it matches, else "other" broad- or narrowband. */
export function kindOf(filter: UserFilter): FilterKind {
  const named = FILTER_KINDS.find(
    (kind) =>
      kind.id !== "broadband" &&
      kind.id !== "narrowband" &&
      kind.narrowband === filter.narrowband &&
      Math.abs(kind.wavelength - filter.wavelength) < 1 &&
      (kind.narrowband || Math.abs(kind.bandwidth - filter.bandwidth) < 1),
  );
  return named?.id ?? (filter.narrowband ? "narrowband" : "broadband");
}

/**
 * The kind a name in a FILTER header most likely stands for ("Ha", "H-alpha", "OIII 3nm", "Lum", "Red"…);
 * undefined when it says nothing recognisable.
 */
export function guessKind(name: string): FilterKind | undefined {
  const word = name
    .toLowerCase()
    .replace(/\d+(\.\d+)?\s*nm/g, "")
    .replace(/[^a-z0-9α]/g, "");
  if (/^(h|ha|hα|halpha|hydrogen|hydrogenalpha)$/.test(word)) return "Ha";
  if (/^(o|o3|oiii|oxygen|oxygeniii)$/.test(word)) return "OIII";
  if (/^(s|s2|sii|sulphur|sulfur|sulphurii|sulfurii)$/.test(word)) return "SII";
  if (/^(l|lum|luminance|clear|uvir|uvircut|lpro|lpr)$/.test(word)) return "L";
  if (/^(r|red)$/.test(word)) return "R";
  if (/^(g|green)$/.test(word)) return "G";
  if (/^(b|blue)$/.test(word)) return "B";
  return undefined;
}
