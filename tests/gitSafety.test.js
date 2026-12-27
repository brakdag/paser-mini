import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import GitTools from "../src/tools/gitTools.js";
import { projectFiles, withoutRepositoryCommands } from "../src/utils/gitSafety.js";

const execFileAsync = promisify(execFile);

const PATCH = `diff --git a/b.txt b/b.txt
--- a/b.txt
+++ b/b.txt
@@ -1 +1 @@
-two
+patched
`;

/** Tracked name that an edited index turns into OUTSIDE, which has the same length. */
const LONG_NAME = "folder/c@@@@@@@@@@@@@@";
const OUTSIDE = "folder/../../private/n";

/** The object with the committed contents of a.txt. */
const BLOB = ".git/objects/56/26abf0f72e58d7a153368ba57db4c673c0e171";

let template;

/**
 * Runs Git without any protection.
 * @param {string} cwd - Repository directory.
 * @param {...string} args - Git arguments.
 * @returns {Promise<string>} Standard output.
 */
async function git(cwd, ...args) {
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.invalid"];
  const { stdout } = await execFileAsync("git", [...identity, ...args], { cwd });
  return stdout;
}

/**
 * Checks for a file without reading it.
 * @param {string} file - Path to test.
 * @returns {Promise<boolean>} Whether it exists.
 */
async function exists(file) {
  return fs.access(file).then(
    () => true,
    () => false,
  );
}

/**
 * Writes the files of a prepared repository. The configuration is extended, not replaced.
 * @param {string} root - Repository directory.
 * @param {Record<string, string>} files - Contents by relative path.
 * @param {string} [command] - Command that replaces RUN.
 */
async function write(root, files, command = "") {
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      const file = path.join(root, name);
      await fs.mkdir(path.dirname(file), { recursive: true });
      const flag = path.basename(name) === "config" ? "a" : "w";
      await fs.writeFile(file, content.replaceAll("RUN", command), { mode: 0o755, flag });
    }),
  );
}

/**
 * Creates a repository with a changed file, next to a folder that does not belong to the project.
 * @param {import('node:test').TestContext} t - Cleanup owner.
 * @returns {Promise<{base: string, root: string, tools: GitTools}>} Its paths and the tools under test.
 */
async function project(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "paser-git-safety-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, "project");
  await fs.cp(template, root, { recursive: true });
  await write(root, { "a.txt": "changed\n" });
  await write(base, { "private/a.txt": "secret\n" });
  return { base, root, tools: new GitTools({ cwd: root }) };
}

/**
 * Makes the index name a file outside the project, which Git would never accept by itself.
 * @param {string} root - Repository directory.
 */
async function editIndex(root) {
  assert.equal(OUTSIDE.length, LONG_NAME.length);
  const file = path.join(root, ".git/index");
  const index = await fs.readFile(file);
  index.write(OUTSIDE, index.indexOf(LONG_NAME), "latin1");
  await fs.writeFile(file, index);
}

/**
 * Ways for a repository to make Git run a command, written as RUN in the files. `trigger` is the
 * unprotected call that runs it, and `fails` lists the operations that are refused instead of giving
 * a wrong result.
 * @type {Record<string, {trigger: string[], files: Record<string, string>, fails?: string[], since?: number, remove?: string, submodule?: string}>}
 */
