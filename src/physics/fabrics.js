/**
 * Approximate fabric properties used by the cloth solver.
 * density: kg/m2. stretch, shear, bend: spring stiffness in N/m. friction: against the body.
 * These are plausible relative values chosen for this prototype, not laboratory measurements.
 */
export const FABRICS = {
  cotton: { density: 0.18, stretch: 900, shear: 30, bend: 0.05, friction: 0.45 },
  denim: { density: 0.40, stretch: 3000, shear: 160, bend: 0.9, friction: 0.5 },
  silk: { density: 0.08, stretch: 700, shear: 8, bend: 0.008, friction: 0.2 },
  fleece: { density: 0.32, stretch: 500, shear: 45, bend: 0.35, friction: 0.55 },
  wool: { density: 0.34, stretch: 1300, shear: 80, bend: 0.5, friction: 0.5 },
  chiffon: { density: 0.06, stretch: 500, shear: 5, bend: 0.005, friction: 0.25 },
  ripstop: { density: 0.12, stretch: 1800, shear: 90, bend: 0.25, friction: 0.35 },
};
