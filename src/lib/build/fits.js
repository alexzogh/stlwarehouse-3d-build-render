// General fits calculator (feature: fits calculator).
// Practical FDM fit rules for pin/hole pairs — an independent reimplementation
// (NOT the ISO 286 tables; those need metrology-grade context). Values are
// tuned for typical FDM printers with ~0.2 mm extrusion width and account for
// the two effects that dominate printed fits: hole shrinkage (rounding of
// internal corners + elephant-foot) and pin swelling (ooze + first-layer squash).
//
// All inputs/outputs are millimetres. Pure logic — fully unit-testable.

export const FIT_CLASSES = [
  {
    id: 'sliding',
    label: 'Sliding / running fit',
    use: 'Parts that move against each other (hinges, sliders, lids that open).',
    // Diametral clearance range (mm) as a fraction of nominal + absolute floor.
    clearanceFrac: 0.004,
    clearanceFloor: 0.25,
    note: 'Loose enough to overcome elephant-foot and layer ridges.',
  },
  {
    id: 'close',
    label: 'Close / locational fit',
    use: 'Parts that locate but do not move (registers, spigots, bolt holes).',
    clearanceFrac: 0.002,
    clearanceFloor: 0.12,
    note: 'Snug by hand; may need a light press or sanding.',
  },
  {
    id: 'press',
    label: 'Press / interference fit',
    use: 'Parts pressed together permanently (bearings into housings, knobs on shafts).',
    clearanceFrac: -0.001,
    clearanceFloor: -0.05,
    note: 'Interference: print the hole undersize or the pin oversize, then press.',
  },
  {
    id: 'snap',
    label: 'Snap-fit clearance',
    use: 'Snap joints and living hinges: enough clearance to clip, tight enough to hold.',
    clearanceFrac: 0.001,
    clearanceFloor: 0.05,
    note: 'Pair with a chamfered lead-in for easy assembly.',
  },
];

// Recommended diametral clearance (mm) for a nominal diameter and fit class.
export function recommendedClearance(nominalMm, fitClassId) {
  const cls = FIT_CLASSES.find((c) => c.id === fitClassId) || FIT_CLASSES[0];
  const frac = nominalMm * cls.clearanceFrac;
  // Larger prints accumulate more error: blend the absolute floor in with a
  // gentle size factor so a 200 mm bore is not held to 5 µm precision.
  const sizeFactor = 1 + Math.min(1, nominalMm / 200) * 0.5;
  return (cls.clearanceFloor + Math.max(0, frac)) * sizeFactor;
}

// Full fit recommendation for a pin/hole pair.
// options: { nominalMm, fitClass, holeAdjustMm = 0, pinAdjustMm = 0 }
// Returns { nominalMm, fitClass, holeMm, pinMm, clearanceMm, radialMm, note, label, use }.
export function computeFit(options = {}) {
  const nominalMm = Number(options.nominalMm);
  if (!Number.isFinite(nominalMm) || nominalMm <= 0) {
    throw new Error('Nominal diameter must be a positive number (mm)');
  }
  const cls = FIT_CLASSES.find((c) => c.id === options.fitClass) || FIT_CLASSES[0];
  const holeAdjust = Number(options.holeAdjustMm) || 0;
  const pinAdjust = Number(options.pinAdjustMm) || 0;

  const clearance = recommendedClearance(nominalMm, cls.id);
  // Convention: the HOLE gets the clearance (printed holes run small), the pin
  // prints at nominal. User adjustments shift hole/pin independently.
  const holeMm = nominalMm + clearance + holeAdjust;
  const pinMm = nominalMm + pinAdjust;
  const actualClearance = holeMm - pinMm;

  return {
    nominalMm,
    fitClass: cls.id,
    label: cls.label,
    use: cls.use,
    note: cls.note,
    holeMm: round3(holeMm),
    pinMm: round3(pinMm),
    clearanceMm: round3(actualClearance),
    radialMm: round3(actualClearance / 2),
  };
}

// Tolerance stack helper: given a list of mating diameters (mm) with per-part
// adjustments, report the worst-case and best-case assembly clearance.
// parts: [{ nominalMm, fitClass, holeAdjustMm?, pinAdjustMm? }]
export function fitStack(parts = []) {
  const results = parts.map((p) => computeFit(p));
  if (!results.length) return { count: 0, worstClearance: null, bestClearance: null };
  let worst = Infinity, best = -Infinity;
  for (const r of results) {
    if (r.clearanceMm < worst) worst = r.clearanceMm;
    if (r.clearanceMm > best) best = r.clearanceMm;
  }
  return {
    count: results.length,
    worstClearance: round3(worst),
    bestClearance: round3(best),
    results,
  };
}

function round3(v) { return Math.round(v * 1000) / 1000; }