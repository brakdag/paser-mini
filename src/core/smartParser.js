import * as acorn from "acorn";
import validator from "../infrastructure/schemaRegistry.js";
import mcpManager from "../infrastructure/mcpManager.js";

import TOOL_DEFINITIONS from "../infrastructure/toolDefinitions.js";
import { mcpSignature, toolSignature } from "../infrastructure/toolSignature.js";
import normalizeArgumentNames from "../shared/toolArguments.js";

/** @import {AnyNode, ArrayExpression, Identifier, Literal, MemberExpression, ObjectExpression, Property, SpreadElement, TemplateLiteral, UnaryExpression} from "acorn" */
/** @import {JsonSchema} from "../shared/contracts.js" */
/** @import {ToolDefinition} from "../infrastructure/toolDefinitions.js" */

/** @typedef {(node: AnyNode, rawContent: string, evaluate: (child: AnyNode|null) => unknown) => unknown} Evaluator */

/**
 * Call that the model wrote: what it asks for, or why it cannot be read.
 * @typedef {{data: {name: string, args: object}|null, error?: string|null, content?: string}} ToolCall
 */

const OPEN = "\u018f"; // Latin Capital Schwa
const CLOSE = "\u0259"; // Latin Small Schwa

/**
 * Builds the error for an argument syntax node that is not accepted as a literal value.
 * @param {AnyNode} node - Rejected syntax node.
 * @returns {Error} Unsupported expression error.
 */
function unsupported(node) {
  return new Error(`Unsupported argument expression: ${node.type}`);
}

/**
 * Accepts plain literals; regular expressions and BigInt values are rejected.
 * @param {Literal} node - Literal node.
 * @returns {unknown} Literal value.
 */
function evaluateLiteral(node) {
  if (node.regex || node.bigint) throw unsupported(node);
  return node.value;
}

/**
 * Reads a bare identifier as its name, mapping the identifier undefined to the value.
 * @param {Identifier} node - Identifier node.
 * @returns {string | undefined} Name or undefined.
 */
function evaluateIdentifier(node) {
  return node.name === "undefined" ? undefined : node.name;
}

/**
 * Keeps a non-computed dotted path such as src.main.js as its source text.
 * @param {MemberExpression} node - Member expression node.
 * @param {string} rawContent - Original call source.
 * @returns {string} Dotted path text.
 * @throws {Error} If the path does not start from a plain identifier.
 */
function evaluateMemberPath(node, rawContent) {
  /** @type {AnyNode} */
  let current = node;
  while (current.type === "MemberExpression" && !current.computed && !current.optional) {
    if (current.property.type !== "Identifier") throw new Error("Unsupported property name");
    current = current.object;
  }
  if (current.type !== "Identifier") throw unsupported(node);
  return rawContent.slice(node.start, node.end);
}

/**
 * Accepts a plus or minus sign applied to a numeric literal.
 * @param {UnaryExpression} node - Unary expression node.
 * @returns {number} Signed number.
 */
function evaluateSignedNumber(node) {
  const { argument } = node;
  if (!["+", "-"].includes(node.operator) || argument.type !== "Literal" || typeof argument.value !== "number") {
    throw unsupported(node);
  }
  return node.operator === "-" ? -argument.value : argument.value;
}

/**
 * Accepts a template literal only when it contains no interpolated expressions.
 * @param {TemplateLiteral} node - Template literal node.
 * @returns {string} Cooked template text.
 */
function evaluatePlainTemplate(node) {
  if (node.expressions.length !== 0) throw unsupported(node);
  return node.quasis[0].value.cooked ?? "";
}

/**
 * Evaluates each element of an array literal in order.
 * @param {ArrayExpression} node - Array expression node.
 * @param {string} rawContent - Original call source.
 * @param {(child: AnyNode|null) => unknown} evaluate - Recursive evaluator for child nodes.
 * @returns {unknown[]} Element values.
 */
function evaluateArray(node, rawContent, evaluate) {
  return node.elements.map((element) => evaluate(element));
}

/**
 * Rejects object members that are not plain data properties with a static key.
 * @param {Property|SpreadElement} property - Object member node.
 * @returns {Property} The same member.
 * @throws {Error} If the member is a spread, method, accessor, shorthand or computed key.
 */
function plainProperty(property) {
  if (
    property.type !== "Property" ||
    property.computed ||
    property.method ||
    property.shorthand ||
    property.kind !== "init" ||
    !["Identifier", "Literal"].includes(property.key.type)
  ) {
    throw new Error("Unsupported object property");
  }
  return property;
}

