import fs from "fs/promises";
import * as acorn from "acorn";
import PathValidator from "../utils/pathValidator.js";

/**
 * Node of any kind. Each one also has its own fields.
 * @typedef {{type: string}} AstNode
 */

/**
 * Provides utilities for analyzing JavaScript Abstract Syntax Trees (AST).
 */
export class AstTools {
  /**
   * Simplifies an AST node into a minimal representation.
   * @param {AstNode} node - The AST node to simplify.
   * @returns {AstNode} The simplified node object.
   */
  simplifyNode(node) {
    const { name, regex, value, callee, id } = Object(node);
    /** @type {AstNode & Record<string, unknown>} */
    const simplified = { type: node.type };
    switch (node.type) {
      case "Identifier":
        simplified.name = name;
        break;
      case "Literal":
        // JSON has no bigint or RegExp value; retain their source information.
        if (regex) simplified.value = { pattern: regex.pattern, flags: regex.flags };
        else simplified.value = typeof value === "bigint" ? value.toString() : value;
        break;
      case "CallExpression":
        simplified.callee = callee.name || (callee.property ? callee.property.name : "complex");
        break;
      case "VariableDeclarator":
        simplified.id = id.name;
        break;
      case "FunctionDeclaration":
        simplified.id = id ? id.name : "anonymous";
        break;
      default:
        // No additional properties for this type
        break;
    }
    return simplified;
  }

  /**
   * Recursively walks the AST to find nodes matching the query.
   * @param {AstNode} node - The current node being visited.
   * @param {string} query - The node type to search for.
   * @param {AstNode[]} results - The accumulator for found nodes.
   * @param {number} limit - The maximum number of results to find.
   */
  walk(node, query, results, limit) {
    if (!node || results.length >= limit) return;

    if (node.type === query) {
      results.push(this.simplifyNode(node));
    }

    if (results.length >= limit) return;

    Object.values(Object(node)).forEach((child) => {
      if (child && typeof child === "object") {
        if (Array.isArray(child)) {
          child.forEach((item) => {
            if (item && typeof item === "object") {
              this.walk(item, query, results, limit);
            }
          });
        } else {
          this.walk(child, query, results, limit);
        }
      }
    });
  }

  /**
   * Slow path analysis using the full AST parser.
   * @param {string} code - The source code.
   * @param {string} query - The node type to search for.
   * @param {number} limit - Maximum results to return.
   * @returns {object} The analysis results.
   */
  #analyzeWithAST(code, query, limit) {
    /** @type {AstNode[]} */
    const results = [];
    const ast = acorn.parse(code, {
      ecmaVersion: "latest",
      sourceType: "module",
    });
    this.walk(ast, query, results, limit);
    return { count: results.length, limit, strategy: "ast_slow_path", results };
  }

  /**
   * Parses the complete JavaScript module and returns matching AST nodes.
   * @param {string} filePath - Path to the source file.
   * @param {string} query - The AST node type to search for.
   * @param {number} [limit] - Maximum results to return.
   * @returns {Promise<string>} JSON string containing the analysis results.
   */
  async analyze(filePath, query, limit = 100) {
    if (!query) {
      throw new Error("Query parameter is required.");
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 10000) {
      throw new Error("Limit must be an integer between 1 and 10000.");
    }

    const code = await fs.readFile(PathValidator.getSafePath(filePath), "utf8");
    const resultsData = this.#analyzeWithAST(code, query, limit);

    return JSON.stringify(resultsData, null, 2);
  }
}

export default AstTools;
