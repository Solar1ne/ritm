// Offline artwork pipeline. The application serves the exported media directly.
// Requires Node, rsvg-convert, cwebp and ffmpeg (with libx264, palettegen and paletteuse).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXERCISES } from '../frontend/static/exercises-data.js';
import { exercisePose } from '../frontend/static/exercise-demo.js';
import { apparatusBounds, gymApparatus } from '../frontend/static/exercise-gym.js';

const output = fileURLToPath(new URL('../frontend/static/exercise-media/', import.meta.url));
const width = 640, height = 384, fps = 24, frames = 5 * fps;
const floorWork = new Set(['push-up', 'plank', 'bird-dog', 'dead-bug', 'glute-bridge', 'single-leg-bridge', 'cat-cow', 'knee-push-up', 'mountain-climber']);
const faceDown = new Set(['push-up', 'plank', 'bird-dog', 'knee-push-up', 'mountain-climber', 'cat-cow']);
const againstWall = new Set(['calf-raise', 'wall-push-up']);
const withWeight = new Set(['dumbbell-row', 'biceps-curl', 'triceps-kickback', 'shoulder-press', 'goblet-squat']);
const round = n => Number(n.toFixed(3));
const lerp = (a, b, t) => a.map((n, i) => n + (b[i] - n) * t);
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const point = a => a.map(round).join(' ');
const shift = (p, x, y) => [p[0] + x, p[1] + y];
const path = (d, color, extra = '') => `<path d="${d}" fill="${color}" ${extra}/>`;
const line = (d, color, weight) => path(d, 'none', `stroke="${color}" stroke-width="${weight}" stroke-linejoin="round" stroke-linecap="round"`);
const oval = (x, y, rx, ry, c) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${c}"/>`;

// Local +y follows the bone, while +x determines which side of the wearer is visible.
function along(a, b, content, sign = 1) {
  const length = distance(a, b);
  const dx = (b[0] - a[0]) / length, dy = (b[1] - a[1]) / length;
  return `<g transform="matrix(${point([sign * dy, -sign * dx, dx, dy, ...a])})">${content(length)}</g>`;
}
const skin = { near: '#bc805c', far: '#96644e' };
const pants = { near: '#ac5f49', far: '#854c40' };
const shirt = { near: '#386759', far: '#2a5047' };

function limb(a, b, start, mid, end, color) {
  return along(a, b, length => {
    const l = round(length);
    return path(`M${-start} 0 Q${-start} ${-start * .9} 0 ${-start} Q${start} ${-start * .9} ${start} 0
      Q${mid * 1.2} ${round(l * .33)} ${end} ${l}
      Q${end * .82} ${l + end} 0 ${l + end} Q${-end} ${l + end} ${-end} ${l}
      C${-end} ${round(l * .74)} ${-mid * 1.3} ${round(l * .42)} ${-start} 0Z`, color);
  });
}

function shoe(heel, toe, ankle, far) {
  const sign = (toe[0] - heel[0]) * (ankle[1] - heel[1]) - (toe[1] - heel[1]) * (ankle[0] - heel[0]) < 0 ? 1 : -1;
  return along(heel, toe, l => {
    const upper = far ? '#b7af97' : '#ebe2c7', trim = far ? '#685c4d' : '#534d44';
    return path(`M1 -1 Q4 -3 8 0 L9 ${l * .22} Q5.5 ${l * .39} 4.7 ${l * .63} L3.7 ${l * .92} Q3.5 ${l + 4} 0 ${l + 4} L-1 ${l + 2} L-1 0Z`, upper, `stroke="${trim}" stroke-width=".8"`) +
      line(`M5 ${l * .42} L2 ${l * .54} M4.8 ${l * .53} L2 ${l * .65}`, far ? '#908b77' : '#af7856', 1.3) +
      line(`M-.6 .3 L-.6 ${l * .89} Q-.5 ${l + 1.5} 1 ${l + 2.6}`, trim, 1.3);
  }, sign);
}

function leg(p, far) {
  const side = far ? 'Far' : '', tone = far ? 'far' : 'near';
  const hip = p.hip, knee = p['knee' + side], ankle = p['ankle' + side];
  const heel = p['heel' + side], toe = p['toe' + side];
  const hem = lerp(hip, knee, .64);
  const collar = lerp(lerp(heel, toe, .18), ankle, .55);
  return limb(knee, ankle, 5.9, 6.5, 3.8, skin[tone]) +
    limb(hip, knee, 11.1, 9, 5.9, skin[tone]) +
    limb(hip, hem, 13.1, 10.3, 8.4, pants[tone]) +
    along(hip, hem, l => line(`M-6.8 ${l - .4} Q0 ${l + 2.9} 7.2 ${l - .1}`, far ? '#78463b' : '#c88064', 1)) +
    limb(lerp(knee, ankle, .81), ankle, 4.35, 4, 3.7, far ? '#aca997' : '#d4d2bc') +
    limb(ankle, collar, 3.45, 3.8, 3.8, far ? '#b7af97' : '#e2dac1') +
    shoe(heel, toe, ankle, far);
}

