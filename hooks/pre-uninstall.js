#!/usr/bin/env node
/** Stop the browser's display services before the component is removed. */

import { stopDisplay } from '../src/lib/display.js';

console.log('[pre-uninstall] Stopping display services...');
try {
  await stopDisplay();
  console.log('[pre-uninstall] Display services stopped.');
} catch (err) {
  console.error(`[pre-uninstall] ${err.message}`);
  process.exitCode = 1;
}
