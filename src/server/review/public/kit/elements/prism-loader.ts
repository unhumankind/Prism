// prism-loader: the Prism mark as a loader. Its three pieces turn around the hole between them like an aperture, opening and closing while something loads;
// under reduced motion, or once --prism-duration-loader is 0ms, it stands still as the mark.
import { Base, setAttribute, shadow } from "./base.js";

// The mark's own geometry, the same as the brand generator's: three congruent triangles around a triangular hole turned by theta and rotated by turn.
const MARK = { theta: 21, gap: 9, lift: 0.55, padding: 0.08, turn: 39 };
// The aperture swings theta from the mark's own angle to its mirror image and back, so the mark it stops at is the shipped one.
const SWING = 60 - 2 * MARK.theta;

type Point = [number, number];
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Point, k: number): Point => [a[0] * k, a[1] * k];
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const norm = (v: Point): Point => { const l = Math.hypot(v[0], v[1]); return [v[0] / l, v[1] / l]; };
const rot = (v: Point, a: number): Point => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
const intersect = (p: Point, d: Point, q: Point, e: Point) => add(p, mul(d, cross(sub(q, p), e) / cross(d, e)));

function inset(triangle: Point[], offsets: number[]) {
  const sign = cross(sub(triangle[1], triangle[0]), sub(triangle[2], triangle[0])) > 0 ? 1 : -1;
  const lines = [0, 1, 2].map((i) => {
    const p = triangle[i], d = norm(sub(triangle[(i + 1) % 3], p));
    return [add(p, mul([-d[1] * sign, d[0] * sign], offsets[i])), d] as [Point, Point];
  });
  return [0, 1, 2].map((i) => intersect(...lines[(i + 2) % 3], ...lines[i]));
}

/** The mark's outline at corner angle `theta`, as one path in a square of `side` pixels. */
export function markPath(side: number, theta = MARK.theta) {
  const turnRad = MARK.turn * Math.PI / 180;
  const V: Point[] = [0, 120, 240].map((a) => rot([100 * Math.sin(a * Math.PI / 180), -100 * Math.cos(a * Math.PI / 180)], turnRad));
  const d = [0, 1, 2].map((i) => rot(norm(sub(V[(i + 1) % 3], V[i])), theta * Math.PI / 180));
  const P = [0, 1, 2].map((i) => intersect(V[i], d[i], V[(i + 1) % 3], d[(i + 1) % 3]));
  const pieces = [0, 1, 2].map((i) => inset([V[i], V[(i + 1) % 3], P[i]], [0, MARK.gap / 2, MARK.gap / 2]));
  // A turned mark is framed by its circumscribed circle, centering its center of mass rather than its bounding box.
  let F: Point[] = V;
  if (MARK.turn) {
    const r = Math.max(...F.map((p) => Math.hypot(...p)));
    F = [[-r, -r], [r, r], [-r, r]];
  }
  const xs = F.map((p) => p[0]), ys = F.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
  const k = side * (1 - 2 * MARK.padding) / Math.max(w, h);
  const ox = side / 2 - (Math.min(...xs) + w / 2) * k;
  const oy = side / 2 - (Math.min(...ys) + h / 2 + (MARK.turn ? 0 : MARK.lift) * h / 6) * k;
  const f = (v: number) => String(+v.toFixed(2));
  return pieces.map((piece) => "M" + piece.map(([x, y]) => `${f(x * k + ox)} ${f(y * k + oy)}`).join("L") + "Z").join("");
}

function duration(element: Element) {
  const value = getComputedStyle(element).getPropertyValue("--prism-duration-loader").trim();
  const number = parseFloat(value);
  if (!Number.isFinite(number)) return 0;
  return value.endsWith("ms") ? number : number * 1000;
}

export class PrismLoader extends Base {
  declare root: any;
  declare mark: any;
  declare frame: any;
  declare side: number;
  static tag = "prism-loader";
  static styles = ["prism-loader.css"];
  static observedAttributes = ["label"];
  static catalog = {
    purpose: "The Prism mark in one color as a loader with the role status: its pieces open and close like an aperture while a page loads, and it stands still as the mark under reduced motion.",
    options: [
      { name: "label", values: ["text"], default: "Loading", description: "What is loading, as the status text for assistive technology." },
      { name: "size", values: ["md", "lg"], default: "md", description: "The mark's size: md is the top bar's mark, lg the mark of a page that is loading." }
    ],
    states: ["default", "large"],
    keyboard: []
  };

  constructor() {
    super();
    this.root = shadow(this, PrismLoader.styles, `<span class="mark" part="mark" aria-hidden="true"></span><span class="label"></span>`);
    this.mark = this.root.querySelector(".mark");
    this.side = 0;
  }

  connectedCallback() {
    setAttribute(this, "role", "status");
    this.attributeChangedCallback();
    const start = performance.now();
    const draw = (now: number) => {
      this.frame = null;
      if (!this.isConnected) return;
      const side = this.mark.getBoundingClientRect().width;
      const period = duration(this);
      // An eased swing out and back, once per period; a still loader draws the mark itself.
      const phase = period > 0 ? ((now - start) % period) / period : 0;
      const theta = MARK.theta + SWING * (1 - Math.cos(2 * Math.PI * phase)) / 2;
      if (side > 0) this.mark.style.setProperty("clip-path", `path("${markPath(side, theta)}")`);
      if (period > 0 || side !== this.side) this.frame = requestAnimationFrame(draw);
      this.side = side;
    };
    this.frame = requestAnimationFrame(draw);
  }

  disconnectedCallback() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  attributeChangedCallback() {
    const label = this.getAttribute("label") || "Loading";
    this.root.querySelector(".label").textContent = label;
    setAttribute(this, "aria-label", label);
  }
}