function body(p, id, breath) {
  if (id === 'cat-cow') {
    // Shoulder and pelvis remain supported. The dorsal silhouette passes through
    // the actual spine landmark, including in the line-and-rings stills.
    const [sx, sy] = p.shoulder, [hx, hy] = p.hip, [mx, my] = p.spine;
    const midTorso = (sy + hy) / 2;
    const belly = midTorso + 15 + (my - midTorso + 12) * .25;
    return path(`M${sx - 3} ${sy - 8}
      C${sx + 8} ${sy - 11} ${mx - 13} ${my} ${mx} ${my}
      S${hx - 9} ${hy - 11} ${hx + 1} ${hy - 10}
      Q${hx + 13} ${hy - 4} ${hx + 7} ${hy + 13}
      C${hx - 8} ${hy + 13} ${mx + 13} ${belly} ${mx} ${belly}
      S${sx + 10} ${sy + 16} ${sx - 1} ${sy + 12}
      Q${sx - 14} ${sy + 8} ${sx - 3} ${sy - 8}Z`, shirt.near) +
      path(`M${hx - 9} ${hy - 10} Q${hx + 2} ${hy - 14} ${hx + 10} ${hy - 5}
        Q${hx + 17} ${hy + 6} ${hx + 6} ${hy + 14} Q${hx} ${hy + 17} ${hx - 10} ${hy + 13}Z`, pants.near) +
      line(`M${hx - 8} ${hy - 8} Q${hx - 11} ${hy + 1} ${hx - 9} ${hy + 11}`, '#d19372', 1.3);
  }
  const shoulder = p.shoulder, hip = p.hip, sign = faceDown.has(id) ? -1 : 1;
  return along(shoulder, hip, l => {
    const chest = 17 + breath;
    return path(`M-11 -4 Q-7 -10 0 -8 Q9 -8 12 -1 Q${chest + 2} 8 ${chest} 19
      C15 ${l * .55} 11 ${l * .68} 14 ${l - 3} Q8 ${l + 7} -5 ${l + 7} Q-15 ${l + 5} -15 ${l - 3}
      C-9 ${l * .64} -12 ${l * .5} -14 ${l * .25} Q-15 0 -11 -4Z`, shirt.near) +
      path(`M-12 6 Q-10 22 -6 ${l * .53} Q-4 ${l * .74} -8 ${l - 3} L-14 ${l - 3} Q-10 ${l * .68} -13 ${l * .36}Z`, '#315c50') +
      path(`M-14 ${l - 6} Q-1 ${l - 4} 13.5 ${l - 8} L15 ${l + 1} Q11 ${l + 14} -3 ${l + 14} Q-14 ${l + 13} -15 ${l + 2}Z`, pants.near) +
      line(`M-13 ${l - 5} Q0 ${l - 3} 13 ${l - 7}`, '#d19372', 1.25) +
      line(`M-8 ${l - 13} Q1 ${l - 12} 12 ${l - 16}`, '#70907b', .7) +
      line('M-5 -5 Q1 1 8 -4', '#95aa88', 1.8);
  }, sign);
}
function head(p, id) {
  const sign = faceDown.has(id) ? -1 : 1;
  return limb(lerp(p.head, p.shoulder, .30), p.shoulder, 5, 5.2, 6, skin.far) +
    along(p.head, p.shoulder, () =>
      oval(-11, -6, 6.2, 6.9, '#4c3b33') +
      path('M-10 -5 Q-9 -15 1 -15 Q9 -15 11 -7 L11 -3 Q11 0 14 3 Q15 5 11.4 5.5 L11 9 Q10.5 13 7 13 L2 13 Q-4 12 -7 5 Q-11 3 -10 -5Z', skin.near) +
      path('M-11 -3 Q-13 -13 -5 -16 Q6 -20 11 -11 Q12 -9 10 -7 Q5 -8 2 -10 Q1 -4 -4 -2 L-5 4 Q-7 6 -9 1Z', '#48372e') +
      path('M-10 -9 Q-5 -13 0 -14 M-12 -5 Q-8 -8 -5 -9', 'none', 'stroke="#705748" stroke-width=".85" stroke-linecap="round"') +
      oval(-3, 1, 2.6, 3.4, '#c9906b') +
      line('M7.8 -3.1 Q9 -3.7 10 -3.1', '#503e34', 1.1) +
      oval(9.3, -1.35, .65, .75, '#45392e') +
      line('M9.2 7.6 L11 7.5', '#905d46', .65)
    , sign);
}
function hand(elbow, wrist, id, far) {
  const color = skin[far ? 'far' : 'near'];
  if (againstWall.has(id)) {
    return along(shift(wrist, 3, 3), shift(wrist, 3, -8), () => path('M-3.5 .5 Q-3.8 -4 0 -4 Q2 -4 2.4 -1 L2 12 Q.5 15 -.9 12 L-3.5 3Z', color));
  }
  if (floorWork.has(id) && wrist[1] >= 226 && id !== 'dead-bug') {
    const dir = ['glute-bridge', 'single-leg-bridge'].includes(id) ? 1 : -1;
    return path(`M${point(shift(wrist, -dir * 3, -3))} q${dir * 3} -2 ${dir * 6} 2 l${dir * 8} 2 q${dir * 2.5} 1.5 ${dir} 3 l${-dir * 12} .2 q${-dir * 4} -.5 ${-dir * 3} -4Z`, color);
  }
  return along(elbow, wrist, l => path(`M-3 ${l - 2} Q0 ${l - 4} 3 ${l - 1} L4.5 ${l + 3} Q5 ${l + 5} 3.3 ${l + 4.6} Q4 ${l + 10} 1 ${l + 10.5} Q-2 ${l + 10.7} -3 ${l + 7} L-4 ${l + 3}Z`, color));
}
function dumbbell(p, angle = -13) {
  const plate = path('M-3 -6 L.5 -8 L4 -6 V6 L.5 8 L-3 6Z', '#36433f') +
    line('M0 -5V5', '#76817a', .8);
  const plates = [-12, 11].map(x => `<g transform="translate(${x} 0)">${plate}</g>`).join('');
  const handle = line('M-13 0H12', '#6e7974', 3.7);
  return `<g transform="translate(${point(p)}) rotate(${angle})">${handle}${plates}</g>`;
}
function arm(p, id, far) {
  const side = far ? 'Far' : '', tone = far ? 'far' : 'near';
  const shoulder = p.shoulder, elbow = p['elbow' + side], wrist = p['wrist' + side];
  const hem = lerp(shoulder, elbow, .35);
  const weight = !far && withWeight.has(id) ? dumbbell(shift(wrist, 0, id === 'goblet-squat' ? 6 : 3.8), id === 'goblet-squat' ? 90 : -13) : '';
  return limb(shoulder, elbow, 7.5, 6.3, 4.7, skin[tone]) +
    limb(elbow, wrist, 4.8, 4.3, 3.15, skin[tone]) +
    limb(shoulder, hem, 8.2, 7.9, 6.8, shirt[tone]) +
    along(shoulder, hem, l => line(`M-6 ${l + .7} Q0 ${l + 2.8} 6 ${l + .7}`, far ? '#4d7265' : '#729381', 1.05)) +
    weight + hand(elbow, wrist, id, far);
}

