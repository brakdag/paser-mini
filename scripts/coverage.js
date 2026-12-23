/** Minimum percentage of covered lines in src. Raise it when coverage improves; do not lower it. */
export const MIN_LINE_COVERAGE = 92;

/**
 * Merges LCOV reports: a line is covered when any test group executes it.
 * @param {string[]} reports - LCOV contents, one per group.
 * @returns {Map<string, Map<number, boolean>>} Covered state of each line, by file.
 */
export function mergeCoverage(reports) {
  const files = new Map();
  let lines;
  reports
    .join("\n")
    .split("\n")
    .forEach((entry) => {
      if (entry.startsWith("SF:")) {
        const file = entry
          .slice(3)
          .replaceAll("\\", "/")
          .replace(/^.*?(?=src\/)/u, "");
        if (!files.has(file)) files.set(file, new Map());
        lines = files.get(file);
      } else if (entry.startsWith("DA:")) {
        const [line, hits] = entry.slice(3).split(",").map(Number);
        lines.set(line, lines.get(line) || hits > 0);
      }
    });
  return files;
}

/**
 * Summarizes merged coverage and checks the minimum.
 * @param {Map<string, Map<number, boolean>>} files - Result of mergeCoverage.
 * @param {number} [minimum] - Required percentage of covered lines.
 * @returns {{passed: boolean, summary: string}} Outcome and printable report with the least covered files.
 */
export function checkCoverage(files, minimum = MIN_LINE_COVERAGE) {
  const rows = [...files].map(([file, lines]) => {
    const covered = [...lines.values()].filter(Boolean).length;
    return { file, covered, total: lines.size, missing: lines.size - covered };
  });
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const percentage = total ? (rows.reduce((sum, row) => sum + row.covered, 0) / total) * 100 : 0;
  const worst = rows
    .filter((row) => row.missing)
    .sort((left, right) => right.missing - left.missing)
    .slice(0, 10)
    .map(
      ({ file, covered, total: size, missing }) =>
        `  ${((covered / size) * 100).toFixed(1).padStart(5)}%  ${file} (${missing} lines uncovered)`,
    );
  const passed = percentage >= minimum;
  return {
    passed,
    summary: [
      `Line coverage: ${percentage.toFixed(2)}% (minimum ${minimum}%)${passed ? "" : " FAILED"}. Most uncovered lines:`,
      ...worst,
    ].join("\n"),
  };
}
