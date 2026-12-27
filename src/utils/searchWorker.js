import { parentPort, workerData } from "node:worker_threads";
import { searchFiles } from "./textSearch.js";

// Some regular expressions never end. Here they can be stopped, and the terminal keeps working.
parentPort?.postMessage(await searchFiles(workerData));