// Fit the entire movement, including its endpoints, into one stable camera.
function camera(id) {
  const points = Array.from({ length: 31 }, (_, i) => Object.values(exercisePose(id, i / 30))).flat();
  points.push(...apparatusBounds(id));
  if (['sit-to-stand', 'seated-knee-extension'].includes(id)) points.push([106, 188], [190, 188]);
  if (id === 'step-up') points.push([202, 213], [299, 213]);
  const left = Math.min(...points.map(p => p[0])) - 18;
  const right = Math.max(...points.map(p => p[0])) + 19;
  const top = Math.min(...points.map(p => p[1])) - 20;
  const bottom = 246;
  const scale = Math.min(width * .82 / (right - left), height * .84 / (bottom - top));
  return {
    scale,
    x: width / 2 - (left + right) * scale / 2,
    y: height * .515 - (top + bottom) * scale / 2,
  };
}
// A contact patch follows only a planted foot or hand. Liftoff removes the
// patch under that limb, while the mat keeps its own stationary shadow.
function groundShadow(p, id) {
  const mat = floorWork.has(id);
  const contacts = [];
  for (const suffix of ['', 'Far']) {
    const toe = p['toe' + suffix], heel = p['heel' + suffix];
    if (toe[1] >= 234) {
      const planted = heel[1] >= 233;
      contacts.push({ x: planted ? (heel[0] + toe[0]) / 2 : toe[0], radius: planted ? 15 : 5 });
    }
    if (mat) {
      const knee = p['knee' + suffix], wrist = p['wrist' + suffix];
      if (knee[1] >= 229) contacts.push({ x: knee[0], radius: 10 });
      if (wrist[1] >= 228) contacts.push({ x: wrist[0], radius: 9 });
    }
  }
  if (mat && p.shoulder[1] >= 223) contacts.push({ x: p.head[0], radius: 12 });
  if (!contacts.length) return '';
  const left = Math.min(...contacts.map(contact => contact.x - contact.radius));
  const right = Math.max(...contacts.map(contact => contact.x + contact.radius));
  const soft = mat ? '' : oval((left + right) / 2, 239.5, (right - left) / 2 + 22, 2.2, '#d2cdb8');
  return soft + contacts.map(({ x, radius }) =>
    oval(x, 239, radius, 1.1, mat ? '#81907f' : '#b8b39f')).join('');
}

