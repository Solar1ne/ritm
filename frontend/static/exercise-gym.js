// Coordinates are shared by the interactive diagram and the offline media renderer.
const offset = ([x, y], dx, dy) => [x + dx, y + dy];

export function gymPoses(standing) {
  function pose(body, grip, elbow) {
    return { ...standing, ...body, wrist: grip, wristFar: offset(grip, -13, -3),
      elbow, elbowFar: offset(elbow, -10, -2) };
  }
  const upright = { shoulder: [188, 91], hip: [188, 148], head: [188, 65] };
  const bench = { shoulder: [139, 158], hip: [205, 158], head: [112, 156],
    knee: [246, 176], kneeFar: [231, 179], ankle: [245, 233], ankleFar: [229, 233] };
  const highSeat = { hip: [173, 165], shoulder: [166, 106], head: [163, 81],
    knee: [221, 175], kneeFar: [209, 172], ankle: [218, 233], ankleFar: [207, 233] };
  const lowSeat = { hip: [146, 174], shoulder: [145, 116], head: [144, 90],
    knee: [193, 169], kneeFar: [186, 168], ankle: [239, 209], ankleFar: [229, 207],
    heel: [238, 217], toe: [253, 195], heelFar: [228, 215], toeFar: [243, 193] };
  const pushdown = { shoulder: [180, 83], hip: [169, 142], head: [186, 58],
    knee: [192, 187], kneeFar: [165, 187], ankle: [186, 233], ankleFar: [160, 233] };

  return {
    'barbell-overhead-press': {
      name: 'Армейский жим стоя', phases: ['Гриф у плеч', 'Гриф проходит лицо', 'Гриф над плечами'],
      armBend: 1, poses: [pose(upright, [211, 85], [218, 115]),
        pose({ ...upright, head: [184, 66] }, [210, 54], [224, 90]), pose(upright, [191, 24], [195, 59])],
    },
    'barbell-bench-press': {
      name: 'Жим штанги лёжа', phases: ['Гриф над плечами', 'Гриф у нижней части груди'], armBend: 1,
      poses: [pose(bench, [144, 91], [153, 125]), pose(bench, [165, 142], [169, 176])],
    },
    'barbell-back-squat': {
      name: 'Приседание со штангой на спине', phases: ['Стойка со штангой', 'Нижняя точка приседа'],
      poses: [pose({ ...upright, head: [196, 67] }, [187, 84], [164, 112]),
        pose({ shoulder: [179, 120], head: [192, 99], hip: [151, 166], knee: [201, 181], kneeFar: [183, 184] },
          [178, 113], [153, 137])],
    },
    'barbell-romanian-deadlift': {
      name: 'Румынская тяга со штангой', phases: ['Штанга у бёдер', 'Наклон от таза'],
      poses: [pose({}, [205, 146], [200, 112]),
        pose({ shoulder: [211, 139], hip: [159, 152], head: [235, 133], knee: [191, 186], kneeFar: [174, 189] },
          [203, 206], [207, 174])],
    },
    'lat-pulldown': {
      name: 'Тяга верхнего блока к груди', phases: ['Руки вверху', 'Рукоять у груди'], armBend: 1,
      poses: [pose(highSeat, [191, 44], [185, 77]), pose(highSeat, [190, 120], [159, 140])],
    },
    'seated-cable-row': {
      name: 'Горизонтальная тяга блока сидя', phases: ['Руки вытянуты', 'Рукоять у нижних рёбер'], armBend: 1,
      poses: [pose(lowSeat, [212, 124], [178, 125]), pose(lowSeat, [163, 144], [135, 148])],
    },
    'cable-triceps-pushdown': {
      name: 'Разгибание рук на верхнем блоке', phases: ['Согнутые локти', 'Рукоять у бёдер'],
      poses: [pose(pushdown, [227, 113], [192, 117]), pose(pushdown, [196, 152], [192, 117])],
    },
  };
}

