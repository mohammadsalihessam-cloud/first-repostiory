export type BodyKind = 'asteroid' | 'rocky' | 'giant' | 'star' | 'singularity';
export type CollisionMode = 'merge' | 'bounce' | 'pass';
export type PresetId = 'solar' | 'binary' | 'figure8' | 'rings' | 'rogue';

export interface CelestialBody {
  id: string;
  name: string;
  kind: BodyKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ax: number;
  ay: number;
  mass: number;
  radius: number;
  color: string;
  glow: string;
  trail: { x: number; y: number }[];
  isAnchor?: boolean;
}

export interface BurstParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

export interface BrushWell {
  x: number;
  y: number;
  strength: number; // positive = attract, negative = repel
}

export const BODY_CLASSES: Record<
  BodyKind,
  {
    label: string;
    mass: number;
    radius: number;
    color: string;
    glow: string;
    massLabel: string;
  }
> = {
  asteroid: {
    label: 'Asteroid',
    mass: 0.25,
    radius: 3.2,
    color: '#94A3B8',
    glow: 'rgba(148, 163, 184, 0.35)',
    massLabel: '0.25 M₀',
  },
  rocky: {
    label: 'Rocky Planet',
    mass: 4,
    radius: 6.5,
    color: '#06B6D4',
    glow: 'rgba(6, 182, 212, 0.45)',
    massLabel: '4.0 M₀',
  },
  giant: {
    label: 'Gas Giant',
    mass: 36,
    radius: 12.5,
    color: '#38BDF8',
    glow: 'rgba(56, 189, 248, 0.4)',
    massLabel: '36 M₀',
  },
  star: {
    label: 'Main Star',
    mass: 1800,
    radius: 22,
    color: '#F59E0B',
    glow: 'rgba(245, 158, 11, 0.65)',
    massLabel: '1,800 M₀',
  },
  singularity: {
    label: 'Black Hole',
    mass: 5200,
    radius: 14,
    color: '#020617',
    glow: 'rgba(6, 182, 212, 0.9)',
    massLabel: '5,200 M₀',
  },
};

export const BASE_G = 1.15;
export const SOFTENING_SQ = 18;

let idCounter = 1;
export function nextBodyId(): string {
  return `b_${idCounter++}`;
}

export function computeAccelerations(
  bodies: CelestialBody[],
  gravityScale: number,
  brush: BrushWell | null
): void {
  const G = BASE_G * gravityScale;
  const n = bodies.length;
  for (let i = 0; i < n; i++) {
    bodies[i].ax = 0;
    bodies[i].ay = 0;
  }

  for (let i = 0; i < n; i++) {
    const bi = bodies[i];
    for (let j = i + 1; j < n; j++) {
      const bj = bodies[j];
      const dx = bj.x - bi.x;
      const dy = bj.y - bi.y;
      const distSq = dx * dx + dy * dy + SOFTENING_SQ;
      const invDist = 1 / Math.sqrt(distSq);
      const invDist3 = invDist * invDist * invDist;
      const forceFactor = G * invDist3;

      bi.ax += dx * forceFactor * bj.mass;
      bi.ay += dy * forceFactor * bj.mass;
      bj.ax -= dx * forceFactor * bi.mass;
      bj.ay -= dy * forceFactor * bi.mass;
    }

    if (brush) {
      const dx = brush.x - bi.x;
      const dy = brush.y - bi.y;
      const distSq = dx * dx + dy * dy + 900;
      const invDist = 1 / Math.sqrt(distSq);
      const f = (brush.strength * 2400) * invDist * invDist * invDist;
      bi.ax += dx * f;
      bi.ay += dy * f;
    }
  }
}

