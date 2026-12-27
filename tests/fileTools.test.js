import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import SmartToolParser from "../src/core/smartParser.js";
import FileTools from "../src/tools/fileTools.js";

const fileTools = new FileTools();

describe("fileTools", () => {
  let testDir;

  before(async () => {
    // Unique directory inside the project root: PathValidator bounds every
    // operation to the root, and a unique name keeps parallel runs isolated.
    testDir = await fs.mkdtemp(path.join(process.cwd(), "tests", "tmp-filetools-"));
  });

  after(async () => {
    await fs.rm(testDir, { recursive: true, force: true });
  });

  /**
   * Maps a fixture name to a path relative to the project root.
   * Every test creates its own fixture; none depends on another test's writes.
   * @param {string} name - File name inside the fixture directory.
   * @returns {string} Path relative to the working directory.
   */
  const rel = (name) => path.relative(process.cwd(), path.join(testDir, name));

  test("write and read", async () => {
    const filePath = rel("read_write.txt");
    const content = "hello world";

    await fileTools.write(filePath, content);
    assert.strictEqual(await fileTools.read(filePath), content);
  });

  test("list", async () => {
    await fileTools.write(rel("listed.txt"), "x");
    const result = await fileTools.list(rel("."));
    assert.ok(result.includes("listed.txt"));
  });

  test("replace", async () => {
    const filePath = rel("replace_test.txt");
    await fileTools.write(filePath, "original content");
    await fileTools.replace(filePath, "original", "replaced");
    assert.strictEqual(await fileTools.read(filePath), "replaced content");
  });

  test("replace rejects ambiguous matches", async () => {
    const filePath = rel("replace_ambiguous.txt");
    await fileTools.write(filePath, "dup dup");
    await assert.rejects(() => fileTools.replace(filePath, "dup", "x"), /Multiple results/);
  });

  /** @type {Array<[string, (file: string) => Promise<void>]>} */
  const edits = [
    ["replace", (file) => fileTools.replace(file, "total: 1", "total: 2")],
    ["sed", (file) => fileTools.sed(file, "total: \\d", "total: 2")],
  ];
  edits.forEach(([name, edit]) => {
    test(`${name} refuses a file in another encoding instead of damaging its accents`, async () => {
      const file = path.join(testDir, `latin1_${name}.txt`);
      const original = Buffer.from("Año del señor\ntotal: 1\n", "latin1");
      await fs.writeFile(file, original);
      await assert.rejects(() => edit(rel(`latin1_${name}.txt`)), /not UTF-8 and was not changed/);
      assert.deepEqual(await fs.readFile(file), original);
    });

    test(`${name} keeps every other byte of a UTF-8 file, including its BOM`, async () => {
      const file = path.join(testDir, `utf8_${name}.txt`);
      await fs.writeFile(file, "\ufeffAño 🦊\r\ntotal: 1\r\n");
      await edit(rel(`utf8_${name}.txt`));
      assert.deepEqual(await fs.readFile(file), Buffer.from("\ufeffAño 🦊\r\ntotal: 2\r\n"));
    });
  });

  test("read shows text in another encoding with a warning and rejects binary files", async () => {
    await fs.writeFile(path.join(testDir, "latin1.txt"), Buffer.from("Año del señor\n", "latin1"));
    const text = await fileTools.read(rel("latin1.txt"));
    assert.match(text, /^\[warning\] Not UTF-8/);
    assert.ok(text.endsWith("\nAño del señor\n"));
    await fs.writeFile(path.join(testDir, "image.png"), Buffer.from("89504e470d0a1a0a0000000d", "hex"));
    await assert.rejects(() => fileTools.read(rel("image.png")), /Binary file/);
  });

  test("concat appends source file contents and leaves source intact", async () => {
    const filePath = rel("concat_test.txt");
    const sourcePath = rel("concat_source.txt");
    await fileTools.write(filePath, "first ");
    await fileTools.write(sourcePath, "second");
    await fileTools.concat(filePath, sourcePath);
    assert.strictEqual(await fileTools.read(filePath), "first second");
    assert.strictEqual(await fileTools.read(sourcePath), "second");
  });

  test("concat validates source and size before changing destination", async () => {
    const destination = rel("concat_unchanged.txt");
    await fileTools.write(destination, "original");
    await assert.rejects(() => fileTools.concat(destination, rel("missing.txt")), /ENOENT/);
    await assert.rejects(() => fileTools.concat(destination, destination), /itself/);
    const source = rel("concat_large.txt");
    await fileTools.write(source, "x".repeat(100 * 1024));
    await assert.rejects(() => fileTools.concat(destination, source), /too large/);
    assert.strictEqual(await fileTools.read(destination), "original");
  });

  test("copy", async () => {
    const src = rel("copy_src.txt");
    const dest = rel("copy_dest.txt");
    await fileTools.write(src, "copy me");
    await fileTools.copy(src, dest);
    assert.strictEqual(await fileTools.read(dest), "copy me");
  });

  test("rename", async () => {
    const oldPath = rel("rename_old.txt");
    const newPath = rel("rename_new.txt");
    await fileTools.write(oldPath, "move me");
    await fileTools.rename(oldPath, newPath);
    assert.strictEqual(await fileTools.read(newPath), "move me");
  });

  test("remove deletes a file", async () => {
    const filePath = rel("remove_me.txt");
    await fileTools.write(filePath, "bye");
    await fileTools.remove(filePath);
    await assert.rejects(() => fileTools.read(filePath), /ENOENT/);
  });
});

