import { configs as airbnbConfigs } from "eslint-config-airbnb-extended";
import importX from "eslint-plugin-import-x";
import stylistic from "@stylistic/eslint-plugin";
import prettierConfig from "eslint-config-prettier";
import jsdoc from "eslint-plugin-jsdoc";
import globals from "globals";
import limits from "./eslint.limits.js";

export default [
  { ignores: ["node_modules/**"] },
  {
    plugins: {
      "import-x": importX,
      "@stylistic": stylistic,
    },
  },
  ...airbnbConfigs.base.recommended,
  jsdoc.configs["flat/recommended"],
  prettierConfig,
  {
    languageOptions: {
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: "module",
      },
      globals: {
        ...globals.node,
        ...globals.es2021,
      },
    },
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      "no-plusplus": "error",
      "no-await-in-loop": "off",
      "max-len": ["warn", { code: 200, ignoreComments: true }],
      "max-classes-per-file": "error",
      "no-promise-executor-return": "error",
      "no-empty-function": "error",
      "no-shadow": "warn",
      "prefer-destructuring": "error",
      "import-x/no-unresolved": "off",
      "no-restricted-syntax": ["error", "ForInStatement"],
      "import-x/extensions": "off",
      "import-x/prefer-default-export": "error",
      "no-underscore-dangle": "off",
      "class-methods-use-this": "off",
      "no-console": "off",
      "no-param-reassign": "error",
      "no-cond-assign": "error",
      "import-x/no-extraneous-dependencies": "error",
      // A description is only worth writing if it says more than the name and the type.
      "jsdoc/require-param-description": "off",
      "jsdoc/require-returns-description": "off",
      "jsdoc/require-property-description": "off",
      "jsdoc/informative-docs": "error",
      "jsdoc/require-jsdoc": [
        "error",
        {
          require: {
            MethodDefinition: true,
            ClassDeclaration: true,
            FunctionDeclaration: true,
          },
        },
      ],
    },
  },
  ...limits,
];
