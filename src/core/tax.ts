// Sales-tax estimation by destination ZIP. Inlined tables (no database) so the
// extension can estimate the delivered total entirely client-side. The same
// estimate is applied to every seller, so tax never distorts the comparison —
// it only moves each total closer to what you'd actually pay.

type ZipRange = readonly [lo: number, hi: number, state: string];

const ZIP_PREFIX_STATE: ZipRange[] = [
  [5, 5, 'NY'],
  [6, 9, 'CT'],
  [10, 27, 'MA'],
  [28, 29, 'RI'],
  [30, 38, 'NH'],
  [39, 49, 'ME'],
  [50, 59, 'VT'],
  [60, 69, 'CT'],
  [70, 89, 'NJ'],
  [100, 149, 'NY'],
  [150, 196, 'PA'],
  [197, 199, 'DE'],
  [200, 205, 'DC'],
  [206, 219, 'MD'],
  [220, 246, 'VA'],
  [247, 268, 'WV'],
  [270, 289, 'NC'],
  [290, 299, 'SC'],
  [300, 319, 'GA'],
  [320, 349, 'FL'],
  [350, 369, 'AL'],
  [370, 385, 'TN'],
  [386, 397, 'MS'],
  [398, 399, 'GA'],
  [400, 427, 'KY'],
  [430, 459, 'OH'],
  [460, 479, 'IN'],
  [480, 499, 'MI'],
  [500, 528, 'IA'],
  [530, 549, 'WI'],
  [550, 567, 'MN'],
  [570, 577, 'SD'],
  [580, 588, 'ND'],
  [590, 599, 'MT'],
  [600, 629, 'IL'],
  [630, 658, 'MO'],
  [660, 679, 'KS'],
  [680, 693, 'NE'],
  [700, 714, 'LA'],
  [716, 729, 'AR'],
  [730, 749, 'OK'],
  [750, 799, 'TX'],
  [800, 816, 'CO'],
  [820, 831, 'WY'],
  [832, 838, 'ID'],
  [840, 847, 'UT'],
  [850, 865, 'AZ'],
  [870, 884, 'NM'],
  [889, 898, 'NV'],
  [900, 961, 'CA'],
  [967, 968, 'HI'],
  [970, 979, 'OR'],
  [980, 994, 'WA'],
  [995, 999, 'AK'],
];

const STATE_RATE: Record<string, number> = {
  AL: 0.0924,
  AK: 0.0176,
  AZ: 0.0837,
  AR: 0.0945,
  CA: 0.0885,
  CO: 0.0781,
  CT: 0.0635,
  DE: 0,
  DC: 0.06,
  FL: 0.07,
  GA: 0.074,
  HI: 0.0444,
  ID: 0.0602,
  IL: 0.0885,
  IN: 0.07,
  IA: 0.0694,
  KS: 0.0875,
  KY: 0.06,
  LA: 0.0956,
  ME: 0.055,
  MD: 0.06,
  MA: 0.0625,
  MI: 0.06,
  MN: 0.0804,
  MS: 0.0706,
  MO: 0.0839,
  MT: 0,
  NE: 0.0697,
  NV: 0.0824,
  NH: 0,
  NJ: 0.066,
  NM: 0.0762,
  NY: 0.0853,
  NC: 0.07,
  ND: 0.0704,
  OH: 0.0724,
  OK: 0.0899,
  OR: 0,
  PA: 0.0634,
  RI: 0.07,
  SC: 0.075,
  SD: 0.0611,
  TN: 0.0955,
  TX: 0.082,
  UT: 0.0725,
  VT: 0.0636,
  VA: 0.0577,
  WA: 0.094,
  WV: 0.0657,
  WI: 0.057,
  WY: 0.0544,
};

const NATIONAL_AVG = 0.0725;

export interface TaxEstimate {
  cents: number;
  estimated: boolean;
  state: string | null;
  rate: number;
}

export function stateForZip(zip: string | undefined | null): string | null {
  const clean = String(zip || '')
    .replace(/\D/g, '')
    .slice(0, 5);
  if (clean.length < 3) return null;
  const prefix = Number(clean.slice(0, 3));
  const hit = ZIP_PREFIX_STATE.find(([lo, hi]) => prefix >= lo && prefix <= hi);
  return hit ? hit[2] : null;
}

export function estimateTax(taxableCents: number, zip: string | undefined | null): TaxEstimate {
  if (!zip) return { cents: 0, estimated: true, state: null, rate: 0 };
  const state = stateForZip(zip);
  if (!state) return { cents: 0, estimated: true, state: null, rate: 0 };
  const rate = STATE_RATE[state] ?? NATIONAL_AVG;
  return { cents: Math.round(taxableCents * rate), estimated: true, state, rate };
}
