# How an agent changes Paser Mini

This does not explain the program, but how an agent changes it. The commands and conventions are in
[`AGENTS.md`](../AGENTS.md), and the checks in [development and quality checks](development.md).

**The idea:** the folder of the maintainer stays on `main` while the agent works. Their `paser-mini` command runs the
code that is there, so a half-done change would fail for them, in any project. Everything happens in temporary
copies, and only what is tested and approved reaches `main`.

## The copies

The repository is not cloned. There are three kinds of copies, all in a temporary folder:

| Copy | How it is made | What it is for |
| --- | --- | --- |
| Work | `git worktree add -b BRANCH FOLDER main` | Writing the change |
| Check | `git archive COMMIT`, extracted | Running every check on an exact commit, while the work copy is still being edited |
| Break | The loose files, in three folders | Finding out whether the tests are useful |

The work copy is another folder of the same repository, not a separate one. Its commits are already in the repository
of the maintainer, so there is nothing to bring or send.

The dependencies are not copied: each folder has a link to the `node_modules` of the maintainer. The copies are deleted
at the end, and the branches stay.

## Step by step

1. **Resume.** Read the notes of the last session, the state of git, the open pull requests and `TODO.md`.
2. **Choose.** Fixing, simplifying, testing and documenting need no permission. A new feature is proposed, and waits
   for an answer.
3. **Reproduce.** Before changing anything, make the failure happen with the real code, in a temporary project, with
   fake keys and a local server that acts as the provider. If it depends on how a provider answers, look for real
   answers in its documentation or in public reports.
4. **Open the branch,** in the work copy.
5. **Change.** The smallest change that solves it, with a test that fails without it. Then the `CHANGELOG.md`, the
   documentation and the history. While editing, run only the tests of what changes:

   ```bash
   node scripts/test.js tests/name.test.js
   npx eslint src/file.js
   npx prettier --check .
   ```

6. **See it as a person does.** Open the real application in a simulated terminal (`tests/terminalHarness.js`), with a
   simulated model, and read the screen. It often shows what the tests do not: a repeated notice, or a text that is
   hard to understand.
7. **Break it on purpose.** Remove or invert each protection of the new code, one at a time, and run the tests. If none
   fails, a test is missing: write it.
8. **Commit.** One commit for each task, each in its own branch. If one needs another, its branch starts from that one.
9. **Run the complete checks** on the check copy: format, lint, types and tests with coverage, the same as CI. On a
   computer with little memory, run nothing else meanwhile. If there are several branches, repeat them on each one.
10. **Ask for permission.** Until here, everything is only on the computer of the maintainer. Say what changed and what
    could not be checked, and ask before pushing.
11. **Integrate.** Open one pull request for each branch and integrate them in order. For each one: rebase it on the new
    `main`, check that the code did not change, wait for CI and merge it with rebase. At the end, compare `main` with
    what was tested.
12. **Tidy up.** Update the folder of the maintainer, delete the branches and the copies, and leave the notes for the
    next session.

To change a line of a document, skip steps 3, 6, 7 and 9: the format, the documentation test and CI are enough.

## What needs permission

- Pushing, integrating or deleting branches.
- Adding new features.
- Using the keys of the maintainer.
- Closing a program that the agent did not open.

## What this does not guarantee

- **The models are simulated.** When everything passes, it does not say how a real one behaves. Only a run with real
  keys shows that.
- **The tests check what somebody thought of.** Breaking the code finds gaps, but not all of them.
