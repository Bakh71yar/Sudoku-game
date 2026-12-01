export const DIFFICULTIES = {
  easy: {
    title: "Легкий",
    remove: 38,
    target: "5-8 минут",
    description:
      "Больше открытых цифр, спокойный старт и меньше риска застрять.",
  },
  medium: {
    title: "Средний",
    remove: 46,
    target: "8-12 минут",
    description:
      "Баланс скорости и логики, хороший режим для ежедневной тренировки.",
  },
  hard: {
    title: "Сложный",
    remove: 52,
    target: "12-18 минут",
    description: "Меньше подсказок на поле, больше пользы от заметок и Coach.",
  },
  expert: {
    title: "Эксперт",
    remove: 55,
    target: "18-25 минут",
    description:
      "Pro-режим для сильных игроков: больше пустых клеток и выше ценность notes.",
    pro: true,
  },
  master: {
    title: "Мастер",
    remove: 57,
    target: "25+ минут",
    description:
      "Максимальная Pro-дорожка для глубокого фокуса, терпения и AI-разбора.",
    pro: true,
  },
};

function seededRandom(seed) {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return function next() {
    hash += hash << 13;
    hash ^= hash >>> 7;
    hash += hash << 3;
    hash ^= hash >>> 17;
    hash += hash << 5;
    return (hash >>> 0) / 4294967296;
  };
}

function shuffleWithSeed(items, seed) {
  const values = [...items];
  const random = seededRandom(seed);
  for (let i = values.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

function buildSolvedGrid(seed) {
  const random = seededRandom(seed);
  const pattern = (row, col) => (row * 3 + Math.floor(row / 3) + col) % 9;
  const rows = shuffleWithSeed([0, 1, 2], `${seed}:bands`).flatMap((band) => {
    return shuffleWithSeed([0, 1, 2], `${seed}:row:${band}`).map(
      (row) => band * 3 + row,
    );
  });
  const cols = shuffleWithSeed([0, 1, 2], `${seed}:stacks`).flatMap((stack) => {
    return shuffleWithSeed([0, 1, 2], `${seed}:col:${stack}`).map(
      (col) => stack * 3 + col,
    );
  });
  const nums = shuffleWithSeed([1, 2, 3, 4, 5, 6, 7, 8, 9], `${seed}:nums`);
  if (random() > 0.5) rows.reverse();
  if (random() > 0.5) cols.reverse();
  return rows
    .flatMap((row) => cols.map((col) => String(nums[pattern(row, col)])))
    .join("");
}


const ALL_DIGITS = 0b1111111110;

function rowAt(index) {
  return Math.floor(index / 9);
}

function boxAt(index) {
  return Math.floor(rowAt(index) / 3) * 3 + Math.floor((index % 9) / 3);
}

function bitCount(mask) {
  let count = 0;
  for (; mask; mask &= mask - 1) count += 1;
  return count;
}

// Minimum-remaining-values search. Stop as soon as another solution is found.
export function countSolutions(grid, limit = 2) {
  if (typeof grid !== "string" || !/^[0-9]{81}$/.test(grid)) return 0;
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid solution limit");
  const rows = new Array(9).fill(0);
  const cols = new Array(9).fill(0);
  const boxes = new Array(9).fill(0);
  const empty = [];

  for (let index = 0; index < grid.length; index += 1) {
    const digit = Number(grid[index]);
    if (!digit) {
      empty.push(index);
      continue;
    }
    const row = rowAt(index);
    const col = index % 9;
    const box = boxAt(index);
    const bit = 1 << digit;
    if (bit & (rows[row] | cols[col] | boxes[box])) return 0;
    rows[row] |= bit;
    cols[col] |= bit;
    boxes[box] |= bit;
  }

  let count = 0;

  function search(depth) {
    if (depth === empty.length) {
      count += 1;
      return;
    }

    let next = depth;
    let available = 0;
    let minimum = 10;
    for (let position = depth; position < empty.length; position += 1) {
      const index = empty[position];
      const candidates = ALL_DIGITS & ~(rows[rowAt(index)] | cols[index % 9] | boxes[boxAt(index)]);
      const size = bitCount(candidates);
      if (!size) return;
      if (size >= minimum) continue;
      next = position;
      available = candidates;
      minimum = size;
      if (size === 1) break;
    }

    [empty[depth], empty[next]] = [empty[next], empty[depth]];
    const index = empty[depth];
    const row = rowAt(index);
    const col = index % 9;
    const box = boxAt(index);
    while (available && count < limit) {
      const bit = available & -available;
      available ^= bit;
      rows[row] |= bit;
      cols[col] |= bit;
      boxes[box] |= bit;
      search(depth + 1);
      rows[row] ^= bit;
      cols[col] ^= bit;
      boxes[box] ^= bit;
    }
    [empty[depth], empty[next]] = [empty[next], empty[depth]];
  }

  search(0);
  return count;
}

function removeClues(solution, seed, target) {
  const cells = [...solution];
  const positions = shuffleWithSeed(Array.from({ length: 81 }, (_, index) => index), seed);
  let removed = 0;
  for (const index of positions) {
    cells[index] = "0";
    if (countSolutions(cells.join("")) === 1) removed += 1;
    else cells[index] = solution[index];
    if (removed === target) break;
  }
  return { puzzle: cells.join(""), removed };
}

export function createPuzzle(level, index, date) {
  if (!Object.hasOwn(DIFFICULTIES, level)) throw new RangeError("Unknown difficulty");
  const meta = DIFFICULTIES[level];
  const seed = date ? `daily:${date}` : `${level}:${index}`;
  const solution = buildSolvedGrid(seed);
  let best = removeClues(solution, `${seed}:holes`, meta.remove);
  for (let retry = 1; best.removed < meta.remove && retry <= 32; retry += 1) {
    const candidate = removeClues(solution, `${seed}:holes:${retry}`, meta.remove);
    if (candidate.removed > best.removed) best = candidate;
  }
  return {
    id: date ? `${seed}:v2` : `${level}-${index}`,
    date,
    level,
    index,
    title: date ? "Daily Challenge" : `${meta.title} #${index}`,
    puzzle: best.puzzle,
    solution,
    description: meta.description,
  };
}

export function dailyPuzzle(date = new Date().toISOString().slice(0, 10)) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new RangeError("Expected a UTC date in YYYY-MM-DD format");
  }
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new RangeError("Invalid calendar date");
  }
  return createPuzzle("medium", 0, date);
}
