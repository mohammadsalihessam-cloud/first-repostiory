import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Camera,
  Volume2,
  VolumeX,
  Crosshair,
  Magnet,
  Orbit,
  Trash2,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  BodyKind,
  BODY_CLASSES,
  BrushWell,
  BurstParticle,
  CelestialBody,
  CollisionMode,
  PresetId,
  buildPreset,
  computeCircularOrbitVelocity,
  computeSystemStats,
  nextBodyId,
  predictTrajectory,
  stepSimulation,
} from './physics/nbody';
import { spaceChime } from './utils/spaceChime';

type ToolMode = 'launch' | 'brush' | 'inspect';

const PRESET_OPTIONS: { id: PresetId; label: string }[] = [
  { id: 'solar', label: 'Inner Solar System' },
  { id: 'binary', label: 'Binary Star Waltz' },
  { id: 'figure8', label: 'Figure-Eight 3-Body' },
  { id: 'rings', label: 'Ringed Gas Giant' },
  { id: 'rogue', label: 'Rogue Star Flyby' },
];

interface StarDot {
  x: number;
  y: number;
  r: number;
  alpha: number;
}

// Deterministic background starfield
const STARFIELD: StarDot[] = Array.from({ length: 180 }, (_, i) => {
  const s1 = Math.sin(i * 12.9898) * 43758.5453;
  const s2 = Math.sin(i * 78.233) * 24634.6345;
  const s3 = Math.sin(i * 45.164) * 19283.4123;
  return {
    x: (s1 - Math.floor(s1)) * 2 - 1,
    y: (s2 - Math.floor(s2)) * 2 - 1,
    r: 0.6 + (s3 - Math.floor(s3)) * 1.1,
    alpha: 0.14 + ((i % 7) / 7) * 0.32,
  };
});

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Simulation mutable refs for 60fps loop
  const bodiesRef = useRef<CelestialBody[]>(buildPreset('solar', 1));
  const particlesRef = useRef<BurstParticle[]>([]);
  const simTimeRef = useRef<number>(0);

  // Camera state
  const cameraRef = useRef({ x: 0, y: 0, zoom: 0.85 });
  const lockedBodyIdRef = useRef<string | null>(null);

  // Interaction refs
  const dragLaunchRef = useRef<{
    startX: number;
    startY: number;
    currX: number;
    currY: number;
    active: boolean;
  } | null>(null);
  const panDragRef = useRef<{
    lastClientX: number;
    lastClientY: number;
  } | null>(null);
  const brushRef = useRef<BrushWell | null>(null);
  const cursorWorldRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const spacePressedRef = useRef(false);

  // React UI state
  const [preset, setPreset] = useState<PresetId>('solar');
  const [running, setRunning] = useState(true);
  const [toolMode, setToolMode] = useState<ToolMode>('launch');
  const [bodyKind, setBodyKind] = useState<BodyKind>('rocky');
  const [autoCircular, setAutoCircular] = useState(false);
  const [brushPolarity, setBrushPolarity] = useState<1 | -1>(1);
  const [timeScale, setTimeScale] = useState(1);
  const [gravityScale, setGravityScale] = useState(1);
  const [collisionMode, setCollisionMode] = useState<CollisionMode>('merge');
  const [trailLimit, setTrailLimit] = useState(140);
  const [showVectors, setShowVectors] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [soundOn, setSoundOn] = useState(false);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);

  // Telemetry synced at ~8Hz so UI stays crisp without React re-render bottleneck
  const [telemetry, setTelemetry] = useState({
    simTime: 0,
    count: bodiesRef.current.length,
    kinetic: 0,
    potential: 0,
    maxSpeed: 0,
    zoom: 0.85,
    cursorX: 0,
    cursorY: 0,
    lockedBody: null as {
      id: string;
      name: string;
      kind: BodyKind;
      mass: number;
      speed: number;
      x: number;
      y: number;
    } | null,
  });

  // Sync parameters into refs for animation loop
  const paramsRef = useRef({
    running,
    timeScale,
    gravityScale,
    collisionMode,
    trailLimit,
    showVectors,
    showGrid,
    toolMode,
    bodyKind,
    autoCircular,
  });
  paramsRef.current = {
    running,
    timeScale,
    gravityScale,
    collisionMode,
    trailLimit,
    showVectors,
    showGrid,
    toolMode,
    bodyKind,
    autoCircular,
  };

  const loadPreset = useCallback(
    (id: PresetId, gScale = gravityScale) => {
      setPreset(id);
      bodiesRef.current = buildPreset(id, gScale);
      particlesRef.current = [];
      simTimeRef.current = 0;
      lockedBodyIdRef.current = null;
      cameraRef.current = {
        x: 0,
        y: 0,
        zoom: id === 'rings' ? 1.05 : id === 'figure8' ? 1.1 : 0.82,
      };
    },
    [gravityScale]
  );

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    spaceChime.setEnabled(next);
  };

  // Keyboard shortcuts (Space for pause/play? Let's use P for pause, R for reset, Space for pan)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        spacePressedRef.current = true;
      } else if (e.key.toLowerCase() === 'p') {
        setRunning((r) => !r);
      } else if (e.key.toLowerCase() === 'r') {
        loadPreset(preset);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spacePressedRef.current = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [loadPreset, preset]);

  // Screen -> World conversion
  const screenToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left - rect.width / 2;
    const sy = clientY - rect.top - rect.height / 2;
    const cam = cameraRef.current;
    return {
      x: cam.x + sx / cam.zoom,
      y: cam.y + sy / cam.zoom,
    };
  };

  // Main 60fps simulation + render loop
  useEffect(() => {
    let rafId = 0;
    let frameCount = 0;

    const renderLoop = () => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = requestAnimationFrame(renderLoop);
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(1, Math.floor(rect.width * dpr));
      const targetH = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const p = paramsRef.current;

      // Step physics with substeps for symplectic stability
      if (p.running) {
        const substeps = 4;
        const dtTotal = 0.34 * p.timeScale;
        const dtSub = dtTotal / substeps;
        for (let s = 0; s < substeps; s++) {
          bodiesRef.current = stepSimulation(
            bodiesRef.current,
            particlesRef.current,
            dtSub,
            p.gravityScale,
            p.collisionMode,
            p.trailLimit,
            s === substeps - 1 && frameCount % 2 === 0,
            brushRef.current,
            (energy) => spaceChime.playImpact(energy)
          );
        }
        simTimeRef.current += dtTotal;
      }

      // Camera follow lock
      if (lockedBodyIdRef.current) {
        const target = bodiesRef.current.find((b) => b.id === lockedBodyIdRef.current);
        if (target) {
          cameraRef.current.x += (target.x - cameraRef.current.x) * 0.25;
          cameraRef.current.y += (target.y - cameraRef.current.y) * 0.25;
        } else {
          lockedBodyIdRef.current = null;
        }
      }

      const ctx = canvas.getContext('2d');
      if (ctx) {
        const w = rect.width;
        const h = rect.height;
        ctx.save();
        ctx.scale(dpr, dpr);

        // Deep Space Obsidian Canvas
        ctx.fillStyle = '#07090E';
        ctx.fillRect(0, 0, w, h);

        const cam = cameraRef.current;

        // Subtle parallax starfield
        for (let i = 0; i < STARFIELD.length; i++) {
          const st = STARFIELD[i];
          const px = (((st.x * 900 - cam.x * 0.08) % w) + w) % w;
          const py = (((st.y * 900 - cam.y * 0.08) % h) + h) % h;
          ctx.fillStyle = `rgba(226, 232, 240, ${st.alpha})`;
          ctx.beginPath();
          ctx.arc(px, py, st.r, 0, Math.PI * 2);
          ctx.fill();
        }

        // World Transform
        ctx.translate(w / 2, h / 2);
        ctx.scale(cam.zoom, cam.zoom);
        ctx.translate(-cam.x, -cam.y);

        // Coordinate Reference Grid
        if (p.showGrid) {
          const rawStep = 120;
          const gridStep =
            cam.zoom < 0.4 ? rawStep * 4 : cam.zoom < 0.75 ? rawStep * 2 : rawStep;
          const left = cam.x - w / (2 * cam.zoom);
          const right = cam.x + w / (2 * cam.zoom);
          const top = cam.y - h / (2 * cam.zoom);
          const bottom = cam.y + h / (2 * cam.zoom);

          const startX = Math.floor(left / gridStep) * gridStep;
          const startY = Math.floor(top / gridStep) * gridStep;

          ctx.strokeStyle = 'rgba(148, 163, 184, 0.075)';
          ctx.lineWidth = 1 / cam.zoom;
          ctx.beginPath();
          for (let gx = startX; gx <= right; gx += gridStep) {
            ctx.moveTo(gx, top);
            ctx.lineTo(gx, bottom);
          }
          for (let gy = startY; gy <= bottom; gy += gridStep) {
            ctx.moveTo(left, gy);
            ctx.lineTo(right, gy);
          }
          ctx.stroke();

          // Origin axes
          ctx.strokeStyle = 'rgba(6, 182, 212, 0.14)';
          ctx.beginPath();
          ctx.moveTo(left, 0);
          ctx.lineTo(right, 0);
          ctx.moveTo(0, top);
          ctx.lineTo(0, bottom);
          ctx.stroke();
        }

        // Brush Well Indicator
        if (brushRef.current) {
          const br = brushRef.current;
          const grad = ctx.createRadialGradient(br.x, br.y, 4, br.x, br.y, 130);
          const col = br.strength > 0 ? '6, 182, 212' : '244, 63, 94';
          grad.addColorStop(0, `rgba(${col}, 0.25)`);
          grad.addColorStop(1, `rgba(${col}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(br.x, br.y, 130, 0, Math.PI * 2);
          ctx.fill();
        }

        const bodies = bodiesRef.current;

        // Draw orbital trails
        for (let i = 0; i < bodies.length; i++) {
          const b = bodies[i];
          if (b.trail.length < 2) continue;
          ctx.beginPath();
          ctx.moveTo(b.trail[0].x, b.trail[0].y);
          for (let k = 1; k < b.trail.length; k++) {
            ctx.lineTo(b.trail[k].x, b.trail[k].y);
          }
          ctx.strokeStyle = b.kind === 'singularity' ? '#06B6D4' : b.color;
          ctx.globalAlpha = b.kind === 'asteroid' ? 0.22 : 0.42;
          ctx.lineWidth = Math.max(0.8 / cam.zoom, Math.min(2.2, b.radius * 0.2));
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        // Draw collision particles
        const parts = particlesRef.current;
        for (let i = 0; i < parts.length; i++) {
          const pt = parts[i];
          const alpha = Math.max(0, 1 - pt.life / pt.maxLife);
          ctx.fillStyle = pt.color;
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        // Draw bodies
        for (let i = 0; i < bodies.length; i++) {
          const b = bodies[i];

          // Glow halo for stars, giants, singularities
          if (b.glow !== 'transparent') {
            const haloR = b.radius * (b.kind === 'star' ? 3.2 : b.kind === 'singularity' ? 2.8 : 2.1);
            const grad = ctx.createRadialGradient(b.x, b.y, b.radius * 0.4, b.x, b.y, haloR);
            grad.addColorStop(0, b.glow);
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(b.x, b.y, haloR, 0, Math.PI * 2);
            ctx.fill();
          }

          // Core sphere
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
          ctx.fillStyle = b.color;
          ctx.fill();

          // Black hole event horizon ring
          if (b.kind === 'singularity') {
            ctx.strokeStyle = '#06B6D4';
            ctx.lineWidth = 1.6 / cam.zoom;
            ctx.stroke();
          }

          // Locked target reticle
          if (lockedBodyIdRef.current === b.id) {
            ctx.strokeStyle = '#06B6D4';
            ctx.lineWidth = 1.5 / cam.zoom;
            const ringR = b.radius + 7 / cam.zoom;
            ctx.beginPath();
            ctx.arc(b.x, b.y, ringR, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Velocity vectors
          if (p.showVectors && b.kind !== 'asteroid') {
            ctx.strokeStyle = '#22D3EE';
            ctx.lineWidth = 1.2 / cam.zoom;
            ctx.beginPath();
            ctx.moveTo(b.x, b.y);
            ctx.lineTo(b.x + b.vx * 14, b.y + b.vy * 14);
            ctx.stroke();
          }

          // Subtle body name label for major bodies
          if (b.kind !== 'asteroid' && cam.zoom >= 0.35) {
            ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
            ctx.font = `500 ${11 / cam.zoom}px "JetBrains Mono", monospace`;
            ctx.fillText(b.name, b.x + b.radius + 6 / cam.zoom, b.y + 3 / cam.zoom);
          }
        }

        // Launch Slingshot Preview + Predicted Orbit Arc
        if (dragLaunchRef.current?.active) {
          const dl = dragLaunchRef.current;
          const spec = BODY_CLASSES[p.bodyKind];

          // Slingshot vector (pull back like a slingshot, or drag forward? Pull-back feels super intuitive, let's check:
          // Actually drag-to-aim forward OR pull-back: let's draw arrow from start -> curr as velocity vector, OR if drag distance < 6 and autoCircular is on, show circular orbit velocity!)
          let vx = (dl.currX - dl.startX) * 0.045;
          let vy = (dl.currY - dl.startY) * 0.045;
          const dragDist = Math.hypot(dl.currX - dl.startX, dl.currY - dl.startY);
          if (p.autoCircular && dragDist < 8) {
            const circ = computeCircularOrbitVelocity(
              bodies,
              dl.startX,
              dl.startY,
              p.gravityScale
            );
            if (circ) {
              vx = circ.vx;
              vy = circ.vy;
            }
          }

          // Predicted trajectory path
          const arc = predictTrajectory(
            bodies,
            dl.startX,
            dl.startY,
            vx,
            vy,
            p.gravityScale,
            100,
            0.48
          );
          if (arc.length > 1) {
            ctx.save();
            ctx.setLineDash([4 / cam.zoom, 4 / cam.zoom]);
            ctx.strokeStyle = 'rgba(6, 182, 212, 0.75)';
            ctx.lineWidth = 1.4 / cam.zoom;
            ctx.beginPath();
            ctx.moveTo(dl.startX, dl.startY);
            for (let k = 0; k < arc.length; k++) {
              ctx.lineTo(arc[k].x, arc[k].y);
            }
            ctx.stroke();
            ctx.restore();
          }

          // Velocity vector arrow
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 1.8 / cam.zoom;
          ctx.beginPath();
          ctx.moveTo(dl.startX, dl.startY);
          ctx.lineTo(dl.startX + vx * 22, dl.startY + vy * 22);
          ctx.stroke();

          // Ghost body
          ctx.beginPath();
          ctx.arc(dl.startX, dl.startY, spec.radius, 0, Math.PI * 2);
          ctx.fillStyle = spec.color;
          ctx.globalAlpha = 0.8;
          ctx.fill();
          ctx.globalAlpha = 1;
        }

        ctx.restore();
      }

      // Update React HUD telemetry ~8 times/sec
      frameCount++;
      if (frameCount % 8 === 0) {
        const stats = computeSystemStats(bodiesRef.current, p.gravityScale);
        const locked = lockedBodyIdRef.current
          ? bodiesRef.current.find((b) => b.id === lockedBodyIdRef.current)
          : null;
        setTelemetry({
          simTime: simTimeRef.current,
          count: bodiesRef.current.length,
          kinetic: stats.kinetic,
          potential: stats.potential,
          maxSpeed: stats.maxSpeed,
          zoom: cameraRef.current.zoom,
          cursorX: cursorWorldRef.current.x,
          cursorY: cursorWorldRef.current.y,
          lockedBody: locked
            ? {
                id: locked.id,
                name: locked.name,
                kind: locked.kind,
                mass: locked.mass,
                speed: Math.hypot(locked.vx, locked.vy),
                x: locked.x,
                y: locked.y,
              }
            : null,
        });
      }

      rafId = requestAnimationFrame(renderLoop);
    };

    rafId = requestAnimationFrame(renderLoop);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Mouse / Pointer handlers on Canvas
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const world = screenToWorld(e.clientX, e.clientY);

    // Right click, middle click, or Space+click -> Pan camera
    if (e.button === 1 || e.button === 2 || spacePressedRef.current) {
      lockedBodyIdRef.current = null;
      panDragRef.current = { lastClientX: e.clientX, lastClientY: e.clientY };
      return;
    }

    if (toolMode === 'inspect') {
      const hit = bodiesRef.current.find((b) => {
        const hitR = Math.max(b.radius + 8 / cameraRef.current.zoom, 12 / cameraRef.current.zoom);
        return Math.hypot(b.x - world.x, b.y - world.y) <= hitR;
      });
      lockedBodyIdRef.current = hit ? hit.id : null;
      return;
    }

    if (toolMode === 'brush') {
      brushRef.current = { x: world.x, y: world.y, strength: brushPolarity };
      return;
    }

    // Launch mode
    dragLaunchRef.current = {
      startX: world.x,
      startY: world.y,
      currX: world.x,
      currY: world.y,
      active: true,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const world = screenToWorld(e.clientX, e.clientY);
    cursorWorldRef.current = world;

    if (panDragRef.current) {
      const dx = (e.clientX - panDragRef.current.lastClientX) / cameraRef.current.zoom;
      const dy = (e.clientY - panDragRef.current.lastClientY) / cameraRef.current.zoom;
      cameraRef.current.x -= dx;
      cameraRef.current.y -= dy;
      panDragRef.current.lastClientX = e.clientX;
      panDragRef.current.lastClientY = e.clientY;
      return;
    }

    if (brushRef.current) {
      brushRef.current = { x: world.x, y: world.y, strength: brushPolarity };
      return;
    }

    if (dragLaunchRef.current?.active) {
      dragLaunchRef.current.currX = world.x;
      dragLaunchRef.current.currY = world.y;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (panDragRef.current) {
      panDragRef.current = null;
      return;
    }

    if (brushRef.current) {
      brushRef.current = null;
      return;
    }

    if (dragLaunchRef.current?.active) {
      const dl = dragLaunchRef.current;
      dragLaunchRef.current = null;

      let vx = (dl.currX - dl.startX) * 0.045;
      let vy = (dl.currY - dl.startY) * 0.045;
      const dragDist = Math.hypot(dl.currX - dl.startX, dl.currY - dl.startY);

      if (autoCircular && dragDist < 8) {
        const circ = computeCircularOrbitVelocity(
          bodiesRef.current,
          dl.startX,
          dl.startY,
          gravityScale
        );
        if (circ) {
          vx = circ.vx;
          vy = circ.vy;
        }
      }

      const spec = BODY_CLASSES[bodyKind];
      const newBody: CelestialBody = {
        id: nextBodyId(),
        name: `${spec.label.split(' ')[0]}-${bodiesRef.current.length + 1}`,
        kind: bodyKind,
        x: dl.startX,
        y: dl.startY,
        vx,
        vy,
        ax: 0,
        ay: 0,
        mass: spec.mass,
        radius: spec.radius,
        color: spec.color,
        glow: spec.glow,
        trail: [],
      };
      bodiesRef.current.push(newBody);
      spaceChime.playLaunch();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    cameraRef.current.zoom = Math.max(0.15, Math.min(4.5, cameraRef.current.zoom * factor));
  };

  const saveSnapshot = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `kepler-${preset}-${Math.round(telemetry.simTime)}.png`;
    a.click();
  };

  const formatElapsed = (t: number) => {
    const mins = Math.floor(t / 60);
    const secs = t % 60;
    return `T+${String(mins).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`;
  };

  const deleteLockedBody = () => {
    if (!lockedBodyIdRef.current) return;
    bodiesRef.current = bodiesRef.current.filter((b) => b.id !== lockedBodyIdRef.current);
    lockedBodyIdRef.current = null;
  };

  const parameterRail = (
    <div className="p-4 space-y-5 text-sm">
      {/* Interaction Mode */}
      <div className="space-y-2">
        <p className="text-[11px] font-mono uppercase tracking-wider text-[#94A3B8]">
          Tool Mode
        </p>
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-[#07090E] border border-[#1C2333]">
          <button
            type="button"
            onClick={() => setToolMode('launch')}
            className={`flex flex-col items-center gap-1 py-2 px-1 text-[11px] font-medium rounded-md transition-colors ${
              toolMode === 'launch'
                ? 'bg-[#06B6D4]/15 text-[#22D3EE] border border-[#06B6D4]/40'
                : 'text-[#94A3B8] hover:text-white border border-transparent'
            }`}
          >
            <Orbit className="w-3.5 h-3.5" />
            Launch
          </button>
          <button
            type="button"
            onClick={() => setToolMode('brush')}
            className={`flex flex-col items-center gap-1 py-2 px-1 text-[11px] font-medium rounded-md transition-colors ${
              toolMode === 'brush'
                ? 'bg-[#06B6D4]/15 text-[#22D3EE] border border-[#06B6D4]/40'
                : 'text-[#94A3B8] hover:text-white border border-transparent'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            Well Brush
          </button>
          <button
            type="button"
            onClick={() => setToolMode('inspect')}
            className={`flex flex-col items-center gap-1 py-2 px-1 text-[11px] font-medium rounded-md transition-colors ${
              toolMode === 'inspect'
                ? 'bg-[#06B6D4]/15 text-[#22D3EE] border border-[#06B6D4]/40'
                : 'text-[#94A3B8] hover:text-white border border-transparent'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            Inspect
          </button>
        </div>
      </div>

      {/* Launch Body Selector */}
      {toolMode === 'launch' && (
        <div className="space-y-2.5 pt-1 border-t border-[#1C2333]">
          <p className="text-[11px] font-mono uppercase tracking-wider text-[#94A3B8] pt-2">
            Celestial Body Class
          </p>
          <div className="space-y-1.5">
            {(Object.keys(BODY_CLASSES) as BodyKind[]).map((k) => {
              const spec = BODY_CLASSES[k];
              const active = bodyKind === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setBodyKind(k)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-xs transition-colors ${
                    active
                      ? 'bg-[#161E2E] border-[#06B6D4] text-white'
                      : 'bg-[#07090E] border-[#1C2333] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{
                        backgroundColor: spec.color,
                        border: k === 'singularity' ? '1px solid #06B6D4' : undefined,
                      }}
                    />
                    <span className="font-medium">{spec.label}</span>
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-[#64748B]">
                    {spec.massLabel}
                  </span>
                </button>
              );
            })}
          </div>

          <label className="flex items-center justify-between gap-2 pt-1 cursor-pointer text-xs text-[#CBD5E1]">
            <span>Click-to-Auto Circular Orbit</span>
            <input
              type="checkbox"
              checked={autoCircular}
              onChange={(e) => setAutoCircular(e.target.checked)}
              className="accent-[#06B6D4] w-4 h-4"
            />
          </label>
        </div>
      )}

      {/* Brush Polarity */}
      {toolMode === 'brush' && (
        <div className="space-y-2.5 pt-2 border-t border-[#1C2333]">
          <p className="text-[11px] font-mono uppercase tracking-wider text-[#94A3B8]">
            Field Polarity
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setBrushPolarity(1)}
              className={`py-2 text-xs font-medium rounded-lg border ${
                brushPolarity === 1
                  ? 'bg-[#06B6D4]/15 border-[#06B6D4] text-[#22D3EE]'
                  : 'bg-[#07090E] border-[#1C2333] text-[#94A3B8]'
              }`}
            >
              Attract (+G)
            </button>
            <button
              type="button"
              onClick={() => setBrushPolarity(-1)}
              className={`py-2 text-xs font-medium rounded-lg border ${
                brushPolarity === -1
                  ? 'bg-rose-500/15 border-rose-500 text-rose-300'
                  : 'bg-[#07090E] border-[#1C2333] text-[#94A3B8]'
              }`}
            >
              Repel (-G)
            </button>
          </div>
          <p className="text-xs text-[#64748B]">
            Hold pointer anywhere in space to bend trajectories in real time.
          </p>
        </div>
      )}

      {/* Selected Body Telemetry */}
      {telemetry.lockedBody && (
        <div className="p-3 rounded-lg bg-[#07090E] border border-[#06B6D4]/40 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white truncate">
              {telemetry.lockedBody.name}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={deleteLockedBody}
                aria-label="Delete body"
                className="p-1 rounded text-[#94A3B8] hover:text-rose-400 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  lockedBodyIdRef.current = null;
                }}
                aria-label="Unlock camera"
                className="p-1 rounded text-[#94A3B8] hover:text-white transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
            <div>
              <span className="text-[#64748B] block">MASS</span>
              <span className="text-[#E2E8F0]">{telemetry.lockedBody.mass.toFixed(1)} M₀</span>
            </div>
            <div>
              <span className="text-[#64748B] block">SPEED</span>
              <span className="text-[#22D3EE]">{telemetry.lockedBody.speed.toFixed(2)} u/s</span>
            </div>
          </div>
        </div>
      )}

      {/* Physics Controls */}
      <div className="space-y-3.5 pt-2 border-t border-[#1C2333]">
        <p className="text-[11px] font-mono uppercase tracking-wider text-[#94A3B8]">
          Physics Calibration
        </p>

        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="text-[#94A3B8]">Time Dilation</span>
            <span className="font-mono tabular-nums text-white">{timeScale.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            min={0.1}
            max={3.5}
            step={0.05}
            value={timeScale}
            onChange={(e) => setTimeScale(parseFloat(e.target.value))}
            className="w-full accent-[#06B6D4] cursor-pointer"
          />
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="text-[#94A3B8]">Gravity Constant (G)</span>
            <span className="font-mono tabular-nums text-white">{gravityScale.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            min={0.2}
            max={2.5}
            step={0.05}
            value={gravityScale}
            onChange={(e) => setGravityScale(parseFloat(e.target.value))}
            className="w-full accent-[#06B6D4] cursor-pointer"
          />
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="text-[#94A3B8]">Orbital Trail</span>
            <span className="font-mono tabular-nums text-white">{trailLimit} pts</span>
          </div>
          <input
            type="range"
            min={0}
            max={300}
            step={10}
            value={trailLimit}
            onChange={(e) => setTrailLimit(parseInt(e.target.value, 10))}
            className="w-full accent-[#06B6D4] cursor-pointer"
          />
        </div>

        <div>
          <span className="block text-xs text-[#94A3B8] mb-1.5">Collision Solver</span>
          <div className="grid grid-cols-3 gap-1.5">
            {(['merge', 'bounce', 'pass'] as CollisionMode[]).map((cm) => (
              <button
                key={cm}
                type="button"
                onClick={() => setCollisionMode(cm)}
                className={`py-1.5 text-xs font-medium rounded-md border capitalize transition-colors ${
                  collisionMode === cm
                    ? 'bg-[#161E2E] border-[#06B6D4] text-white'
                    : 'bg-[#07090E] border-[#1C2333] text-[#94A3B8]'
                }`}
              >
                {cm}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2 pt-1">
          <label className="flex items-center justify-between text-xs text-[#CBD5E1] cursor-pointer">
            <span>Velocity Vectors</span>
            <input
              type="checkbox"
              checked={showVectors}
              onChange={(e) => setShowVectors(e.target.checked)}
              className="accent-[#06B6D4] w-4 h-4"
            />
          </label>
          <label className="flex items-center justify-between text-xs text-[#CBD5E1] cursor-pointer">
            <span>Coordinate Grid</span>
            <input
              type="checkbox"
              checked={showGrid}
              onChange={(e) => setShowGrid(e.target.checked)}
              className="accent-[#06B6D4] w-4 h-4"
            />
          </label>
        </div>
      </div>

      {/* Live Energy Readout */}
      <div className="pt-3 border-t border-[#1C2333] space-y-2">
        <p className="text-[11px] font-mono uppercase tracking-wider text-[#94A3B8]">
          System Telemetry
        </p>
        <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
          <div className="p-2 rounded bg-[#07090E] border border-[#1C2333]">
            <span className="text-[10px] text-[#64748B] block">KINETIC E</span>
            <span className="text-[#E2E8F0]">{Math.round(telemetry.kinetic).toLocaleString()}</span>
          </div>
          <div className="p-2 rounded bg-[#07090E] border border-[#1C2333]">
            <span className="text-[10px] text-[#64748B] block">MAX VEL</span>
            <span className="text-[#22D3EE]">{telemetry.maxSpeed.toFixed(2)} u/s</span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-[#07090E] text-[#F1F5F9] overflow-hidden">
      {/* Top Telemetry Ribbon */}
      <header className="h-12 px-4 border-b border-[#1C2333] bg-[#0B0E17] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={() => setMobilePanelOpen(true)}
            aria-label="Open controls"
            className="lg:hidden p-1.5 rounded-md border border-[#1C2333] text-[#94A3B8] hover:text-white"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>

          <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            Kepler
          </span>

          <div className="hidden sm:flex items-center gap-3 text-xs font-mono tabular-nums text-[#94A3B8]">
            <span>{formatElapsed(telemetry.simTime)}</span>
            <span aria-hidden="true">·</span>
            <span>{telemetry.count} bodies</span>
            <span aria-hidden="true">·</span>
            <span className={running ? 'text-emerald-400' : 'text-amber-400'}>
              {running ? '● Running' : '▲ Paused'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="Orbital Preset"
            value={preset}
            onChange={(e) => loadPreset(e.target.value as PresetId)}
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#07090E] border border-[#1C2333] text-white focus:outline-none focus:border-[#06B6D4]"
          >
            {PRESET_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setRunning((r) => !r)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#06B6D4] hover:bg-[#0891B2] text-[#07090E] transition-colors whitespace-nowrap shrink-0"
          >
            {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {running ? 'Pause' : 'Play'}
          </button>

          <button
            type="button"
            onClick={() => loadPreset(preset)}
            aria-label="Reset simulation"
            className="p-1.5 rounded-lg border border-[#1C2333] bg-[#07090E] text-[#94A3B8] hover:text-white transition-colors"
            title="Reset (R)"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleSound}
            aria-label={soundOn ? 'Mute harmonic chimes' : 'Enable harmonic chimes'}
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              soundOn
                ? 'border-[#06B6D4]/50 bg-[#06B6D4]/15 text-[#22D3EE]'
                : 'border-[#1C2333] bg-[#07090E] text-[#94A3B8] hover:text-white'
            }`}
          >
            {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            Chimes
          </button>

          <button
            type="button"
            onClick={saveSnapshot}
            aria-label="Save snapshot"
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-[#1C2333] bg-[#07090E] text-[#94A3B8] hover:text-white transition-colors whitespace-nowrap"
          >
            <Camera className="w-3.5 h-3.5" />
            Snapshot
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 flex min-h-0 relative">
        {/* Desktop Parameter Console */}
        <aside className="hidden lg:block w-[300px] border-r border-[#1C2333] bg-[#0B0E17] overflow-y-auto shrink-0">
          {parameterRail}
        </aside>

        {/* Mobile Parameter Drawer */}
        {mobilePanelOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/60"
              onClick={() => setMobilePanelOpen(false)}
            />
            <aside className="relative w-72 max-w-[85vw] bg-[#0B0E17] border-r border-[#1C2333] overflow-y-auto z-10">
              <div className="h-12 px-4 flex items-center justify-between border-b border-[#1C2333]">
                <span className="text-xs font-mono uppercase tracking-wider text-[#94A3B8]">
                  Simulation Controls
                </span>
                <button
                  type="button"
                  onClick={() => setMobilePanelOpen(false)}
                  className="p-1 text-[#94A3B8] hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {parameterRail}
            </aside>
          </div>
        )}

        {/* Canvas Viewport */}
        <main className="flex-1 relative min-w-0">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onWheel={handleWheel}
            onContextMenu={(e) => e.preventDefault()}
            className={`w-full h-full block touch-none ${
              toolMode === 'inspect' ? 'cursor-pointer' : 'cursor-crosshair'
            }`}
          />

          {/* Bottom-Left Crosshair Telemetry Overlay */}
          <div className="pointer-events-none absolute bottom-4 left-4 flex flex-col gap-1 text-[11px] font-mono tabular-nums text-[#94A3B8] bg-[#0B0E17]/80 border border-[#1C2333] px-3 py-2 rounded-lg">
            <div className="flex items-center gap-3">
              <span>
                X:{telemetry.cursorX.toFixed(0)} Y:{telemetry.cursorY.toFixed(0)}
              </span>
              <span aria-hidden="true">·</span>
              <span>Zoom {telemetry.zoom.toFixed(2)}×</span>
            </div>
            <p className="text-[10px] text-[#64748B]">
              {toolMode === 'launch'
                ? 'Drag anywhere to slingshot · Right-drag or Space+drag to pan · Scroll to zoom'
                : toolMode === 'brush'
                ? 'Hold pointer in space to bend orbits · Right-drag to pan'
                : 'Click any celestial body to lock camera and inspect telemetry'}
            </p>
          </div>

          {/* Bottom-Right Zoom & Camera HUD */}
          <div className="absolute bottom-4 right-4 flex items-center gap-1.5">
            {telemetry.lockedBody && (
              <button
                type="button"
                onClick={() => {
                  lockedBodyIdRef.current = null;
                }}
                className="px-3 py-1.5 text-xs font-mono rounded-lg bg-[#0B0E17]/90 border border-[#06B6D4]/50 text-[#22D3EE] hover:bg-[#161E2E] transition-colors"
              >
                Unlock: {telemetry.lockedBody.name}
              </button>
            )}
            <div className="flex items-center bg-[#0B0E17]/90 border border-[#1C2333] rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  cameraRef.current.zoom = Math.min(4.5, cameraRef.current.zoom * 1.25);
                }}
                aria-label="Zoom in"
                className="p-2 text-[#94A3B8] hover:text-white hover:bg-[#161E2E] transition-colors"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  cameraRef.current.zoom = Math.max(0.15, cameraRef.current.zoom * 0.8);
                }}
                aria-label="Zoom out"
                className="p-2 text-[#94A3B8] hover:text-white hover:bg-[#161E2E] transition-colors border-l border-[#1C2333]"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  lockedBodyIdRef.current = null;
                  cameraRef.current = { x: 0, y: 0, zoom: 0.85 };
                }}
                aria-label="Reset camera"
                className="p-2 text-[#94A3B8] hover:text-white hover:bg-[#161E2E] transition-colors border-l border-[#1C2333]"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
