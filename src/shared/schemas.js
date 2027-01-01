import { z } from "zod";

const HEX = z.string().refine((value) => {
  const compact = value.replace(/\s+/g, "");
  return compact.length > 0 && compact.length % 2 === 0 && /^[0-9a-f]+$/i.test(compact);
}, "Expected non-empty pairs of hexadecimal digits");
export const BINARY_FIELDS = {
  action: z.enum(["inspect", "extract", "search", "detect", "convert"]),
  path: z.string().min(1).optional(),
  offset: z.number().int().nonnegative().safe().optional(),
  length: z.number().int().positive().safe().optional(),
  end: z.number().int().nonnegative().safe().optional(),
  endianness: z.enum(["LE", "BE"]).optional(),
  outputFile: z.string().min(1).optional(),
  pattern: HEX.optional(),
  hexString: HEX.optional(),
  type: z.enum(["Int8", "UInt8", "Int16", "UInt16", "Int32", "UInt32", "Float32", "Float64"]).optional(),
};

const binarySchema = z.discriminatedUnion("action", [
  z
    .object({
      ...BINARY_FIELDS,
      action: z.literal("inspect"),
      path: z.string().min(1),
      length: BINARY_FIELDS.length
        .unwrap()
        .max(64 * 1024)
        .optional(),
    })
    .strict(),
  z
    .object({
      ...BINARY_FIELDS,
      action: z.literal("extract"),
      path: z.string().min(1),
      outputFile: z.string().min(1),
      length: BINARY_FIELDS.length
        .unwrap()
        .max(10 * 1024 * 1024)
        .optional(),
    })
    .strict(),
  z.object({ ...BINARY_FIELDS, action: z.literal("search"), path: z.string().min(1), pattern: HEX }).strict(),
  z.object({ ...BINARY_FIELDS, action: z.literal("detect"), path: z.string().min(1) }).strict(),
  z
    .object({ ...BINARY_FIELDS, action: z.literal("convert"), hexString: HEX, type: BINARY_FIELDS.type.unwrap() })
    .strict(),
]);

/** Any JSON value. A call can write undefined to skip an argument, and saving that would delete the node. */
const ANY_VALUE = z.any().refine((value) => value !== undefined, "Required");

/** Node of a JSON file. An empty path is the whole file. */
const ROOT_NODE = z.string().optional().default("");

const SCHEMAS = {
  analysis: z.object({ path: z.string().min(1) }).strict(),
  ast: z
    .object({ path: z.string().min(1), query: z.string().min(1), limit: z.number().int().min(1).max(10000).optional() })
    .strict(),
  bin: binarySchema,
  close: z.object({ issue_number: z.number().int(), repo: z.string().optional() }).strict(),
  concat: z.object({ destination: z.string().min(1), source: z.string().min(1) }).strict(),
  copy: z.object({ origin: z.string().min(1), destination: z.string().min(1) }).strict(),
  create: z.object({ title: z.string(), body: z.string(), repo: z.string().optional() }).strict(),
  diff: z.object({ path: z.string().min(1).optional() }).strict(),
  doc: z.object({
    path: z.string().min(1).optional().default("."),
    outputDir: z.string().min(1).optional().default("docs/api"),
  }),
  edit: z
    .object({
      issue_number: z.number().int(),
      repo: z.string().optional(),
      title: z.string().optional(),
      body: z.string().optional(),
    })
    .strict(),
  eslint: z.object({ path: z.string().min(1).optional().default(".") }),
  execute: z.object({ command: z.string() }),
  glob: z.object({ pattern: z.string().min(1) }).strict(),
  grep: z.object({ query: z.string(), path: z.string().min(1).optional() }).strict(),
  img: z.object({ path: z.string().min(1), crop: z.array(z.number()).length(4).optional() }).strict(),
  inspect: z.object({ path: z.string().min(1).optional().or(z.null()), command: z.string().optional() }).strict(),
  issues: z.object({ repo: z.string().optional() }).strict(),
  list: z.object({ path: z.string().min(1).optional().default(".") }).strict(),
  mkdir: z.object({ path: z.string().min(1) }).strict(),
  nickname: z.object({ newNickname: z.string().min(1).max(32) }).strict(),
  node: z.object({ filePath: z.string().min(1), nodePath: ROOT_NODE }).strict(),
  notify: z.object({ message: z.string() }).strict(),
  patch: z.object({ patch: z.string() }).strict(),
  post: z.object({ issue_number: z.number().int(), body: z.string(), repo: z.string().optional() }).strict(),
  push: z.object({ data: ANY_VALUE }).strict(),
  read: z
    .object({
      path: z.string().min(1),
      from: z.number().int().min(1).optional(),
      to: z.number().int().min(1).optional(),
    })
    .strict(),
  tail: z.object({ path: z.string().min(1), lines: z.coerce.number().int().min(1) }).strict(),
  remote: z.object({}).strict(),
  remove: z.object({ path: z.string().min(1) }).strict(),
  rename: z.object({ origin: z.string().min(1), destination: z.string().min(1) }).strict(),
  replace: z.object({ path: z.string().min(1), search_text: z.string(), replace_text: z.string() }).strict(),
  reset: z.object({ user_message: z.string() }).strict(),
  restore: z.object({ path: z.string().min(1) }).strict(),
  run: z.object({ code: z.string() }).strict(),
  scene: z.object({ scene: z.string(), action: z.string() }).strict(),
  sed: z
    .object({
      path: z.string().min(1),
      pattern: z.string().min(1),
      replacement: z.string().optional(),
      flags: z.string().optional(),
    })
    .strict(),
  search: z.object({ query: z.string().min(1, "Search query cannot be empty") }),
  // Less than a second is usually a number of seconds by mistake.
  sleep: z.object({ ms: z.number().int().min(1000).max(60000) }).strict(),
  structure: z.object({ filePath: z.string().min(1), nodePath: ROOT_NODE }).strict(),
  token: z.object({}).strict(),
  tree: z.object({}).strict(),
  update: z.object({ filePath: z.string().min(1), nodePath: z.string(), value: ANY_VALUE }).strict(),
  url: z.object({
    url: z
      .string()
      .min(1)
      .transform((v) => (v.startsWith("http://") || v.startsWith("https://") ? v : `https://${v}`)),
  }),
  fetch: z
    .object({
      url: z
        .string()
        .min(1)
        .transform((v) => (v.startsWith("http://") || v.startsWith("https://") ? v : `https://${v}`)),
      searchQuery: z.string().optional(),
      headers: z.string().optional(),
    })
    .strict(),
  write: z.object({ path: z.string().min(1), content: z.string() }).strict(),
  zip: z.object({ path: z.string().min(1) }).strict(),
  index: z
    .object({
      path: z.string().min(1).optional().default("."),
      filter: z.string().optional(),
    })
    .strict(),
  load: z.object({ ids: z.string() }).strict(),
  qr: z.object({ text: z.string() }).strict(),
};

export default SCHEMAS;
