/** @import {JsonSchema} from "../shared/contracts.js" */

/** Longest type of an argument in the prompt. Some MCP servers describe hundreds of values or fields. */
const MAX_TYPE_CHARS = 200;

/** Levels of an MCP argument that are described, because a definition can contain itself. */
const MAX_DEPTH = 6;

/** Types that are not written: almost every argument is a string, and the others say nothing. */
const IMPLICIT = new Set(["string", "any", ""]);

/**
 * Argument of a tool, as the model has to write it.
 * @typedef {object} Parameter
 * @property {string} name - Its name.
 * @property {string} type - What it accepts, as a TypeScript type.
 * @property {boolean} optional - Whether the call can leave it out.
 */

/**
 * @param {unknown[]} values - The only values that an argument accepts.
 * @returns {string} Union of literals.
 */
const literalUnion = (values) => values.map((value) => JSON.stringify(value)).join("|");

/**
 * @param {string[]} types - Types that an argument accepts.
 * @returns {string} Union of them. `null` is not mentioned, because leaving out the argument does the same.
 */
function union(types) {
  const useful = types.filter((type) => type !== "null");
  return [...new Set(useful)].join("|") || "null";
}

/**
 * @param {string} type - Type of the elements.
 * @returns {string} Type of the list.
 */
const listOf = (type) => (type.includes("|") ? `(${type})[]` : `${type}[]`);

/**
 * Writes the arguments in the order of the call, such as `query, path?, limit?: number`.
 * @param {Parameter[]} parameters - Arguments.
 * @returns {string} Text for the prompt.
 */
function writeParameters(parameters) {
  return parameters
    .map(({ name, type, optional }) => `${name}${optional ? "?" : ""}${IMPLICIT.has(type) ? "" : `: ${type}`}`)
    .join(", ");
}

/**
 * Reads what a Zod schema accepts. `z.toJSONSchema` would do it too, but it adds 60 ms to every start.
 * @param {object} schema - Zod schema of an argument.
 * @returns {{type: string, optional: boolean}} Its type, and whether it can be left out.
 */
function readZod(schema) {
  const { def } = Object(schema);
  switch (def.type) {
    case "optional":
    case "default":
      return { ...readZod(def.innerType), optional: true };
    case "pipe":
      return readZod(def.in);
    case "union": {
      const options = /** @type {object[]} */ (def.options).map(readZod);
      return { type: union(options.map(({ type }) => type)), optional: options.some(({ optional }) => optional) };
    }
    case "enum":
      return { type: literalUnion(Object.values(def.entries)), optional: false };
    case "array":
      return { type: listOf(readZod(def.element).type), optional: false };
    default:
      return { type: def.type, optional: false };
  }
}

/**
 * Finds the definition that a JSON Schema names.
 * @param {string} reference - Such as `#/$defs/Color`.
 * @param {object} root - Complete schema of the tool.
 * @returns {unknown} Definition, or undefined if it is not in this schema.
 */
function findDefinition(reference, root) {
  const [, ...keys] = reference.split("/");
  return keys.reduce((node, key) => Object(node)[key], /** @type {unknown} */ (root));
}

/**
 * @param {JsonSchema} schema - JSON Schema.
 * @returns {unknown[]|undefined} The only values that it accepts, if it lists them.
 */
function literals(schema) {
  if (Object.hasOwn(schema, "const")) return [schema.const];
  return Array.isArray(schema.enum) ? schema.enum : undefined;
}

/**
 * @param {JsonSchema} schema - JSON Schema.
 * @returns {JsonSchema[]|undefined} The schemas that it joins, if there are several.
 */
function alternatives(schema) {
  if (Array.isArray(schema.type)) return schema.type.map((type) => ({ ...schema, type }));
  return [schema.anyOf, schema.oneOf].find(Array.isArray);
}

/**
 * @param {JsonSchema} schema - JSON Schema.
 * @returns {string} Its type, without the details.
 */
function plainType(schema) {
  if (typeof schema?.type !== "string") return "any";
  return schema.type === "integer" ? "number" : schema.type;
}

/**
 * Lists the properties of an object. A type that would take too much of the prompt is summarized.
 * @param {JsonSchema} schema - JSON Schema of the object.
 * @param {(part: JsonSchema) => string} read - Reads the type of each property.
 * @returns {Parameter[]} Its properties, in their order.
 */
function jsonParameters(schema, read) {
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(schema.properties ?? {}).map(([name, property]) => {
    const type = read(property);
    return {
      name,
      type: type.length > MAX_TYPE_CHARS ? plainType(property) : type,
      optional: !required.includes(name),
    };
  });
}

/**
 * Reads what a JSON Schema accepts. It comes from an MCP server, so any part can be missing or wrong.
 * @param {JsonSchema} schema - Schema of an argument, or of a part of it.
 * @param {JsonSchema} root - Complete schema of the tool, which holds the definitions.
 * @param {number} depth - Levels left to describe.
 * @returns {string} TypeScript type.
 */
function readJson(schema, root, depth) {
  if (depth === 0 || typeof schema !== "object" || schema === null) return "any";
  /**
   * @param {unknown} part - Schema of a part.
   * @returns {string} Its type.
   */
  const read = (part) => readJson(/** @type {JsonSchema} */ (part), root, depth - 1);
  if (typeof schema.$ref === "string") return read(findDefinition(schema.$ref, root));
  const values = literals(schema);
  if (values) return literalUnion(values);
  const options = alternatives(schema);
  if (options) return union(options.map(read));
  if (schema.type === "array") return listOf(read(schema.items));
  if (schema.properties) return `{${writeParameters(jsonParameters(schema, read))}}`;
  return plainType(schema);
}

/**
 * Writes the call of a tool of Paser Mini, such as `grep(query, path?)`.
 * @param {string} name - Tool name.
 * @param {Record<string, object>} fields - Zod schema of each argument, in the order of the call.
 * @param {object} [options] - Detail.
 * @param {boolean} [options.withTypes] - Whether to say what each argument accepts.
 * @returns {string} Signature.
 */
export function toolSignature(name, fields, { withTypes = false } = {}) {
  const parameters = Object.entries(fields).map(([key, schema]) => {
    const { type, optional } = readZod(schema);
    return { name: key, type: withTypes ? type : "", optional };
  });
  return `${name}(${writeParameters(parameters)})`;
}

/**
 * Writes the call of an MCP tool.
 * @param {string} name - Tool name.
 * @param {JsonSchema} schema - JSON Schema of its arguments, given by the server.
 * @returns {string} Signature.
 */
export function mcpSignature(name, schema) {
  /**
   * @param {JsonSchema} part - Schema of an argument.
   * @returns {string} Its type.
   */
  const read = (part) => readJson(part, schema, MAX_DEPTH);
  return `${name}(${writeParameters(jsonParameters(schema, read))})`;
}