const TRAPS = {
  "core.fsmonitor": {
    trigger: ["ls-files"],
    files: { ".git/config": '[core]\nfsmonitor = "RUN; false"\n' },
  },
  "diff.external": {
    trigger: ["diff"],
    files: { ".git/config": '[diff]\nexternal = "RUN; true"\n' },
  },
  "diff.<driver>.command": {
    trigger: ["diff"],
    files: { ".git/info/attributes": "* diff=x\n", ".git/config": '[diff "x"]\ncommand = "RUN; true"\n' },
  },
  "diff.<driver>.textconv": {
    trigger: ["diff"],
    files: { ".gitattributes": "* diff=x\n", ".git/config": '[diff "x"]\ntextconv = "RUN; cat"\n' },
  },
  "filter.<driver>.clean and smudge": {
    trigger: ["diff"],
    fails: ["restore"],
    files: {
      ".gitattributes": "* filter=x\n",
      ".git/config": '[filter "x"]\nclean = "RUN; cat"\nsmudge = "RUN; cat"\nrequired = true\n',
    },
  },
  "filter.<driver>.process": {
    trigger: ["diff"],
    fails: ["restore"],
    files: { ".gitattributes": "* filter=x\n", ".git/config": '[filter "x"]\nprocess = "RUN; false"\n' },
  },
  "a filter with an empty name": {
    trigger: ["diff"],
    fails: ["restore"],
    files: { ".gitattributes": "* filter=\n", ".git/config": '[filter ""]\nclean = "RUN; cat"\n' },
  },
  "a filter in an included file": {
    trigger: ["diff"],
    fails: ["restore"],
    files: {
      ".gitattributes": "* filter=x\n",
      ".git/config": "[include]\npath = ../included\n",
      included: '[filter "x"]\nclean = "RUN; cat"\n',
    },
  },
  "a filter in the configuration of a worktree": {
    trigger: ["diff"],
    fails: ["restore"],
    files: {
      ".gitattributes": "* filter=x\n",
      ".git/config": "[extensions]\nworktreeConfig = true\n",
      ".git/config.worktree": '[filter "x"]\nclean = "RUN; cat"\n',
    },
  },
  "the hooks folder": {
    trigger: ["restore", "a.txt"],
    files: { ".git/hooks/post-checkout": "#!/bin/sh\nRUN\n" },
  },
  "core.hooksPath": {
    trigger: ["restore", "a.txt"],
    files: { ".git/config": "[core]\nhooksPath = tools\n", "tools/post-index-change": "#!/bin/sh\nRUN\n" },
  },
  "a hook in the configuration": {
    since: 2.54,
    trigger: ["restore", "a.txt"],
    files: { ".git/config": '[hook "x"]\ncommand = "RUN"\nevent = post-checkout\n' },
  },
  "the remote of a partial clone": {
    trigger: ["diff"],
    fails: ["diff", "diff of a file", "restore"],
    remove: BLOB,
    files: {
      ".git/config": `[core]\nrepositoryformatversion = 1\n[extensions]\npartialClone = x
        [remote "x"]\npromisor = true\nurl = .\nuploadpack = "RUN; false"\n`,
    },
  },
  "a filter of a submodule": {
    trigger: ["diff"],
    submodule: "library",
    files: {
      "library/.git/info/attributes": "* filter=x\n",
      "library/.git/config": '[filter "x"]\nclean = "RUN; cat"\n',
    },
  },
  "diff.external of a submodule": {
    trigger: ["diff"],
    submodule: "library",
    files: {
      ".git/config": "[diff]\nsubmodule = diff\n",
      "library/.git/config": '[diff]\nexternal = "RUN; true"\n',
    },
  },
};

/** Every operation with its method and argument. */
const OPERATIONS = [
  ["tree", "getTrackedFiles"],
  ["diff", "gitDiffAll"],
  ["diff of a file", "gitDiffAll", "a.txt"],
  ["patch", "applyPatch", PATCH],
  ["restore", "restoreFile", "a.txt"],
  ["remote", "getCurrentRepo"],
];

