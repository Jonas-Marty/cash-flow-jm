/**
 * A burst of confetti over the whole page. It draws on a canvas of its own and
 * cleans up after itself, so it outlives the page change that often follows it.
 * With reduced motion a check mark appears instead.
 */
const COLORS = ["#f59e0b", "#10b981", "#3b82f6", "#ec4899", "#8b5cf6", "#facc15"];

export function celebrate(size: "small" | "big") {
  if (typeof window === "undefined") return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return showCheck();

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.dataset.celebrate = size;
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:70";
  const w = window.innerWidth;
  const h = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.scale(dpr, dpr);
  document.body.appendChild(canvas);

  const big = size === "big";
  const pieces = Array.from({ length: big ? 180 : 60 }, (_, i) => {
    // Small: one burst from the middle. Big: one from each lower corner.
    const left = i % 2 === 0;
    const angle = big
      ? -Math.PI / 2 + (left ? 1 : -1) * (0.15 + Math.random() * 0.7)
      : -Math.PI / 2 + (Math.random() - 0.5) * 2;
    const speed = (big ? 700 + Math.random() * 700 : 300 + Math.random() * 350) * (h / 900 + 0.3);
    return {
      x: big ? (left ? 0 : w) : w / 2,
      y: big ? h : h * 0.45,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 6 + Math.random() * 6,
      spin: (Math.random() - 0.5) * 12,
      color: COLORS[i % COLORS.length]!,
    };
  });

  const life = big ? 3200 : 1600;
  const start = performance.now();
  let last = start;
  const frame = (now: number) => {
    const age = now - start;
    if (age >= life) return canvas.remove();
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = Math.min(1, (life - age) / 500);
    for (const p of pieces) {
      p.vy += 900 * dt;
      p.vx *= 1 - 0.9 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((p.spin * age) / 1000);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function showCheck() {
  const el = document.createElement("div");
  el.dataset.celebrate = "check";
  el.setAttribute("aria-hidden", "true");
  el.textContent = "✓";
  el.className =
    "pointer-events-none fixed left-1/2 top-1/3 z-[70] flex h-16 w-16 -translate-x-1/2 items-center justify-center rounded-full bg-success text-3xl font-bold text-success-foreground";
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 1200);
}