/**
 * Builds a plain object from data properties. Keys become own properties, so a "__proto__" key cannot alter the prototype.
 * @param {ObjectExpression} node - Object expression node.
 * @param {string} rawContent - Original call source.
 * @param {(child: AnyNode|null) => unknown} evaluate - Recursive evaluator for child nodes.
 * @returns {object} Object with the evaluated values.
 */
function evaluateObject(node, rawContent, evaluate) {
  const entries = node.properties.map((member) => {
    const { key, value } = plainProperty(member);
    return [key.type === "Identifier" ? key.name : Object(key).value, evaluate(value)];
  });
  return Object.fromEntries(entries);
}

/**
 * Evaluator for each accepted argument node type, selected by the node's type.
 * A Map avoids prototype lookups for type names.
 */
const ARGUMENT_EVALUATORS = new Map(
  /** @type {Array<[string, Evaluator]>} */ ([
    ["Literal", evaluateLiteral],
    ["Identifier", evaluateIdentifier],
    ["MemberExpression", evaluateMemberPath],
    ["UnaryExpression", evaluateSignedNumber],
    ["TemplateLiteral", evaluatePlainTemplate],
    ["ArrayExpression", evaluateArray],
    ["ObjectExpression", evaluateObject],
  ]),
);

const EXPECTED_REJECTION = Symbol("expectedRejection");

/**
 * Builds an expected rejection of a well-formed call; its message is reported verbatim as the error text.
 * @param {string} message - Error text for the caller.
 * @returns {Error} Tagged error.
 */
function rejectCall(message) {
  return Object.assign(new Error(message), { [EXPECTED_REJECTION]: true });
}

/**
 * Maps positional arguments onto parameter names, using built-in parameters or MCP schema properties.
 * @param {string} name - Tool name, used in error text.
 * @param {unknown[]} args - Evaluated positional arguments.
 * @param {ToolDefinition|null} toolDef - Built-in tool definition, if any.
 * @param {JsonSchema|null} mcpSchema - MCP schema, if any.
 * @returns {object} Arguments keyed by parameter name, or the joined text for free-form tools.
 * @throws {Error} If more arguments are given than parameters exist.
 */
function bindPositionalArgs(name, args, toolDef, mcpSchema) {
  const schema = toolDef ? Object.fromEntries(toolDef.parameters.map((key) => [key, true])) : mcpSchema;
  if (typeof schema !== "object" || schema === null) return { data: args.join(" ") };
  const keySource = mcpSchema ? mcpSchema.properties || {} : schema;
  const keys = Object.keys(keySource);
  if (args.length > keys.length) {
    throw rejectCall(`Parse error: ${name} accepts at most ${keys.length} arguments, got ${args.length}`);
  }
  /** @type {Record<string, unknown>} */
  const finalArgs = {};
  args.forEach((val, i) => {
    if (keys[i]) finalArgs[keys[i]] = val;
  });
  return finalArgs;
}

/**
 * SmartToolParser - Parses and executes tool calls from delimited text.
 */
class SmartToolParser {
  /**
   * Initializes the parser from the shared tool contracts and validator.
   */
  constructor() {
    this.validator = validator;
    this.toolMap = TOOL_DEFINITIONS;
  }

  /**
   * Checks if a tool uses positional arguments.
   * @param {string} name - The tool name.
   * @returns {boolean} True if the tool is positional.
   */
  isPositional(name) {
    return Object.hasOwn(this.toolMap, name);
  }

  /**
   * Builds the positional argument list for a tool from its declared key
   * order, preserving holes for omitted optional parameters. Without this,
   * invoking with Object.values() would shift every later argument when an
   * optional middle parameter is absent.
   * @param {string} name - The tool name.
   * @param {Record<string, unknown>} args - The validated arguments keyed by parameter name.
   * @returns {Array<unknown>} The arguments in declared positional order.
   */
  buildPositionalArgs(name, args) {
    const toolDef = Object.hasOwn(this.toolMap, name) ? this.toolMap[name] : null;
    if (!toolDef) return Object.values(args);
    const normalized = normalizeArgumentNames(args, toolDef.aliases);

    const keys = toolDef.parameters;
    let lastProvided = -1;
    keys.forEach((key, index) => {
      if (Object.hasOwn(normalized, key)) lastProvided = index;
    });

    const positional = [];
    for (let i = 0; i <= lastProvided; i += 1) {
      positional.push(Object.hasOwn(normalized, keys[i]) ? normalized[keys[i]] : undefined);
    }
    return positional;
  }

