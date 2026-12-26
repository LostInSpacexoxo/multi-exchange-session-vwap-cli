#!/usr/bin/env node
import { command } from "./command.js";
import { InputError } from "./math.js";
try {
  console.log(await command(process.argv.slice(2)));
} catch (error) {
  console.error(
    error instanceof InputError
      ? error.message
      : "Command failed. Check options and venue availability.",
  );
  process.exitCode = 1;
}
