export interface Series {
  name: string;
  color: string;
  values: (number | null)[];
  /** Second encoding besides colour (identity never by colour alone). */
  dashed?: boolean;
  /** Neutral reference line (e.g. capacity), drawn in grey. */
  reference?: boolean;
}

/** Chart colours (validated with the dataviz palette checks: CVD ΔE 31.9, normal ΔE 40.7). */
export const CHART = {
  you: '#2f5bea',
  rival: '#f47230',
} as const;