function equipment(id) {
  if (['sit-to-stand', 'seated-knee-extension'].includes(id)) {
    return line('M111 138L116 237M182 190L187 237M113 196L181 196', '#606b60', 4) +
      path('M106 137Q106 132 111 132H115L120 183H112Z', '#879a87') +
      path('M110 189Q110 185 115 185H185Q190 185 191 191L188 194H114Z', '#849783') +
      line('M114 191H187', '#677c6a', 1.15);
  }
  if (id === 'step-up') {
    return path('M207 213H295L300 216V239H207Z', '#bda481') +
      path('M207 213H295L299 216H207Z', '#e1c8a4') + line('M207 214H295', '#796f56', 1);
  }
  if (id === 'wall-sit') return path('M140 20H149V239H140Z', '#c4bda8') + line('M149 20V239', '#958f79', 1.4);
  return '';
}

// Different supports can be highlighted together without implying that the
// viewer should try to align unrelated limbs along an imaginary diagonal.
const anatomicalTraces = new Set([
  'heel,toe', 'toe,heel', 'shoulder,elbow', 'elbow,shoulder', 'elbow,wrist',
  'hip,knee', 'knee,ankle', 'shoulder,hip', 'shoulder,wrist',
  'shoulder,hip,knee', 'shoulder,hip,ankle', 'hip,knee,ankle',
]);
function markAlignment(joints) {
  const supports = joints.filter(key => !['hip', 'shoulder'].includes(key));
  const far = supports.filter(key => key.endsWith('Far'));
  if (far.length && far.length !== supports.length) return false;
  return anatomicalTraces.has(joints.map(key => key.replace(/Far$/, '')).join(','));
}

// Crop the same vector scene around the highlighted supports. A spread-out
// pair gets more context so both landmarks stay within the close-up.
function detailViewport(targets) {
  const xs = targets.map(p => p[0]), ys = targets.map(p => p[1]);
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  const zoom = Math.max(1, Math.min(2.35, width / (right - left + 126), height / (bottom - top + 102)));
  const w = width / zoom, h = height / zoom;
  const x = Math.max(0, Math.min(width - w, (left + right - w) / 2));
  const y = Math.max(0, Math.min(height - h, (top + bottom - h) / 2));
  return [x, y, w, h].map(round).join(' ');
}