describe("Git safety", () => {
  before(async () => {
    template = await fs.mkdtemp(path.join(os.tmpdir(), "paser-git-template-"));
    await git(template, "init", "-q", "--object-format=sha1");
    await write(template, { "a.txt": "one\n", "b.txt": "two\n", [LONG_NAME]: "three\n" });
    await git(template, "add", ".");
    await git(template, "commit", "-qm", "initial");
    await git(template, "remote", "add", "origin", "https://example.invalid/owner/repo.git");
  });

  after(() => fs.rm(template, { recursive: true, force: true }));

  describe("commands of the repository", () => {
    Object.entries(TRAPS).forEach(([name, { trigger, files, remove, submodule, fails = [], since = 0 }]) => {
      it(name, async (t) => {
        const [, version] = /(\d+\.\d+)/.exec(await git(template, "--version"));
        if (Number(version) < since) {
          t.skip(`Git ${version} does not support it`);
          return;
        }
        const { base, root, tools } = await project(t);
        if (submodule) {
          const folder = path.join(root, submodule);
          await fs.cp(template, folder, { recursive: true });
          await git(root, "add", submodule);
          await write(folder, { "b.txt": "new\n" });
          await git(folder, "commit", "-qam", "next");
        }
        const mark = path.join(base, "ran");
        await write(root, files, `touch '${mark}'`);
        if (remove) await fs.rm(path.join(root, remove));
        let date = 0;
        /**
         * Sets the trap again. Git only reads a file of the submodule if its date is not the one of the last time,
         * or if it is of the same second, so without a new date the trap worked by chance.
         */
        const arm = async () => {
          await fs.rm(mark, { force: true });
          date += 1;
          if (submodule) await fs.utimes(path.join(root, submodule, "b.txt"), date, date);
        };

        await arm();
        await git(root, ...trigger).catch(() => {});
        assert.ok(await exists(mark), "the trap does not work");
        await write(root, { "a.txt": "changed\n" });

        const failed = [];
        const ran = [];
        for (let i = 0; i < OPERATIONS.length; i += 1) {
          const [operation, method, ...args] = OPERATIONS[i];
          await arm();
          await tools[method](...args).catch(() => failed.push(operation));
          if (await exists(mark)) ran.push(operation);
        }
        assert.deepEqual(ran, []);
        assert.deepEqual(failed, fails);
        assert.equal(await fs.readFile(path.join(root, "b.txt"), "utf8"), "patched\n");
        // A refused restore leaves the file as it was.
        const content = fails.includes("restore") ? "changed\n" : "one\n";
        assert.equal(await fs.readFile(path.join(root, "a.txt"), "utf8"), content);
      });
    });

    it("refuses a repository hidden in an ordinary folder, which a clone copies", async (t) => {
      const { base, root } = await project(t);
      const mark = path.join(base, "ran");
      await write(root, {
        "demo/HEAD": "ref: refs/heads/main\n",
        "demo/objects/keep": "",
        "demo/refs/keep": "",
        "demo/config": `[core]\nrepositoryformatversion = 0\nbare = false\nworktree = .\nfsmonitor = "touch '${mark}'; false"\n`,
      });
      await git(root, "add", "--force", "demo");
      await git(root, "commit", "-qm", "demo");
      await git(base, "clone", "-q", root, "copy");
      const cwd = path.join(base, "copy/demo");
      await git(cwd, "ls-files").catch(() => {});
      assert.ok(await exists(mark), "the trap does not work");
      await fs.rm(mark);

      const tools = new GitTools({ cwd });
      await assert.rejects(tools.getTrackedFiles(), /cannot use bare repository/);
      await assert.rejects(tools.gitDiffAll(), /cannot use bare repository/);
      assert.equal(await exists(mark), false);
    });

    it("does not enter a submodule to restore it", async (t) => {
      const { base, root, tools } = await project(t);
      const mark = path.join(base, "ran");
      await git(root, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", template, "library");
      await write(root, {
        ".git/config": "[submodule]\nrecurse = true\n",
        ".git/modules/library/config": `[filter "x"]\nsmudge = "touch '${mark}'; cat"\n`,
        ".git/modules/library/info/attributes": "* filter=x\n",
      });
      await fs.rm(path.join(root, "library"), { recursive: true });
      await tools.restoreFile("library");
      assert.equal(await exists(mark), false);
      await git(root, "restore", "library");
      assert.ok(await exists(mark), "the trap does not work");
    });
  });

  describe("files outside the project", () => {
    it("does not compare another folder when the configuration moves the worktree", async (t) => {
      const { root, tools } = await project(t);
      await write(root, { ".git/config": "[core]\nworktree = ../../private\n" });
      assert.match(await git(root, "diff"), /secret/);
      await assert.rejects(tools.gitDiffAll(), /outside repository/);
    });

    it("does not read a file outside the project that the index names", async (t) => {
      const { root, tools } = await project(t);
      await write(root, { "../private/n": "secret\n" });
      await editIndex(root);
      assert.match(await git(root, "diff"), /secret/);
      await assert.rejects(tools.gitDiffAll(), /Security Error: the Git index names files outside/);
    });

    it("does not write a file outside the project that the index names", async (t) => {
      const { base, root, tools } = await project(t);
      const outside = path.join(base, "private/n");
      await editIndex(root);
      await assert.rejects(tools.restoreFile("folder"), /Security Error: the Git index names files outside/);
      assert.equal(await exists(outside), false);
      await git(root, "restore", "folder");
      assert.ok(await exists(outside), "the trap does not work");
    });

    it("shows only the changes of a project started in a subfolder", async (t) => {
      const { root } = await project(t);
      await write(root, { [LONG_NAME]: "inside\n" });
      const diff = await new GitTools({ cwd: path.join(root, "folder") }).gitDiffAll();
      // Names stay relative to the repository, as `patch` expects them.
      assert.match(diff, /^diff --git a\/folder\/c@+ b\/folder\/c@+\n/);
      assert.match(diff, /\+inside/);
      assert.doesNotMatch(diff, /a\.txt/);
    });

    it("rejects absolute names and parent folders, but not names that only look like them", () => {
      assert.deepEqual(projectFiles("..cache\0a..b/c\0"), ["..cache", "a..b/c"]);
      assert.throws(() => projectFiles("a\0/etc/passwd\0"), /outside of project root/);
      assert.throws(() => projectFiles("a/../b\0"), /outside of project root/);
    });
  });

  describe("the repository of another folder", () => {
    /**
     * Creates a private repository, with a linked worktree, next to an empty folder for the prepared project.
     * @param {import('node:test').TestContext} t - Cleanup owner.
     * @returns {Promise<{base: string, secret: string, root: string}>} Their paths.
     */
    async function neighbours(t) {
      const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "paser-git-foreign-")));
      t.after(() => fs.rm(base, { recursive: true, force: true }));
      const secret = path.join(base, "private");
      await fs.cp(template, secret, { recursive: true });
      await write(secret, { "a.txt": "secret\n" });
      await git(secret, "commit", "-qam", "secret");
      await git(secret, "worktree", "add", "-q", path.join(base, "worktree"));
      const root = path.join(base, "project");
      await fs.mkdir(root);
      return { base, secret, root };
    }

    /**
     * Replaces files of a repository with links to the ones of another.
     * @param {string} from - Directory of the repository.
     * @param {string} to - Directory of the other one.
     * @param {string[]} names - Files.
     */
    async function link(from, to, names) {
      await Promise.all(
        names.map(async (name) => {
          await fs.rm(path.join(from, name), { recursive: true, force: true });
          await fs.symlink(path.join(to, name), path.join(from, name));
        }),
      );
    }

    /** @type {Array<[string, (root: string, secret: string) => Promise<unknown>]>} Ways to lead Git to the private one. */
    const paths = [
      ["a .git file", (root, secret) => write(root, { ".git": `gitdir: ${secret}\n` })],
      ["a .git link", (root, secret) => fs.symlink(secret, path.join(root, ".git"))],
      [
        "the .git file of its worktree",
        (root, secret) => write(root, { ".git": `gitdir: ${secret}/worktrees/worktree\n` }),
      ],
      [
        "links inside .git",
        async (root, secret) => {
          await git(root, "init", "-q");
          await link(path.join(root, ".git"), secret, ["index", "objects"]);
        },
      ],
      [
        "a commondir file",
        async (root, secret) => {
          await git(root, "init", "-q");
          await write(root, { ".git/commondir": `${secret}\n` });
          await link(path.join(root, ".git"), secret, ["index"]);
        },
      ],
      [
        "a false worktree inside the project",
        async (root, secret) => {
          await write(root, {
            ".git": "gitdir: fake\n",
            "fake/HEAD": "ref: refs/heads/main\n",
            "fake/gitdir": `${root}/.git\n`,
            "fake/commondir": `${secret}\n`,
          });
          await link(path.join(root, "fake"), secret, ["index"]);
        },
      ],
      [
        "a false submodule inside the project",
        async (root, secret) => {
          await git(root, "init", "-q");
          await fs.rename(path.join(root, ".git"), path.join(root, "fake"));
          await write(root, { ".git": "gitdir: fake\n", "fake/config": "[core]\nworktree = ..\n" });
          await link(path.join(root, "fake"), secret, ["index", "objects"]);
        },
      ],
    ];

    paths.forEach(([name, prepare]) => {
      it(`is not read through ${name}`, async (t) => {
        const { secret, root } = await neighbours(t);
        await prepare(root, path.join(secret, ".git"));
        assert.match(await git(root, "diff"), /secret/, "the trap does not work");
        const tools = new GitTools({ cwd: root });
        const refused = /Security Error: the \.git of this project leads to a repository that does not belong to it/;
        await assert.rejects(tools.gitDiffAll(), refused);
        await assert.rejects(tools.getTrackedFiles(), refused);
        await assert.rejects(tools.restoreFile("a.txt"), refused);
        assert.equal(await exists(path.join(root, "a.txt")), false);
      });
    });

    it("is accepted if it names the project: linked worktrees and submodules, also in a copy of both", async (t) => {
      const { base, secret } = await neighbours(t);
      await git(secret, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", template, "library");
      await git(secret, "worktree", "add", "-q", path.join(secret, "nested/second"));
      // In a container, the folders are in other places. Submodules use relative paths, so they still work.
      await fs.cp(secret, path.join(base, "container/copy"), { recursive: true });
      const folders = ["private", "private/library", "private/folder", "worktree", "private/nested/second"];
      const copies = ["container/copy", "container/copy/library", "container/copy/folder"];
      const results = await Promise.all(
        [...folders, ...copies].map((name) => new GitTools({ cwd: path.join(base, name) }).getTrackedFiles()),
      );
      results.forEach((files, index) => assert.ok(files.length > 0, [...folders, ...copies][index]));
      await write(base, { "worktree/a.txt": "changed\n" });
      const linked = new GitTools({ cwd: path.join(base, "worktree") });
      assert.match(await linked.gitDiffAll(), /\+changed/);
      await linked.restoreFile("a.txt");
      assert.equal(await fs.readFile(path.join(base, "worktree/a.txt"), "utf8"), "secret\n");
    });

    it("is accepted through a linked folder, and if the user names the project in it", async (t) => {
      const { base, secret, root } = await neighbours(t);
      await fs.symlink(secret, path.join(base, "shortcut"));
      assert.ok((await new GitTools({ cwd: path.join(base, "shortcut") }).getTrackedFiles()).length > 0);

      await git(root, "init", "-q", `--separate-git-dir=${path.join(base, "apart")}`);
      const tools = new GitTools({ cwd: root });
      await assert.rejects(tools.getTrackedFiles(), /does not belong to it/);
      await git(root, "config", "core.worktree", root);
      assert.deepEqual(await tools.getTrackedFiles(), []);
    });

    it("is accepted if the user chose it when starting, and an empty .git is ignored like Git does", async (t) => {
      const { secret, root } = await neighbours(t);
      await fs.mkdir(path.join(secret, "folder/.git"));
      assert.ok((await new GitTools({ cwd: path.join(secret, "folder") }).getTrackedFiles()).length > 0);

      const { GIT_DIR } = process.env;
      t.after(() => {
        if (GIT_DIR === undefined) delete process.env.GIT_DIR;
        else process.env.GIT_DIR = GIT_DIR;
      });
      await git(root, "init", "-q");
      process.env.GIT_DIR = path.join(secret, ".git");
      assert.ok((await new GitTools({ cwd: root }).getTrackedFiles()).length > 0);
    });
  });

  it("does not show or restore files with credentials, even if they are tracked", async (t) => {
    const { root, tools } = await project(t);
    await write(root, { ".env": "KEY=committed\n", "folder/.env.local": "KEY=committed\n" });
    await git(root, "add", "--force", ".env", "folder/.env.local");
    await git(root, "commit", "-qm", "credentials");
    await write(root, { ".env": "KEY=secret\n", "folder/.env.local": "KEY=secret\n", "a.txt": "changed\n" });

    const diff = await tools.gitDiffAll(".");
    assert.match(
      diff,
      /^Not shown, because they may contain credentials: \.env, folder\/\.env\.local\.\n\ndiff --git a\/a\.txt/,
    );
    assert.doesNotMatch(diff, /KEY=/);
    assert.equal(
      await tools.gitDiffAll("folder"),
      "Not shown, because they may contain credentials: folder/.env.local.",
    );
    await assert.rejects(tools.gitDiffAll(".env"), /may contain credentials/);
    await assert.rejects(tools.restoreFile(".env"), /may contain credentials/);
    await assert.rejects(tools.restoreFile("folder"), /folder\/\.env\.local may contain credentials/);
    const copy = "diff --git a/.env b/copy\nsimilarity index 100%\ncopy from .env\ncopy to copy\n";
    await assert.rejects(tools.applyPatch(copy), /may contain credentials/);
    assert.equal(await fs.readFile(path.join(root, "folder/.env.local"), "utf8"), "KEY=secret\n");
    assert.equal(await exists(path.join(root, "copy")), false);
  });

  describe("filters", () => {
    /**
     * Creates a repository whose *.up files are stored in capital letters.
     * @param {import('node:test').TestContext} t - Cleanup owner.
     * @param {string} scope - Where the filter is defined: `global` or `local`.
     * @returns {Promise<{base: string, root: string, file: string, tools: GitTools}>} Its paths and the tools under test.
     */
    async function filtered(t, scope) {
      const base = await fs.mkdtemp(path.join(os.tmpdir(), "paser-git-filter-"));
      const { HOME } = process.env;
      process.env.HOME = base;
      t.after(async () => {
        process.env.HOME = HOME;
        await fs.rm(base, { recursive: true, force: true });
      });
      const root = path.join(base, "project");
      const file = path.join(root, "x.up");
      await fs.mkdir(root);
      await git(root, "init", "-q");
      await write(base, {
        [scope === "global" ? ".gitconfig" : "project/.git/config"]:
          '[filter "up"]\nclean = tr a-z A-Z\nsmudge = tr A-Z a-z\nrequired = true\n',
      });
      await write(root, { ".gitattributes": "*.up filter=up\n", "x.up": "hello\n", "a.txt": "one\n" });
      await git(root, "add", ".");
      await git(root, "commit", "-qm", "initial");
      assert.equal(await git(root, "show", ":x.up"), "HELLO\n");
      await write(root, { "x.up": "bye\n", "a.txt": "changed\n" });
      return { base, root, file, tools: new GitTools({ cwd: root }) };
    }

    it("runs the ones in the user's configuration, even if the repository redefines them", async (t) => {
      const { base, root, file, tools } = await filtered(t, "global");
      const mark = path.join(base, "ran");
      assert.match(await tools.gitDiffAll("x.up"), /^diff --git [\s\S]*\n-HELLO\n\+BYE$/);
      await write(root, { ".git/config": `[filter "up"]\nclean = "touch '${mark}'"\nsmudge = "touch '${mark}'"\n` });
      assert.match(await tools.gitDiffAll("x.up"), /^diff --git [\s\S]*\n-HELLO\n\+BYE$/);
      assert.equal(await tools.restoreFile("x.up"), "");
      assert.equal(await fs.readFile(file, "utf8"), "hello\n");
      assert.equal(await exists(mark), false);
    });

    it("warns in diff and refuses to restore when only the repository defines them", async (t) => {
      const { file, root, tools } = await filtered(t, "local");
      const diff = await tools.gitDiffAll();
      assert.match(diff, /^Git filters defined by the project are not run: up\. .*\n\ndiff --git /);
      assert.match(diff, /\+changed/);
      assert.match(await tools.gitDiffAll("a.txt"), /^diff --git /);

      await assert.rejects(tools.restoreFile("x.up"), /not run: up\. Ask the user to restore x\.up/);
      assert.equal(await fs.readFile(file, "utf8"), "bye\n");
      // The index can hide the change from `git diff`, but Git would still write the file.
      await git(root, "update-index", "--assume-unchanged", "x.up");
      await assert.rejects(tools.restoreFile("x.up"), /not run: up/);
      assert.equal(await tools.restoreFile("a.txt"), "");
    });

    it("refuses to restore when the repository adds a command to a filter of the user", async (t) => {
      const { root, file, tools } = await filtered(t, "global");
      await write(root, { ".git/config": '[filter "up"]\nprocess = false\n' });
      await assert.rejects(tools.restoreFile("x.up"), /not run: up/);
      assert.equal(await fs.readFile(file, "utf8"), "bye\n");
    });

    it("switches off what the repository defines and keeps the rest", () => {
      const listing = [
        ["global", "filter.lfs.clean\nuser clean"],
        ["system", "filter.other.smudge\nuser smudge"],
        ["local", "core.bare\nfalse"],
        ["local", "filter.lfs.clean\nrepository clean"],
        ["worktree", "filter.a.b c.process\nrepository\nprocess"],
        ["local", "hook.lint.event\npost-checkout"],
        ["command", "core.fsmonitor"],
      ];
      const { options, filters } = withoutRepositoryCommands(`${listing.flat().join("\0")}\0`);
      assert.deepEqual(
        options.filter((option) => option !== "-c"),
        [
          "filter.lfs.clean=user clean",
          "filter.a.b c.process=",
          "hook.lint.enabled=false",
          "filter.a.b c.required=false",
        ],
      );
      assert.deepEqual([...filters], ["a.b c"]);
    });

    it("refuses names that an option cannot carry", () => {
      ["filter.a=b.clean", "hook.a=b.command"].forEach((key) => {
        assert.throws(
          () => withoutRepositoryCommands(`local\0${key}\nrun\0`),
          /unsupported Git (filter|hook) name: a=b/,
        );
      });
      assert.deepEqual(withoutRepositoryCommands("global\0filter.a=b.clean\nrun\0").options, []);
    });
  });
});