describe("fileTools.read by lines", () => {
  let testDir;

  before(async () => {
    testDir = await fs.mkdtemp(path.join(process.cwd(), "tests", "tmp-read-"));
  });

  after(async () => {
    await fs.rm(testDir, { recursive: true, force: true });
  });

  /**
   * Creates a file and reads it.
   * @param {string|Buffer} content - File contents.
   * @param {...number} range - First and last line.
   * @returns {Promise<string>} Answer.
   */
  const read = async (content, ...range) => {
    const file = path.join(testDir, "file.txt");
    await fs.writeFile(file, content);
    return fileTools.read(path.relative(process.cwd(), file), ...range);
  };

  test("gives only the lines asked for, and says how many there are", async () => {
    assert.strictEqual(await read("a\nb\nc\nd\n", 2, 3), "[Lines 2-3 of 4.]\nb\nc");
    assert.strictEqual(await read("a\nb\nc\nd\n", 3), "[Lines 3-4 of 4.]\nc\nd");
    assert.strictEqual(await read("a\nb\nc\nd", 4, 900), "[Lines 4-4 of 4.]\nd");
    assert.strictEqual(await read("a\nb\n\n", undefined, 3), "[Lines 1-3 of 3.]\na\nb\n");
    assert.strictEqual(await read("a\r\nb\r\nc", 1, 2), "[Lines 1-2 of 3.]\na\r\nb\r");
    await assert.rejects(read("a\nb\n", 3), /The file has 2 lines/);
    await assert.rejects(read("a\nb\n", 2, 1), /cannot go before/);
  });

  test("a file of up to 30,000 characters comes exactly as it is", async () => {
    const content = "x\n".repeat(15_000);
    assert.strictEqual(await read(content), content);
    assert.match(
      await read(`${content}y`),
      /^\[Lines 1-15000 of 15001\. Go on with read\(".*file\.txt", 15001\)\.\]\nx\n/,
    );
  });

  test("a long file can be read complete by following the answers", async () => {
    const lines = Array.from({ length: 9000 }, (_, index) => `${index} ${"ñ".repeat(index % 60)}`);
    const parser = new SmartToolParser();
    const parts = [];
    let answer = await read(`${lines.join("\n")}\n`);
    for (let next = /Go on with (read\(.*\))\./.exec(answer); next; next = /Go on with (read\(.*\))\./.exec(answer)) {
      parts.push(answer);
      const { data } = parser.parseCall(next[1]);
      answer = await fileTools.read(data.args.path, data.args.from, data.args.to);
    }
    parts.push(answer);
    assert.ok(parts.length > 8);
    parts.forEach((part) => assert.ok(part.length < 30_200));
    assert.deepStrictEqual(
      parts.flatMap((part) => part.split("\n").slice(1)),
      lines,
    );
  });

  test("a long range keeps its end in the next call", async () => {
    assert.match(
      await read(`${"y".repeat(99)}\n`.repeat(1000), 101, 900),
      /Go on with read\(".*file\.txt", 401, 900\)\.\]\ny/,
    );
  });

  test("a line that does not fit is cut, and the following ones can still be read", async () => {
    const content = `short\n!${"🦊".repeat(45_000)}\nend\n`;
    assert.match(await read(content), /^\[Lines 1-1 of 3\. Go on with read\(".*", 2\)\.\]\nshort$/);
    const [notice, text] = (await read(content, 2)).split("\n");
    assert.match(
      notice,
      /^\[Lines 2-2 of 3\. Line 2 has 90001 characters, and only its beginning follows\. Go on with .*, 3\)/,
    );
    assert.strictEqual(text.length, 30_000);
    assert.ok(text.isWellFormed());
  });

  test("the warning about the encoding does not count as a line", async () => {
    const [warning, ...rest] = (await read(Buffer.from("uno\na\xf1o\ntres\n", "latin1"), 2, 2)).split("\n");
    assert.match(warning, /^\[warning\] Not UTF-8/);
    assert.deepStrictEqual(rest, ["[Lines 2-2 of 3.]", "año"]);
  });

  test("a file that would take too much memory is refused, with an alternative", async () => {
    const file = path.join(testDir, "huge.txt");
    await fs.writeFile(file, "");
    await fs.truncate(file, 21 * 1024 * 1024);
    await assert.rejects(
      fileTools.read(path.relative(process.cwd(), file), 1, 2),
      /File too large: 21\.0 MB\. Use tail/,
    );
  });
});