export function stepSimulation(
  bodies: CelestialBody[],
  particles: BurstParticle[],
  dt: number,
  gravityScale: number,
  collisionMode: CollisionMode,
  trailLimit: number,
  recordTrail: boolean,
  brush: BrushWell | null,
  onCollision?: (energy: number) => void
): CelestialBody[] {
  // Half-kick & drift (Velocity Verlet)
  if (bodies.length > 0 && bodies[0].ax === 0 && bodies[0].ay === 0) {
    computeAccelerations(bodies, gravityScale, brush);
  }

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    b.vx += 0.5 * b.ax * dt;
    b.vy += 0.5 * b.ay * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
  }

  // Recompute accelerations at new positions
  computeAccelerations(bodies, gravityScale, brush);

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    b.vx += 0.5 * b.ax * dt;
    b.vy += 0.5 * b.ay * dt;

    if (recordTrail) {
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > trailLimit) {
        b.trail.splice(0, b.trail.length - trailLimit);
      }
    }
  }

  // Handle collisions
  let resultBodies = bodies;
  if (collisionMode !== 'pass') {
    const removed = new Set<number>();
    for (let i = 0; i < resultBodies.length; i++) {
      if (removed.has(i)) continue;
      for (let j = i + 1; j < resultBodies.length; j++) {
        if (removed.has(j)) continue;
        const a = resultBodies[i];
        const b = resultBodies[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius;

        if (dist < minDist) {
          if (collisionMode === 'merge') {
            const major = a.mass >= b.mass ? a : b;
            const minor = a.mass >= b.mass ? b : a;
            const totalMass = major.mass + minor.mass;
            const relV = Math.hypot(a.vx - b.vx, a.vy - b.vy);

            major.vx = (major.vx * major.mass + minor.vx * minor.mass) / totalMass;
            major.vy = (major.vy * major.mass + minor.vy * minor.mass) / totalMass;
            major.x = (major.x * major.mass + minor.x * minor.mass) / totalMass;
            major.y = (major.y * major.mass + minor.y * minor.mass) / totalMass;
            major.mass = totalMass;

            // Volume-conserving radius growth (cube root), capped nicely
            if (major.kind !== 'singularity') {
              major.radius = Math.min(
                38,
                Math.cbrt(Math.pow(major.radius, 3) + Math.pow(minor.radius, 3))
              );
            }
            if (major.mass >= 1200 && major.kind !== 'singularity' && major.kind !== 'star') {
              major.kind = 'star';
              major.color = BODY_CLASSES.star.color;
              major.glow = BODY_CLASSES.star.glow;
            }

            // Spawn impact burst particles
            const sparkCount = Math.min(20, Math.max(6, Math.round(relV * 2.5)));
            for (let p = 0; p < sparkCount; p++) {
              const ang = Math.random() * Math.PI * 2;
              const spd = (0.6 + Math.random() * 2.4) * Math.max(1, relV * 0.35);
              particles.push({
                x: minor.x,
                y: minor.y,
                vx: major.vx + Math.cos(ang) * spd,
                vy: major.vy + Math.sin(ang) * spd,
                life: 1,
                maxLife: 24 + Math.random() * 22,
                color: minor.color,
                size: 1.5 + Math.random() * 2,
              });
            }

            onCollision?.(minor.mass * relV);
            removed.add(a.mass >= b.mass ? j : i);
            if (a.mass < b.mass) break;
          } else if (collisionMode === 'bounce' && dist > 0.0001) {
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = minDist - dist;
            const totalMass = a.mass + b.mass;
            a.x -= nx * overlap * (b.mass / totalMass);
            a.y -= ny * overlap * (b.mass / totalMass);
            b.x += nx * overlap * (a.mass / totalMass);
            b.y += ny * overlap * (a.mass / totalMass);

            const dvx = a.vx - b.vx;
            const dvy = a.vy - b.vy;
            const vn = dvx * nx + dvy * ny;
            if (vn > 0) {
              const restitution = 0.88;
              const impulse = (-(1 + restitution) * vn) / (1 / a.mass + 1 / b.mass);
              a.vx += (impulse / a.mass) * nx;
              a.vy += (impulse / a.mass) * ny;
              b.vx -= (impulse / b.mass) * nx;
              b.vy -= (impulse / b.mass) * ny;
              onCollision?.(Math.min(a.mass, b.mass) * vn);
            }
          }
        }
      }
    }

    if (removed.size > 0) {
      resultBodies = resultBodies.filter((_, idx) => !removed.has(idx));
    }
  }

  // Advance particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life += dt;
    if (p.life >= p.maxLife) {
      particles.splice(i, 1);
    }
  }

  return resultBodies;
}

