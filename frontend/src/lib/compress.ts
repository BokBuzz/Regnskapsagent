// Kun til forhåndsvisning. Arkivet og opplastingskøen får originalfilen.

export const MAX_SIDE = 2400;

/** Ny størrelse som holder lengste side under max, med samme forhold. */
export function fitWithin(w: number, h: number, max = MAX_SIDE): { w: number; h: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * scale), h: Math.round(h * scale) };
}