describe("fileTools.tail contract", () => {
  let testDir;

  before(async () => {
    testDir = await fs.mkdtemp(path.join(process.cwd(), "tests", "tmp-tail-"));
  });

  after(async () => {
    await fs.rm(testDir, { recursive: true, force: true });
  });

  /**
   * Maps a fixture name to a path relative to the project root.
   * @param {string} name - File name inside the fixture directory.
   * @returns {string} Path relative to the working directory.
   */
  const rel = (name) => path.relative(process.cwd(), path.join(testDir, name));

  /**
   * Writes content and returns its tail. A per-case file keeps cases
   * independent of each other and of execution order.
   * @param {string} name - File name inside the fixture directory.
   * @param {string} content - Content to write.
   * @param {number} count - Number of trailing lines wanted.
   * @returns {Promise<string>} The tailed content.
   */
  const tailOf = async (name, content, count) => {
    const filePath = rel(name);
    await fileTools.write(filePath, content);
    return fileTools.tail(filePath, count);
  };

  test("file with a final newline", async () => {
    const result = await tailOf("final-newline.txt", "line1\nline2\nline3\nline4\nline5\n", 2);
    assert.strictEqual(result, "line4\nline5");
  });

  test("file without a final newline", async () => {
    const result = await tailOf("no-final-newline.txt", "line1\nline2\nline3\nline4\nline5", 2);
    assert.strictEqual(result, "line4\nline5");
  });

  test("empty file", async () => {
    assert.strictEqual(await tailOf("empty.txt", "", 2), "");
  });

  test("file containing only a newline", async () => {
    assert.strictEqual(await tailOf("only-newline.txt", "\n", 2), "");
  });

  test("preserves consecutive empty lines", async () => {
    assert.strictEqual(await tailOf("empty-lines.txt", "\n\n", 2), "\n");
    assert.strictEqual(await tailOf("empty-last-line.txt", "first\n\n", 2), "first\n");
  });

  test("returns an empty final line after a large prefix", async () => {
    const filePath = path.join(testDir, "large-empty-last-line.txt");
    await fs.writeFile(filePath, `${"x".repeat(300000)}\n\n`, "utf8");

    assert.strictEqual(await fileTools.tail(rel("large-empty-last-line.txt"), 1), "");
    await assert.rejects(() => fileTools.tail(rel("large-empty-last-line.txt"), 2), /Tail result too large/);
  });

  test("single line without newline", async () => {
    assert.strictEqual(await tailOf("single.txt", "only", 3), "only");
  });

  test("single line with newline", async () => {
    assert.strictEqual(await tailOf("single-nl.txt", "only\n", 3), "only");
  });

  test("count larger than available lines", async () => {
    const result = await tailOf("few.txt", "a\nb\nc\n", 10);
    assert.strictEqual(result, "a\nb\nc");
  });

  test("count of one", async () => {
    assert.strictEqual(await tailOf("one.txt", "a\nb\nc\n", 1), "c");
  });

  test("count of zero or negative yields empty", async () => {
    assert.strictEqual(await tailOf("zero.txt", "a\nb\n", 0), "");
    assert.strictEqual(await tailOf("negative.txt", "a\nb\n", -3), "");
  });

  test("non-numeric count is rejected", async () => {
    const filePath = rel("bad-count.txt");
    await fileTools.write(filePath, "a\n");
    await assert.rejects(() => fileTools.tail(filePath, "not-a-number"), /tail must be a number/);
  });

  test("file larger than the read window returns complete lines", async () => {
    // Written with fs directly: FileTools.write rejects content over
    // FILE_SIZE_LIMIT and this is a read-path test. The requested lines lie
    // beyond the first 64 KiB window, so the window must actually grow.
    const filePath = path.join(testDir, "large.txt");
    const penultimate = "y".repeat(70 * 1024);
    const content = `first\n${penultimate}\nlast\n`;
    await fs.writeFile(filePath, content, "utf8");

    const result = await fileTools.tail(rel("large.txt"), 2);
    assert.strictEqual(result, `${penultimate}\nlast`);
  });

  test("line longer than one chunk is returned intact", async () => {
    const filePath = path.join(testDir, "longline.txt");
    const line = "w".repeat(90 * 1024);
    await fs.writeFile(filePath, `head\n${line}\n`, "utf8");

    const result = await fileTools.tail(rel("longline.txt"), 1);
    assert.strictEqual(result.length, line.length);
    assert.strictEqual(result, line);
  });

  test("line exceeding the output limit is rejected without buffering the file", async () => {
    const filePath = path.join(testDir, "toolong.txt");
    await fs.writeFile(filePath, `head\n${"z".repeat(200 * 1024)}`, "utf8");
    await assert.rejects(() => fileTools.tail(rel("toolong.txt"), 1), /Tail result too large/);
  });

  test("large newline-free file is rejected", async () => {
    const filePath = path.join(testDir, "nonewlines.txt");
    await fs.writeFile(filePath, "A".repeat(4 * 1024 * 1024), "utf8");
    await assert.rejects(() => fileTools.tail(rel("nonewlines.txt"), 1), /Tail result too large/);
  });
});

test("literal replacement preserves all dollar forms, Unicode and newlines and rejects ambiguous search", async (t) => {
  const directory = await fs.mkdtemp(path.join(process.cwd(), "tmp-literal-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "content.txt");
  const tools = new FileTools();
  const replacement = "$$ $& $` $' café 🦊\nsecond line";
  await fs.writeFile(file, "before TOKEN after");
  await tools.replace(file, "TOKEN", replacement);
  assert.equal(await fs.readFile(file, "utf8"), `before ${replacement} after`);
  const originals = ["absent", "TOKEN TOKEN"];
  for (let index = 0; index < originals.length; index += 1) {
    const original = originals[index];
    await fs.writeFile(file, original);
    await assert.rejects(tools.replace(file, "TOKEN", replacement));
    assert.equal(await fs.readFile(file, "utf8"), original);
  }
});
