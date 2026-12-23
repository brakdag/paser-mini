/** Size limits for every function in src and scripts. */
const LIMITS = { complexity: 12, lines: 50, depth: 4, params: 4 };

/** Dependencies point downwards: core, then infrastructure and tools, then shared, utils and formats. */
const LAYERS = [
  {
    target: ["./src/infrastructure", "./src/tools"],
    from: "./src/core",
    message: "Infrastructure and tools must not depend on core; move common code to src/shared.",
  },
  {
    target: ["./src/shared", "./src/utils", "./src/formats"],
    from: ["./src/core", "./src/infrastructure", "./src/tools"],
    message: "Shared code must not depend on the layers that use it.",
  },
];

/**
 * Files that exceeded the limits when they were introduced, with their worst value.
 * Lower or delete entries after simplifying a file; never raise them or add new ones.
 */
const DEBT = {
  "src/core/TerminalRenderer.js": { lines: 75 },
  "src/core/chatManager.js": { lines: 56 },
  "src/core/commandHandlers/favorites.js": { lines: 64 },
  "src/core/commandHandlers/models.js": { complexity: 13 },
  "src/core/contextUsage.js": { complexity: 16 },
  "src/core/githubModeOrchestrator.js": { complexity: 15, lines: 70 },
  "src/core/repetitionDetector.js": { depth: 5 },
  "src/core/sessionFactory.js": { lines: 51 },
  "src/core/sshSession.js": { lines: 51 },
  "src/core/toolDetailExtractor.js": { complexity: 18 },
  "src/core/toolExecutor.js": { complexity: 22, params: 6 },
  "src/core/toolResult.js": { complexity: 16 },
  "src/core/turnProcessor.js": { params: 7 },
  "src/infrastructure/baseAdapter.js": { complexity: 15 },
  "src/infrastructure/chatStream.js": { complexity: 21, lines: 54 },
  "src/infrastructure/cohere/adapter.js": { complexity: 14 },
  "src/infrastructure/compatible/adapter.js": { complexity: 18 },
  "src/infrastructure/compatibleChat.js": { complexity: 17 },
  "src/infrastructure/openrouter/adapter.js": { complexity: 20 },
  "src/infrastructure/toolDefinitions.js": { params: 5 },
  "src/main.js": { lines: 60 },
  "src/tools/binaryTools.js": { complexity: 19, params: 7 },
  "src/tools/evalTools.js": { lines: 92 },
  "src/tools/fileTools.js": { lines: 51 },
  "src/tools/loadTools.js": { complexity: 15, lines: 52, depth: 5 },
  "src/tools/searchTools.js": { lines: 64 },
  "src/tools/systemTools.js": { complexity: 15 },
  "src/utils/gitPatchPaths.js": { complexity: 18 },
  "src/utils/pathValidator.js": { complexity: 15, lines: 58, depth: 6 },
  "src/utils/retryHandler.js": { complexity: 18 },
};

/**
 * Translates limits into ESLint rules.
 * @param {{complexity: number, lines: number, depth: number, params: number}} limits - Maximum values.
 * @returns {object} Rule configuration.
 */
const rules = ({ complexity, lines, depth, params }) => ({
  complexity: ["error", complexity],
  "max-lines-per-function": ["error", { max: lines, skipComments: true, skipBlankLines: true }],
  "max-depth": ["error", depth],
  "max-params": ["error", params],
});

export default [
  {
    files: ["src/**/*.js", "scripts/**/*.js"],
    rules: {
      ...rules(LIMITS),
      "import-x/no-cycle": "error",
      "import-x/no-restricted-paths": ["error", { zones: LAYERS }],
    },
  },
  ...Object.entries(DEBT).map(([file, worst]) => ({ files: [file], rules: rules({ ...LIMITS, ...worst }) })),
];
