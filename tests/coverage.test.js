import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCoverage, mergeCoverage } from "../scripts/coverage.js";

const FIRST = "SF:src/a.js\nDA:1,1\nDA:2,0\nend_of_record\nSF:src/b.js\nDA:1,0\nend_of_record";
const SECOND = "SF:/tmp/project/src/a.js\nDA:1,0\nDA:2,3\nend_of_record";

test("a line covered by any group counts once, whatever the reported root", () => {
  const files = mergeCoverage([FIRST, SECOND]);
  assert.deepEqual([...files.keys()], ["src/a.js", "src/b.js"]);
  assert.deepEqual([...files.get("src/a.js").values()], [true, true]);
  assert.deepEqual([...files.get("src/b.js").values()], [false]);
});

test("coverage below the minimum fails and names the uncovered files", () => {
  const files = mergeCoverage([FIRST, SECOND]);
  assert.equal(checkCoverage(files, 66).passed, true);
  const { passed, summary } = checkCoverage(files, 67);
  assert.equal(passed, false);
  assert.match(summary, /66\.67% \(minimum 67%\) FAILED[\s\S]*src\/b\.js \(1 lines uncovered\)/);
  assert.doesNotMatch(summary, /src\/a\.js/);
});

test("missing reports never pass as full coverage", () => {
  assert.equal(checkCoverage(mergeCoverage([])).passed, false);
});
