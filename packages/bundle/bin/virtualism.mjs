#!/usr/bin/env node
import { runVirtualismCli } from '../lib/index.js';

const exitCode = await runVirtualismCli(process.argv.slice(2));
if (exitCode !== 0) {
  process.exitCode = exitCode;
}
