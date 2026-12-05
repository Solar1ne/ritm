// Side-view positions in the same 400 × 280 coordinate system as the phase inspector.
export function additionalPoses(base) {
  const standing = base.squat.poses[0];
  const chair = {
    ...standing, shoulder: [164, 116], head: [165, 90], hip: [163, 177],
    knee: [214, 181], ankle: [213, 233], kneeFar: [202, 184], ankleFar: [199, 233],
    elbow: [172, 150], wrist: [198, 172], elbowFar: [162, 151], wristFar: [186, 174],
  };
  const stepStart = {
    ...standing, head: [174, 52], shoulder: [174, 78], hip: [174, 139],
    elbow: [187, 112], wrist: [190, 148], elbowFar: [161, 112], wristFar: [164, 148],
    ankle: [177, 233], ankleFar: [153, 233],
  };
  const restingShins = {
    knee: [251, 232], ankle: [303, 231], heel: [306, 224], toe: [322, 237],
    kneeFar: [240, 233], ankleFar: [292, 233], heelFar: [295, 226], toeFar: [311, 238],
  };
  const quadruped = base['bird-dog'].poses[0];
  const pushup = base['push-up'].poses[0];
  const bridge = base['glute-bridge'].poses;
  const hinge = base['dumbbell-row'].poses[0];
  const press = {
    ...standing, shoulder: [190, 90], hip: [190, 150], head: [188, 64],
    elbow: [219, 109], wrist: [218, 75], elbowFar: [179, 123], wristFar: [177, 156],
  };
  const unilateral = 'Показана одна сторона; затем смените сторону.';

  return {
    'sit-to-stand': {
      name: 'Вставание со стула', prop: 'chair',
      phases: ['Сидя на стуле', 'Перенос веса на стопы', 'Стойка'],
      poses: [
        chair,
        { ...chair, hip: [165, 172], shoulder: [192, 119], head: [204, 95],
          elbow: [221, 133], wrist: [247, 114], elbowFar: [209, 136], wristFar: [234, 118] },
        { ...standing, shoulder: [207, 78], hip: [207, 139], head: [207, 52],
          elbow: [221, 111], wrist: [232, 145], elbowFar: [200, 113], wristFar: [205, 149],
          knee: [217, 186], ankle: chair.ankle, kneeFar: [200, 185], ankleFar: chair.ankleFar },
      ],
    },
    'step-up': {
      name: 'Подъём на ступень', prop: 'step', note: unilateral,
      phases: ['Перед ступенью', 'Вся стопа на ступени', 'Обе ноги наверху'],
      poses: [
        stepStart,
        { ...stepStart, shoulder: [180, 80], hip: [180, 141], head: [182, 54],
          elbow: [200, 108], wrist: [218, 81], knee: [223, 163], ankle: [241, 208] },
        { ...stepStart, shoulder: [235, 53], head: [235, 27], hip: [235, 114],
          elbow: [248, 87], wrist: [250, 123], elbowFar: [224, 87], wristFar: [225, 123],
          knee: [244, 159], ankle: [241, 208], kneeFar: [220, 158], ankleFar: [218, 208] },
      ],
    },
    'goblet-squat': {
      name: 'Приседание с гантелью у груди', weight: true, prop: 'goblet',
      phases: ['Гантель у груди', 'Сгибание коленей и таза'],
      poses: [
        { ...standing, elbow: [196, 113], wrist: [211, 86], elbowFar: [184, 111], wristFar: [205, 84] },
        { ...base.squat.poses[1], elbow: [187, 146], wrist: [200, 117], elbowFar: [176, 143], wristFar: [194, 116] },
      ],
    },
    'single-leg-bridge': {
      name: 'Ягодичный мост на одной ноге', floor: true, note: unilateral,
      phases: ['Одна стопа в опоре', 'Таз поднят'],
      poses: [
        { ...bridge[0], kneeFar: [207, 192], ankleFar: [247, 157], heelFar: [251, 161], toeFar: [261, 148] },
        { ...bridge[1], kneeFar: [205, 165], ankleFar: [245, 130], heelFar: [249, 134], toeFar: [259, 121] },
      ],
    },
    'knee-push-up': {
      name: 'Отжимание с колен', floor: true,
      phases: ['Опора на ладони и колени', 'Опускание корпуса'],
      poses: [
        { ...restingShins, head: [121, 135], shoulder: [142, 152], hip: [202, 196],
          elbow: [134, 193], wrist: [129, 233], elbowFar: [146, 193], wristFar: [141, 233] },
        { ...restingShins, head: [112, 179], shoulder: [137, 189], hip: [199, 212],
          elbow: [164, 219], wrist: [129, 233], elbowFar: [175, 219], wristFar: [141, 233] },
      ],
    },
    'mountain-climber': {
      name: 'Скалолаз', floor: true, note: unilateral,
      phases: ['Упор на прямых руках', 'Колено под корпусом'],
      poses: [pushup, { ...pushup, knee: [166, 198], ankle: [208, 224], heel: [211, 219], toe: [225, 230] }],
    },
    'standing-march': {
      name: 'Марш на месте', note: unilateral, phases: ['Стойка', 'Подъём колена'],
      poses: [
        standing,
        { ...standing, knee: [233, 146], ankle: [228, 195], heel: [220, 199], toe: [244, 200],
          elbow: [178, 111], wrist: [199, 132], elbowFar: [203, 110], wristFar: [225, 89] },
      ],
    },
    'seated-knee-extension': {
      name: 'Разгибание колена сидя', prop: 'chair', note: unilateral,
      phases: ['Сидя, обе стопы на полу', 'Голень поднята'],
      poses: [chair, { ...chair, ankle: [266, 181], heel: [271, 186], toe: [272, 162] }],
    },
    'shoulder-press': {
      name: 'Жим гантели над головой', weight: true, note: unilateral,
      phases: ['Гантель у плеча', 'Рука над плечом'],
      poses: [press, { ...press, elbow: [200, 55], wrist: [199, 21] }],
    },
    'triceps-kickback': {
      name: 'Разгибание руки в наклоне', weight: true, note: unilateral,
      phases: ['Локоть у корпуса', 'Разгибание предплечья'],
      poses: [
        { ...hinge, elbow: [203, 132], wrist: [205, 168] },
        { ...hinge, elbow: [203, 132], wrist: [170, 147] },
      ],
    },
    'cat-cow': {
      name: 'Кошка-корова', floor: true, phases: ['Мягкое разгибание', 'Нейтральная спина', 'Округление спины'],
      poses: [
        { ...quadruped, head: [114, 145], shoulder: [137, 164], hip: [205, 163], spine: [171, 161] },
        { ...quadruped, head: [115, 154], shoulder: [137, 166], hip: [205, 166], spine: [171, 152] },
        { ...quadruped, head: [117, 170], shoulder: [137, 157], hip: [205, 161], spine: [171, 140] },
      ],
    },
    'wall-sit': {
      name: 'Стульчик у стены', prop: 'back-wall', phases: ['Удержание у стены'],
      poses: [{ ...standing, head: [165, 93], shoulder: [165, 117], hip: [165, 177],
        elbow: [199, 119], wrist: [232, 118], elbowFar: [197, 124], wristFar: [228, 125],
        knee: [214, 181], ankle: [215, 233], kneeFar: [202, 185], ankleFar: [201, 233] }],
    },
  };
}