export function predictTrajectory(
  existingBodies: CelestialBody[],
  x: number,
  y: number,
  vx: number,
  vy: number,
  gravityScale: number,
  steps = 95,
  dt = 0.45
): { x: number; y: number }[] {
  const G = BASE_G * gravityScale;
  const pts: { x: number; y: number }[] = [];
  let px = x;
  let py = y;
  let pvx = vx;
  let pvy = vy;

  const accelAt = (cx: number, cy: number) => {
    let ax = 0;
    let ay = 0;
    for (let i = 0; i < existingBodies.length; i++) {
      const b = existingBodies[i];
      const dx = b.x - cx;
      const dy = b.y - cy;
      const d2 = dx * dx + dy * dy + SOFTENING_SQ;
      const inv = 1 / Math.sqrt(d2);
      const f = G * b.mass * inv * inv * inv;
      ax += dx * f;
      ay += dy * f;
    }
    return { ax, ay };
  };

  let { ax, ay } = accelAt(px, py);
  for (let s = 0; s < steps; s++) {
    pvx += 0.5 * ax * dt;
    pvy += 0.5 * ay * dt;
    px += pvx * dt;
    py += pvy * dt;
    const nextA = accelAt(px, py);
    ax = nextA.ax;
    ay = nextA.ay;
    pvx += 0.5 * ax * dt;
    pvy += 0.5 * ay * dt;
    pts.push({ x: px, y: py });
  }
  return pts;
}

export function computeCircularOrbitVelocity(
  bodies: CelestialBody[],
  x: number,
  y: number,
  gravityScale: number,
  clockwise = false
): { vx: number; vy: number; anchorName: string } | null {
  if (bodies.length === 0) return null;
  let dominant = bodies[0];
  let bestScore = -1;
  for (const b of bodies) {
    const d2 = (b.x - x) ** 2 + (b.y - y) ** 2 + SOFTENING_SQ;
    const pull = b.mass / d2;
    if (pull > bestScore) {
      bestScore = pull;
      dominant = b;
    }
  }

  const dx = x - dominant.x;
  const dy = y - dominant.y;
  const r = Math.hypot(dx, dy);
  if (r < dominant.radius + 4) return null;

  const G = BASE_G * gravityScale;
  const speed = Math.sqrt((G * dominant.mass) / r);
  const dir = clockwise ? -1 : 1;
  const tx = (-dy / r) * dir;
  const ty = (dx / r) * dir;

  return {
    vx: dominant.vx + tx * speed,
    vy: dominant.vy + ty * speed,
    anchorName: dominant.name,
  };
}

export function computeSystemStats(bodies: CelestialBody[], gravityScale: number) {
  const G = BASE_G * gravityScale;
  let kinetic = 0;
  let potential = 0;
  let maxSpeed = 0;
  for (let i = 0; i < bodies.length; i++) {
    const bi = bodies[i];
    const v2 = bi.vx * bi.vx + bi.vy * bi.vy;
    const spd = Math.sqrt(v2);
    if (spd > maxSpeed) maxSpeed = spd;
    kinetic += 0.5 * bi.mass * v2;
    for (let j = i + 1; j < bodies.length; j++) {
      const bj = bodies[j];
      const dist = Math.sqrt((bi.x - bj.x) ** 2 + (bi.y - bj.y) ** 2 + SOFTENING_SQ);
      potential -= (G * bi.mass * bj.mass) / dist;
    }
  }
  return { kinetic, potential, totalEnergy: kinetic + potential, maxSpeed };
}