  /**
   * Reads literal arguments without executing JavaScript expressions.
   * Bare names and dotted names remain strings for compatibility with paths.
   * @param {AnyNode|null} node - Argument syntax node.
   * @param {string} rawContent - Original call source.
   * @returns {unknown} Literal argument value.
   */
  _evaluateAST(node, rawContent) {
    if (!node) throw new Error("Unsupported array hole; use undefined explicitly");
    const evaluator = ARGUMENT_EVALUATORS.get(node.type);
    if (!evaluator) throw unsupported(node);
    return evaluator(node, rawContent, (child) => this._evaluateAST(child, rawContent));
  }

  /**
   * Parses a single tool call expression into structured data.
   * @param {string} rawContent - The raw expression string (e.g. write("path", "content")).
   * @returns {ToolCall} Result.
   */
  parseCall(rawContent) {
    try {
      const { name, args } = this._parseInvocation(rawContent);
      return this._bindInvocation(name, args);
    } catch (e) {
      const reason = e[EXPECTED_REJECTION] ? e.message : `Parse error: ${e.message}`;
      return { data: null, error: `${reason}${this._usage(rawContent)}` };
    }
  }

  /**
   * Reminds how to call a tool after a mistake. It also says which call failed, when there are several.
   * @param {string} rawContent - Raw call source, which may not be valid.
   * @returns {string} Correct call, or an empty text if the tool does not exist.
   * @private
   */
  _usage(rawContent) {
    const [, name = ""] = /^\s*([\p{ID_Start}$_][\p{ID_Continue}$]*)/u.exec(rawContent) ?? [];
    const mcpSchemas = mcpManager.getSchemas();
    if (Object.hasOwn(this.toolMap, name)) {
      return `. Use ${toolSignature(name, this.toolMap[name].fields, { withTypes: true })}`;
    }
    return Object.hasOwn(mcpSchemas, name) ? `. Use ${mcpSignature(name, mcpSchemas[name])}` : "";
  }

  /**
   * Reads the callee name and literal arguments from a single call expression.
   * @param {string} rawContent - Raw call source.
   * @returns {{name: string, args: unknown[]}} Callee name and evaluated arguments.
   * @throws {Error} If the source is not exactly one plain function call.
   * @private
   */
  _parseInvocation(rawContent) {
    if (/[Əə]/.test(rawContent)) throw new Error("Schwa is reserved for tool call markers");
    const ast = acorn.parse(rawContent, { ecmaVersion: 2020 });
    if (ast.body.length === 0) throw rejectCall("Empty call");
    if (ast.body.length > 1) {
      throw rejectCall("Parse error: expected a single tool call expression");
    }
    const stmt = ast.body[0];
    if (stmt.type !== "ExpressionStatement" || stmt.expression.type !== "CallExpression") {
      throw rejectCall("Not a function call");
    }
    const callExpr = stmt.expression;
    if (callExpr.callee.type !== "Identifier") throw rejectCall("Invalid function name");
    const { name } = callExpr.callee;
    return { name, args: callExpr.arguments.map((arg) => this._evaluateAST(arg, rawContent)) };
  }

  /**
   * Checks the callee against built-in and MCP tools, then binds and validates its arguments.
   * @param {string} name - Tool name.
   * @param {unknown[]} args - Evaluated positional arguments.
   * @returns {{data: {name: string, args: object}, error: null}} Validated call.
   * @throws {Error} If the tool is unknown, has too many arguments, or fails validation.
   * @private
   */
  _bindInvocation(name, args) {
    const toolDef = Object.hasOwn(this.toolMap, name) ? this.toolMap[name] : null;
    const mcpSchemas = mcpManager.getSchemas();
    const mcpSchema = Object.hasOwn(mcpSchemas, name) ? mcpSchemas[name] : null;
    if (!toolDef && !mcpSchema) throw rejectCall(`Unknown tool: ${name}`);

    const finalArgs = bindPositionalArgs(name, args, toolDef, mcpSchema);
    // Bypass local Zod validation for MCP tools; the remote server will validate.
    if (mcpSchema) return { data: { name, args: finalArgs }, error: null };

    const validation = this.validator.validate(name, finalArgs);
    if (!validation.isValid) throw rejectCall(`Validation: ${validation.errors.join("; ")}`);
    return { data: { name, args: validation.correctedArgs ?? {} }, error: null };
  }