const ink = '#374552', steel = '#71828a', pad = '#314754';
const line = (d, color, width) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const cap = (x, y, w, h, color) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.5" fill="${color}"/>`;
const pin = (x, y) => `<circle cx="${x}" cy="${y}" r="5" fill="${ink}"/><circle cx="${x}" cy="${y}" r="2" fill="#b9c9cd"/>`;
const barbellIDs = new Set(['barbell-overhead-press', 'barbell-bench-press', 'barbell-back-squat', 'barbell-romanian-deadlift']);
const cables = {
  'lat-pulldown': { pulley: [184, 20], rest: 21, grip: 26 },
  'seated-cable-row': { pulley: [293, 173], rest: 99, grip: 10 },
  'cable-triceps-pushdown': { pulley: [240, 33], rest: 82, grip: 15 },
};

// Framing stays fixed for a complete rep, including the fixed apparatus and moving sleeves.
export function apparatusBounds(id) {
  if (Object.hasOwn(cables, id)) return [[95, 14], [329, 238]];
  if (id === 'barbell-bench-press') return [[86, 73], [270, 238]];
  if (barbellIDs.has(id)) return [[113, 24], [258, 238]];
  return [];
}

function barbell(pose) {
  const [x, y] = pose.wrist;
  // Both grip points lie on the same shaft in this oblique side projection.
  const plate = (cx, dark) => `<ellipse cx="${cx}" cy="0" rx="4.6" ry="12.5" fill="${dark}" stroke="${ink}" stroke-width="1.1"/><ellipse cx="${cx}" cy="0" rx="1.9" ry="8.5" fill="none" stroke="#90a0a9" stroke-width=".9"/>`;
  return `<g data-apparatus="barbell" transform="translate(${x} ${y}) rotate(13)">${line('M-51 0H38', steel, 3.6)}${plate(-37, '#566672')}${plate(-33, '#667a84')}${plate(25, '#445563')}${plate(29, '#566976')}${line('M-49 0h8M32 0h5', '#a8b8bf', 2)}</g>`;
}

function cableStation(id, spec, pose) {
  const [px, py] = spec.pulley;
  const [x, y] = offset(pose.wrist, -6.5, -1.5);
  const lift = Math.max(0, Math.hypot(x - px, y - py) - spec.rest) * .32;
  const plates = Array.from({ length: 5 }, (_, i) => cap(299, 181 - lift + i * 6, 20, 4.7, i === 1 ? '#607d8b' : '#52636f')).join('');
  const base = line('M277 237H327M286 236V23H322V236M299 29V225M318 29V225', steel, 3.5) + plates;
  const route = id === 'seated-cable-row' ? 'M293 173V28H310V177' : `M${px} ${py}H309V30`;
  const cable = line(route, steel, 3) + line(`M309 32V${181 - lift} M${px} ${py}L${x} ${y}`, ink, 1.8) + pin(px, py);
  let support = '';
  if (id === 'lat-pulldown') {
    support = line('M169 183V236H212M213 183V236M199 170V156', steel, 4) + cap(146, 177, 52, 7, pad) + cap(192, 155, 25, 8, pad);
  } else if (id === 'seated-cable-row') {
    support = line('M119 193V236M165 193V236M230 221H259M238 217L253 194M228 215L243 192', steel, 5) + cap(107, 187, 65, 8, pad);
  }
  const grip = line(`M${-spec.grip} 1L0 0L${spec.grip} 1`, ink, 4);
  return { back: `<g data-apparatus="cable">${base}${cable}${support}</g>`,
    front: `<g transform="translate(${x} ${y}) rotate(13)">${grip}</g>` };
}

export function gymApparatus(id, pose) {
  if (Object.hasOwn(cables, id)) return cableStation(id, cables[id], pose);
  if (!barbellIDs.has(id)) return { back: '', front: '' };
  let back = '';
  if (id === 'barbell-bench-press') {
    back = line('M104 237H130M116 236V79h7M120 179v55M204 179v55M193 236h24', steel, 4.5) + cap(88, 172, 132, 8, pad);
  } else if (id === 'barbell-back-squat') {
    back = line('M111 236H149M123 235V63M123 94h13v-5M123 163h26', steel, 4.5);
  }
  return { back, front: barbell(pose) };
}
