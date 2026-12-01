import assert from "node:assert/strict";
import { test } from "node:test";
import { countSolutions, createPuzzle, dailyPuzzle, DIFFICULTIES } from "../public/js/sudoku.js";

const SOLUTION = "534678912672195348198342567859761423426853791713924856961537284287419635345286179";
const UNSOLVABLE = "123456780000000009" + "0".repeat(63);

function assertValidPuzzle({ puzzle, solution }) {
  assert.match(puzzle, /^[0-9]{81}$/);
  assert.match(solution, /^[1-9]{81}$/);
  assert.equal(countSolutions(solution), 1);
  assert.equal(countSolutions(puzzle), 1);
  for (let cell = 0; cell < 81; cell += 1) {
    if (puzzle[cell] !== "0") assert.equal(puzzle[cell], solution[cell]);
  }
}

test("solver distinguishes invalid, impossible, unique and ambiguous grids", () => {
  assert.equal(countSolutions(""), 0);
  assert.equal(countSolutions("11" + "0".repeat(79)), 0);
  assert.equal(countSolutions(UNSOLVABLE), 0);
  assert.equal(countSolutions(SOLUTION), 1);
  assert.equal(countSolutions("0" + SOLUTION.slice(1)), 1);
  assert.equal(countSolutions("0".repeat(81)), 2);
  assert.equal(countSolutions("0".repeat(81), 1), 1);
});

test("all 250 numbered puzzles are unique within their tier and meet their clue targets", () => {
  let previousClues = 81;
  for (const [level, { remove }] of Object.entries(DIFFICULTIES)) {
    const seen = new Set();
    for (let index = 1; index <= 50; index += 1) {
      const puzzle = createPuzzle(level, index);
      assertValidPuzzle(puzzle);
      assert.equal(puzzle.id, `${level}-${index}`);
      assert.equal(puzzle.puzzle.replaceAll("0", "").length, 81 - remove);
      seen.add(puzzle.puzzle);
    }
    assert.equal(seen.size, 50);
    assert.ok(81 - remove < previousClues);
    previousClues = 81 - remove;
  }
});

test("daily puzzles use a stable versioned UTC date and reproducible seeded grids", () => {
  const date = "2024-02-29";
  const puzzle = dailyPuzzle(date);
  assertValidPuzzle(puzzle);
  assert.equal(puzzle.id, "daily:2024-02-29:v2");
  assert.equal(puzzle.puzzle, "007806003008240500000051080070084000406020719523000800064000000700918040019062000");
  assert.deepEqual(dailyPuzzle(date), puzzle);
  assert.notEqual(dailyPuzzle("2024-03-01").puzzle, puzzle.puzzle);
  assert.equal(dailyPuzzle().date, new Date().toISOString().slice(0, 10));
  assert.throws(() => dailyPuzzle("2025-02-29"), RangeError);
});

test("numbered puzzles reproduce their seed and reject unknown difficulty names", () => {
  assert.deepEqual(createPuzzle("master", 25), createPuzzle("master", 25));
  assert.notEqual(createPuzzle("medium", 1).puzzle, createPuzzle("medium", 2).puzzle);
  assert.throws(() => createPuzzle("constructor", 1), RangeError);
});
