import fs from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

/** Variable that every process of a command inherits, also when it loses its parent. */
export const COMMAND_ID = "PASER_MINI_COMMAND";

const POLL_MS = 10;

/**
 * Reads a file of a process.
 * @param {string} pid - Process identifier.
 * @param {string} name - File inside /proc.
 * @returns {string} Contents, or nothing if the process has ended or belongs to another user.
 */
function readProc(pid, name) {
  try {
    return fs.readFileSync(`/proc/${pid}/${name}`, "latin1");
  } catch {
    return "";
  }
}

/**
 * @param {string} pid - Process identifier.
 * @returns {{pid: string, parent: string}|null} The process, or nothing if it has ended.
 */
function readProcess(pid) {
  const stat = readProc(pid, "stat");
  // The name of the program goes first, between parentheses, and can contain anything.
  const [state, parent] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return stat && state !== "Z" ? { pid, parent } : null;
}

/**
 * Lists the living processes of the system.
 * @returns {Array<{pid: string, parent: string}>} Processes, or none if the system has no /proc.
 */
function allProcesses() {
  let pids;
  try {
    pids = fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name));
  } catch {
    return [];
  }
  return pids.map(readProcess).filter((entry) => entry !== null);
}

/**
 * Finds the living processes of a command: the ones that inherited its identifier and all their descendants.
 * @param {string} id - Value of COMMAND_ID in the command.
 * @returns {number[]} Process identifiers, each one after its parent.
 */
export function findProcesses(id) {
  const all = allProcesses();
  const children = Map.groupBy(all, ({ parent }) => parent);
  const mark = `${COMMAND_ID}=${id}`;
  const marked = new Set(
    all.map(({ pid }) => pid).filter((pid) => readProc(pid, "environ").split("\0").includes(mark)),
  );
  const found = new Set();
  /** @param {{pid: string}} entry - Process to add before its descendants. */
  const add = ({ pid }) => {
    if (found.has(pid)) return;
    found.add(pid);
    children.get(pid)?.forEach(add);
  };
  all.filter(({ pid, parent }) => marked.has(pid) && !marked.has(parent)).forEach(add);
  return Array.from(found, Number);
}

/**
 * Sends a signal to every process of a command. Parents go first: a shell that outlives its current
 * program would start the next one of the line.
 * @param {string} id - Value of COMMAND_ID in the command.
 * @param {"SIGTERM"|"SIGKILL"} signal - Signal to send.
 * @returns {number[]} Processes found.
 */
export function signalProcesses(id, signal) {
  const pids = findProcesses(id);
  pids.forEach((pid) => {
    try {
      process.kill(pid, signal);
    } catch {
      // It has just ended, or it belongs to another user.
    }
  });
  return pids;
}

/**
 * Waits for some processes to end, which takes a moment even after SIGKILL.
 * @param {number[]} pids - Process identifiers.
 * @param {number} timeoutMs - Limit, for the ones that cannot be stopped.
 * @returns {Promise<void>}
 */
export async function waitForEnd(pids, timeoutMs) {
  const running = pids.filter((pid) => readProcess(String(pid)));
  if (!running.length || timeoutMs <= 0) return;
  await sleep(POLL_MS);
  await waitForEnd(running, timeoutMs - POLL_MS);
}