  /**
   * Finds the end of a complete call followed by a line break or a sentence period.
   * Another call or unmatched closing syntax still belongs to the invalid call.
   * @param {string} source - Text after the opening marker.
   * @returns {number} Offset after the closing parenthesis, or -1.
   */
  _findProseCallEnd(source) {
    let callEnd = -1;
    try {
      const tokens = acorn.tokenizer(source, { ecmaVersion: 2020 });
      if (tokens.getToken().type !== acorn.tokTypes.name) return -1;
      if (tokens.getToken().type !== acorn.tokTypes.parenL) return -1;
      let depth = 1;
      while (depth > 0) {
        const token = tokens.getToken();
        if (token.type === acorn.tokTypes.eof) return -1;
        if (token.type === acorn.tokTypes.parenL) depth += 1;
        if (token.type === acorn.tokTypes.parenR) depth -= 1;
        callEnd = token.end;
      }
    } catch {
      return -1;
    }
    const rest = source.slice(callEnd);
    if (!/^(?:\.(?:\s|$)|[ \t]*\r?\n)/.test(rest)) return -1;
    if (/^\s*(?:[;)}\]]|[\p{ID_Start}$_][\p{ID_Continue}$]*\s*\()/u.test(rest)) return -1;
    return callEnd;
  }

  /**
   * Reads one call after its opening marker. Schwa is reserved everywhere in
   * call source, so the next marker always bounds this call, even inside quotes.
   * The expression's closing parenthesis ends a call without a closing marker.
   * @param {string} text - Response source.
   * @param {number} start - First character after the opening marker.
   * @returns {ToolCall & {end: number, content: string}} Parsed call and boundary.
   */
  _readToolCall(text, start) {
    const nextOpen = text.indexOf(OPEN, start);
    const nextClose = text.indexOf(CLOSE, start);
    const limit = Math.min(nextOpen === -1 ? text.length : nextOpen, nextClose === -1 ? text.length : nextClose);
    const closed = text[limit] === CLOSE;
    const source = text.slice(start, limit);
    let end = closed ? limit + 1 : limit;
    let content = source.trim();
    const proseEnd = closed ? -1 : this._findProseCallEnd(source);
    if (proseEnd !== -1) {
      content = source.slice(0, proseEnd).trim();
      end = start + proseEnd;
    } else if (!closed) {
      try {
        const expression = acorn.parseExpressionAt(source, 0, { ecmaVersion: 2020 });
        const suffix = source.slice(expression.end).trimStart();
        // A second statement or unmatched closing syntax belongs to the same
        // invalid call; ordinary prose remains visible after a complete call.
        const hasExtraCode = /^[;)}\]]/.test(suffix) || /^[\p{ID_Start}$_][\p{ID_Continue}$]*\s*\(/u.test(suffix);
        if (!hasExtraCode) {
          content = source.slice(0, expression.end).trim();
          end = start + expression.end;
        }
      } catch {
        // Pass the complete incomplete/invalid segment to the ordinary parser.
      }
    }
    return { ...this.parseCall(content), content, end };
  }

  /**
   * Extracts calls introduced by schwa; the closing schwa remains optional.
   * @param {string} text - Model response.
   * @returns {Array<ToolCall & {content: string}>} Calls or errors.
   */
  extractToolCalls(text) {
    const calls = [];
    let pos = 0;
    while (pos < text.length) {
      const openIdx = text.indexOf(OPEN, pos);
      if (openIdx === -1) break;
      const { end, ...call } = this._readToolCall(text, openIdx + 1);
      calls.push(call);
      pos = end;
    }
    return calls;
  }

  /**
   * Formats a tool response into a clean string.
   * @param {string} context - The context/header (e.g. file path or tool name).
   * @param {unknown} data - The data to format.
   * @param {boolean} success - Whether the tool execution was successful.
   * @returns {string} The formatted response.
   */
  formatToolResponse(context, data, success = true) {
    const status = success ? "✓" : "✗";
    const header = context ? `[${context}] ${status}` : `[no details] ${status}`;
    const content = typeof data === "object" ? JSON.stringify(data, null, 2) : data;
    return `${header} ${content}`;
  }

  /**
   * Removes tool call delimiters from text, returning only clean content.
   * @param {string} text - The text to clean.
   * @returns {string} The cleaned text.
   */
  cleanResponse(text) {
    if (!text) return "";
    let result = "";
    let pos = 0;
    while (pos < text.length) {
      const openIdx = text.indexOf(OPEN, pos);
      if (openIdx === -1) {
        result += text.substring(pos);
        break;
      }
      result += text.substring(pos, openIdx);
      const { end } = this._readToolCall(text, openIdx + 1);
      pos = end;
    }
    return result;
  }
}

export default SmartToolParser;
