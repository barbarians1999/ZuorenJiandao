export interface GoogleFontInfo {
  fontFamily: string;
  importName?: string;
  subsets: string[];
  unicodeRanges: Record<string, string>;
  fonts: Record<string, Record<string, Record<string, string>>>;
}

export interface SelectedGoogleFontShard {
  family: string;
  style: string;
  weight: string;
  subset: string;
  url: string;
  unicodeRange?: string;
}

export function collectCodePoints(text: string, into: Set<number>): void;
export function parseUnicodeRange(rangeStr: string): Array<[number, number]>;
export function unicodeRangeMatchesChars(rangeStr: string | undefined, chars: ReadonlySet<number>): boolean;
export function pickClosestWeights(availableWeights: readonly string[], requestedWeights?: readonly number[]): string[];
export function selectGoogleFontShards(
  meta: GoogleFontInfo,
  options?: {
    weights?: readonly number[];
    usedChars?: ReadonlySet<number>;
    style?: string;
  },
): SelectedGoogleFontShard[];