function makeBody(
  name: string,
  kind: BodyKind,
  x: number,
  y: number,
  vx: number,
  vy: number,
  overrides?: Partial<CelestialBody>
): CelestialBody {
  const spec = BODY_CLASSES[kind];
  return {
    id: nextBodyId(),
    name,
    kind,
    x,
    y,
    vx,
    vy,
    ax: 0,
    ay: 0,
    mass: overrides?.mass ?? spec.mass,
    radius: overrides?.radius ?? spec.radius,
    color: overrides?.color ?? spec.color,
    glow: overrides?.glow ?? spec.glow,
    trail: [],
    ...overrides,
  };
}

export function buildPreset(preset: PresetId, gravityScale = 1): CelestialBody[] {
  const G = BASE_G * gravityScale;

  if (preset === 'solar') {
    const sunMass = 2100;
    const sun = makeBody('Helios A', 'star', 0, 0, 0, 0, {
      mass: sunMass,
      radius: 24,
    });

    const orbitV = (r: number) => Math.sqrt((G * sunMass) / r);

    const p1 = makeBody('Vesper', 'rocky', 105, 0, 0, orbitV(105), {
      mass: 2.2,
      radius: 4.8,
      color: '#CBD5E1',
      glow: 'rgba(203, 213, 225, 0.35)',
    });

    const earthDist = 185;
    const earthVy = orbitV(earthDist);
    const earth = makeBody('Terra', 'rocky', earthDist, 0, 0, earthVy, {
      mass: 6.5,
      radius: 7.2,
      color: '#06B6D4',
      glow: 'rgba(6, 182, 212, 0.5)',
    });
    const moonDist = 20;
    const moon = makeBody(
      'Luna',
      'asteroid',
      earthDist + moonDist,
      0,
      0,
      earthVy + Math.sqrt((G * 6.5) / moonDist),
      {
        mass: 0.15,
        radius: 2.5,
        color: '#E2E8F0',
      }
    );

    const mars = makeBody('Ares', 'rocky', -265, 0, 0, -orbitV(265), {
      mass: 3.5,
      radius: 5.8,
      color: '#F97316',
      glow: 'rgba(249, 115, 22, 0.45)',
    });

    const jupiterDist = 375;
    const jupiter = makeBody('Jove', 'giant', 0, jupiterDist, -orbitV(jupiterDist), 0, {
      mass: 48,
      radius: 13.5,
      color: '#38BDF8',
      glow: 'rgba(56, 189, 248, 0.45)',
    });

    const asteroids: CelestialBody[] = [];
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2 + Math.random() * 0.15;
      const r = 305 + (Math.random() - 0.5) * 28;
      const v = orbitV(r) * (0.98 + Math.random() * 0.04);
      asteroids.push(
        makeBody(`Belt-${i + 1}`, 'asteroid', Math.cos(ang) * r, Math.sin(ang) * r, -Math.sin(ang) * v, Math.cos(ang) * v, {
          mass: 0.08,
          radius: 2.0,
        })
      );
    }

    return [sun, p1, earth, moon, mars, jupiter, ...asteroids];
  }

  if (preset === 'binary') {
    const m = 1500;
    const d = 88;
    const vOrb = Math.sqrt((G * m) / (4 * d));
    const starA = makeBody('Cygnus A', 'star', -d, 0, 0, -vOrb, {
      mass: m,
      radius: 19,
      color: '#F59E0B',
      glow: 'rgba(245, 158, 11, 0.7)',
    });
    const starB = makeBody('Cygnus B', 'star', d, 0, 0, vOrb, {
      mass: m,
      radius: 16,
      color: '#38BDF8',
      glow: 'rgba(56, 189, 248, 0.7)',
    });

    const circV = (r: number) => Math.sqrt((G * (m * 2)) / r);
    const outer1 = makeBody('Kepler-16b', 'giant', 0, -270, circV(270), 0, {
      mass: 22,
      radius: 10.5,
      color: '#06B6D4',
    });
    const outer2 = makeBody('Nomad', 'rocky', 360, 0, 0, circV(360) * 0.92, {
      mass: 4,
      radius: 6,
      color: '#A78BFA',
      glow: 'rgba(167, 139, 250, 0.5)',
    });
    const comet = makeBody('Halley-X', 'asteroid', -310, -210, 2.3, -0.7, {
      mass: 0.2,
      radius: 3.2,
      color: '#E2E8F0',
    });

    return [starA, starB, outer1, outer2, comet];
  }

  if (preset === 'figure8') {
    // Chenciner–Montgomery choreography scaled to screen coordinates
    const m = 900;
    const L = 190;
    const velScale = Math.sqrt((G * m) / L);
    const x1 = 0.97000436 * L;
    const y1 = -0.24308753 * L;
    const vx3 = -0.93240737 * velScale;
    const vy3 = -0.86473146 * velScale;

    return [
      makeBody('Alpha', 'star', x1, y1, -vx3 / 2, -vy3 / 2, {
        mass: m,
        radius: 15,
        color: '#06B6D4',
        glow: 'rgba(6, 182, 212, 0.65)',
      }),
      makeBody('Beta', 'star', -x1, -y1, -vx3 / 2, -vy3 / 2, {
        mass: m,
        radius: 15,
        color: '#F59E0B',
        glow: 'rgba(245, 158, 11, 0.65)',
      }),
      makeBody('Gamma', 'star', 0, 0, vx3, vy3, {
        mass: m,
        radius: 15,
        color: '#F43F5E',
        glow: 'rgba(244, 63, 94, 0.65)',
      }),
    ];
  }

  if (preset === 'rings') {
    const coreMass = 2800;
    const core = makeBody('Kronos', 'giant', 0, 0, 0, 0, {
      mass: coreMass,
      radius: 26,
      color: '#EAB308',
      glow: 'rgba(234, 179, 8, 0.45)',
    });
    const list: CelestialBody[] = [core];
    const palette = ['#94A3B8', '#CBD5E1', '#67E8F9', '#FDE68A'];
    for (let i = 0; i < 85; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r = 95 + Math.random() * 145;
      const v = Math.sqrt((G * coreMass) / r);
      list.push(
        makeBody(
          `Ringlet-${i + 1}`,
          'asteroid',
          Math.cos(ang) * r,
          Math.sin(ang) * r,
          -Math.sin(ang) * v,
          Math.cos(ang) * v,
          {
            mass: 0.05,
            radius: 1.7 + Math.random() * 1.1,
            color: palette[i % palette.length],
            glow: 'transparent',
          }
        )
      );
    }
    const shepherdR = 265;
    const shepherdV = Math.sqrt((G * coreMass) / shepherdR);
    list.push(
      makeBody('Titan-II', 'rocky', shepherdR, 0, 0, shepherdV, {
        mass: 14,
        radius: 7.5,
        color: '#06B6D4',
      })
    );
    return list;
  }

  // 'rogue': Solar system disrupted by incoming high-mass intruder
  const sunMass = 1900;
  const vCirc = (r: number) => Math.sqrt((G * sunMass) / r);
  return [
    makeBody('Sol-9', 'star', 0, 0, 0, 0, { mass: sunMass, radius: 22 }),
    makeBody('Inner', 'rocky', 115, 0, 0, vCirc(115), { mass: 3, radius: 5.5, color: '#06B6D4' }),
    makeBody('Mid', 'rocky', -195, 0, 0, -vCirc(195), { mass: 5, radius: 6.8, color: '#38BDF8' }),
    makeBody('Outer', 'giant', 0, 290, -vCirc(290), 0, { mass: 32, radius: 11.5, color: '#A78BFA' }),
    makeBody('Nemesis (Intruder)', 'singularity', -460, -260, 2.75, 1.35, {
      mass: 2600,
      radius: 14,
      color: '#020617',
      glow: 'rgba(244, 63, 94, 0.85)',
    }),
  ];
}