function frame(id, progress, breathe, shot, joints = [], detail = false) {
  const p = exercisePose(id, progress);
  const apparatus = gymApparatus(id, p);
  const { scale, x, y } = shot;
  const floor = round(y + 238 * scale);
  const bg = path(`M0 0H640V384H0Z`, 'url(#room)') +
    path('M0 0H212L83 314H0Z', '#f5f2e8', 'opacity=".58"') +
    path('M229 0H264L127 321H94Z', '#fbf8ee', 'opacity=".46"') +
    path(`M0 ${floor - 11} Q250 ${floor - 16} 640 ${floor - 9} V384H0Z`, 'url(#floor)');
  const groundProps = floorWork.has(id) ?
    oval(191, 245, 164, 1.7, '#cac8b3') + path('M33 238H349L356 243Q357 245 352 245H30Q27 245 28 243Z', '#a5ada0') +
    line('M33 242.7H350', '#707e71', 1) : '';
  const wall = againstWall.has(id) ?
    path('M296 10H302V239H296Z', '#d1cbb8') + line('M295 10V239', '#a09c89', 1.3) : '';
  const breather = ['plank', 'wall-sit'].includes(id) ? breathe * 1.9 : 0;
  const character = leg(p, true) + arm(p, id, true) + leg(p, false) + body(p, id, breather) + head(p, id) + arm(p, id, false);
  const targets = joints.map(key => {
    if (!p[key]) throw new Error(`Unknown landmark ${id}: ${key}`);
    return p[key].map((n, axis) => round((axis ? y : x) + scale * n));
  });
  const connector = !markAlignment(joints) ? '' : `<polyline points="${targets.map(point).join(' ')}"
    fill="none" stroke="#fff9e8" stroke-width="4.5" stroke-linejoin="round"/>
    <polyline points="${targets.map(point).join(' ')}" fill="none" stroke="#875036" stroke-width="2" stroke-dasharray="5 4"/>`;
  const markers = targets.map(([cx, cy]) => `<g fill="none"><circle cx="${cx}" cy="${cy}" r="8" stroke="#fffdf5" stroke-width="4.6"/>
    <circle cx="${cx}" cy="${cy}" r="8" stroke="#895032" stroke-width="2"/></g>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="384" viewBox="${detail ? detailViewport(targets) : '0 0 640 384'}"><defs>
    <linearGradient id="room" x2=".85" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#f4f1e7"/><stop offset="1" stop-color="#e6e4d6"/></linearGradient>
    <linearGradient id="floor" x2="0" y2="1"><stop stop-color="#e1ddca"/><stop offset="1" stop-color="#ece8d9"/></linearGradient>
    </defs>${bg}<g transform="translate(${point([x, y])}) scale(${round(scale)})">${groundProps}${groundShadow(p, id)}${wall}${equipment(id)}${apparatus.back}${character}${apparatus.front}</g>${connector}${markers}</svg>`;
}

function render(exercise, focusOnly) {
  const { id, checkpoints } = exercise;
  const temp = mkdtempSync(join(output, '.render-'));
  try {
    const shot = camera(id);
    const publish = [];
    for (const [index, checkpoint] of checkpoints.entries()) {
      for (const detail of [false, true]) {
        const name = `${id}-focus-${index + 1}${detail ? '-detail' : ''}.webp`;
        const png = join(temp, 'annotated.png');
        const svg = frame(id, checkpoint.progress, 0, shot, checkpoint.joints, detail);
        execFileSync('rsvg-convert', ['-o', png], { input: svg });
        execFileSync('cwebp', ['-quiet', '-q', '90', png, '-o', join(temp, name)]);
        publish.push(name);
      }
    }
    if (!focusOnly) renderLoop(id, temp, shot, publish);
    for (const name of publish) renameSync(join(temp, name), join(output, name));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function renderLoop(id, temp, shot, publish) {
  const input = ['-framerate', String(fps), '-i', join(temp, 'frame%03d.png')];
  const frameFile = index => join(temp, `frame${String(index).padStart(3, '0')}.png`);
  const asset = extension => join(temp, id + '.' + extension);
  for (let i = 0; i < frames; i++) {
    const time = i / frames;
    const outAndBack = 1 - Math.abs(time * 2 - 1);
    // Hold each endpoint briefly so the point of support can be seen.
    const progress = Math.min(1, Math.max(0, (outAndBack - .08) / .78));
    const breath = (1 - Math.cos(time * 2 * Math.PI)) / 2;
    execFileSync('rsvg-convert', ['-o', frameFile(i)], { input: frame(id, progress, breath, shot) });
  }
  const encode = args => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...input, ...args]);
  encode([
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', '-an', asset('mp4'),
  ]);
  const palette = [
    'fps=12,split[colors][frames]',
    '[colors]palettegen=max_colors=160:stats_mode=full[palette]',
    '[frames][palette]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
  ].join(';');
  encode(['-filter_complex', palette, '-loop', '0', asset('gif')]);
  execFileSync('cwebp', ['-quiet', '-q', '86', frameFile(frames / 2), '-o', asset('webp')]);
  for (const extension of ['gif', 'mp4', 'webp']) publish.push(id + '.' + extension);
}

const args = process.argv.slice(2);
const focusOnly = args.includes('--focus-only');
const ids = args.filter(arg => arg !== '--focus-only');
const selected = ids.length ? ids.map(id => {
  const exercise = EXERCISES.find(item => item.id === id);
  if (!exercise) throw new Error(`Unknown exercise ID: ${id}`);
  return exercise;
}) : EXERCISES;
mkdirSync(output, { recursive: true });
for (const exercise of selected) {
  render(exercise, focusOnly);
  console.log(exercise.id);
}
