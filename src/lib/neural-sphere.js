/**
 * Grande Sphère Holographique 3D — Réseau de Neurones J.A.R.V.I.S.
 * Rendu Canvas 2D haute performance avec projection perspective,
 * respiration organique et impulsions synaptiques temps réel.
 */

export function initNeuralSphere(canvas) {
  if (!canvas) return () => {};
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return () => {};

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = 0;
  let isExcited = false; // S'intensifie quand Jarvis réfléchit

  // Rotation & Parallaxe douce
  let rotY = 0;
  let rotX = 0.18;
  let targetTiltX = 0.18;
  let targetTiltY = 0;

  // Construction de la sphère de neurones (Distribution de Fibonacci 3D + Cortex interne)
  const OUTER_COUNT = 175;
  const INNER_COUNT = 42;
  const nodes = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < OUTER_COUNT; i++) {
    const y = 1 - (i / (OUTER_COUNT - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    nodes.push({
      bx: Math.cos(theta) * radiusAtY,
      by: y,
      bz: Math.sin(theta) * radiusAtY,
      layer: 1,
      phase: Math.random() * Math.PI * 2,
      speed: 0.6 + Math.random() * 0.9,
      size: 1.5 + Math.random() * 1.8,
      energy: 0,
    });
  }

  for (let i = 0; i < INNER_COUNT; i++) {
    const y = 1 - (i / (INNER_COUNT - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i * 1.7;
    const rScale = 0.52;
    nodes.push({
      bx: Math.cos(theta) * radiusAtY * rScale,
      by: y * rScale,
      bz: Math.sin(theta) * radiusAtY * rScale,
      layer: 0,
      phase: Math.random() * Math.PI * 2,
      speed: 0.8 + Math.random() * 1.1,
      size: 1.3 + Math.random() * 1.4,
      energy: 0,
    });
  }

  // Pré-calcul du graphe synaptique (voisins proches 3D)
  const edges = [];
  const adjacency = Array.from({ length: nodes.length }, () => []);
  const MAX_DIST_OUTER = 0.34;
  const MAX_DIST_CROSS = 0.52;

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const dx = nodes[i].bx - nodes[j].bx;
      const dy = nodes[i].by - nodes[j].by;
      const dz = nodes[i].bz - nodes[j].bz;
      const dist = Math.hypot(dx, dy, dz);

      const sameLayer = nodes[i].layer === nodes[j].layer;
      if ((sameLayer && dist < MAX_DIST_OUTER) || (!sameLayer && dist < MAX_DIST_CROSS && Math.random() < 0.22)) {
        const edgeIndex = edges.length;
        edges.push({ a: i, b: j, dist });
        adjacency[i].push({ to: j, edgeIndex });
        adjacency[j].push({ to: i, edgeIndex });
      }
    }
  }

  // Impulsions synaptiques actives voyageant le long des axones
  const pulses = [];
  const MAX_PULSES = 28;

  function spawnPulse(fromNode = Math.floor(Math.random() * nodes.length), hopsLeft = 3) {
    if (pulses.length >= MAX_PULSES) return;
    const neighbors = adjacency[fromNode];
    if (!neighbors || neighbors.length === 0) return;
    const pick = neighbors[Math.floor(Math.random() * neighbors.length)];
    pulses.push({
      from: fromNode,
      to: pick.to,
      t: 0,
      speed: (isExcited ? 0.032 : 0.014) + Math.random() * 0.014,
      hopsLeft,
      warm: isExcited && Math.random() < 0.28,
    });
  }

  for (let k = 0; k < 16; k++) spawnPulse();

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  const projected = nodes.map(() => ({ x: 0, y: 0, z: 0, scale: 1 }));

  function drawFrame(nowMs) {
    const time = nowMs * 0.001;
    ctx.clearRect(0, 0, width, height);

    const cx = width * 0.52;
    const cy = height * 0.5;
    const sphereRadius = Math.min(width, height) * (width > 900 ? 0.41 : 0.44);
    const fov = sphereRadius * 2.7;

    // Halo atmosphérique bleu profond autour de la sphère
    const bgGlow = ctx.createRadialGradient(cx, cy, sphereRadius * 0.06, cx, cy, sphereRadius * 1.45);
    bgGlow.addColorStop(0, isExcited ? 'rgba(14, 165, 233, 0.24)' : 'rgba(14, 165, 233, 0.16)');
    bgGlow.addColorStop(0.45, 'rgba(2, 84, 168, 0.09)');
    bgGlow.addColorStop(1, 'rgba(4, 8, 18, 0)');
    ctx.fillStyle = bgGlow;
    ctx.fillRect(0, 0, width, height);

    // Rotation continue fluide + suivi doux du pointeur
    const baseSpin = isExcited ? 0.0065 : 0.0022;
    rotY += baseSpin + targetTiltY * 0.015;
    rotX += (targetTiltX - rotX) * 0.04;

    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);

    // 1. Projection 3D -> 2D de chaque neurone avec respiration organique
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const breathe = 1 + Math.sin(time * n.speed + n.phase) * 0.032;
      const px = n.bx * sphereRadius * breathe;
      const py = n.by * sphereRadius * breathe;
      const pz = n.bz * sphereRadius * breathe;

      // Rotation Y puis X
      const x1 = px * cosY - pz * sinY;
      const z1 = pz * cosY + px * sinY;
      const y2 = py * cosX - z1 * sinX;
      const z2 = z1 * cosX + py * sinX;

      const scale = fov / (fov + z2 + sphereRadius * 0.35);
      projected[i].x = cx + x1 * scale;
      projected[i].y = cy + y2 * scale;
      projected[i].z = z2;
      projected[i].scale = scale;

      if (n.energy > 0) {
        n.energy = Math.max(0, n.energy - 0.025);
      }
    }

    // 2. Tracé des connexions synaptiques (axones)
    ctx.lineWidth = 0.85;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      const pa = projected[e.a];
      const pb = projected[e.b];
      const avgZ = (pa.z + pb.z) * 0.5;
      // Normalise la profondeur (-sphereRadius .. +sphereRadius -> 1 devant .. 0 derrière)
      const depthFactor = Math.max(0.06, Math.min(1, 0.58 - avgZ / (sphereRadius * 1.9)));
      const boost = (nodes[e.a].energy + nodes[e.b].energy) * 0.22;
      const alpha = Math.min(0.68, depthFactor * 0.32 + boost);

      ctx.strokeStyle = `rgba(56, 189, 248, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }

    // 3. Impulsions synaptiques lumineuses en transit
    if (Math.random() < (isExcited ? 0.35 : 0.14)) {
      spawnPulse();
    }

    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.t += p.speed;
      if (p.t >= 1) {
        nodes[p.to].energy = 1;
        if (p.hopsLeft > 1 && Math.random() < 0.75) {
          spawnPulse(p.to, p.hopsLeft - 1);
        }
        pulses.splice(i, 1);
        continue;
      }

      const pa = projected[p.from];
      const pb = projected[p.to];
      const sx = pa.x + (pb.x - pa.x) * p.t;
      const sy = pa.y + (pb.y - pa.y) * p.t;
      const sz = pa.z + (pb.z - pa.z) * p.t;
      const depthAlpha = Math.max(0.2, Math.min(1, 0.72 - sz / (sphereRadius * 1.8)));

      // Traînée lumineuse du signal
      const tailT = Math.max(0, p.t - 0.18);
      const tx = pa.x + (pb.x - pa.x) * tailT;
      const ty = pa.y + (pb.y - pa.y) * tailT;

      ctx.lineWidth = 1.9;
      ctx.strokeStyle = p.warm
        ? `rgba(251, 191, 36, ${(depthAlpha * 0.85).toFixed(3)})`
        : `rgba(186, 230, 253, ${(depthAlpha * 0.85).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(sx, sy);
      ctx.stroke();

      ctx.fillStyle = p.warm ? '#FDE68A' : '#E0F2FE';
      ctx.beginPath();
      ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Dessin des somas neuronaux (points + halos d'activation)
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const p = projected[i];
      const depthFactor = Math.max(0.12, Math.min(1, 0.65 - p.z / (sphereRadius * 1.85)));
      const r = (n.size + n.energy * 2.1) * p.scale;

      if (n.energy > 0.15) {
        ctx.fillStyle = `rgba(56, 189, 248, ${(n.energy * 0.32 * depthFactor).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 3.1, 0, Math.PI * 2);
        ctx.fill();
      }

      const coreAlpha = Math.min(1, depthFactor * 0.78 + n.energy * 0.4);
      ctx.fillStyle = n.layer === 0
        ? `rgba(125, 211, 252, ${coreAlpha.toFixed(3)})`
        : `rgba(56, 189, 248, ${coreAlpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function tick(now) {
    drawFrame(now);
    if (!reducedMotion.matches && !document.hidden) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function start() {
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  }

  function stop() {
    cancelAnimationFrame(rafId);
  }

  const onPointerMove = (e) => {
    if (!width || !height) return;
    const nx = (e.clientX / width - 0.5) * 2;
    const ny = (e.clientY / height - 0.5) * 2;
    targetTiltY = nx * 0.12;
    targetTiltX = 0.18 + ny * 0.22;
  };

  const onVisibility = () => {
    if (document.hidden) stop();
    else start();
  };

  const onThinking = (e) => {
    isExcited = Boolean(e.detail?.active);
    if (isExcited) {
      for (let k = 0; k < 8; k++) spawnPulse();
    }
  };

  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('jarvis:thinking', onThinking);

  resize();
  start();

  return () => {
    stop();
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('jarvis:thinking', onThinking);
  };
}
