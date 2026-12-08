#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';

const command = path.basename(process.argv[1]);
const args = process.argv.slice(2);
if (command === 'vncpasswd') {
  if (process.env.FAIL_VNCPASSWD === '1') process.exit(1);
  fs.readFileSync(0);
  process.stdout.write(Buffer.alloc(8, 1));
} else if (command === 'pm2') {
  const statePath = path.join(process.env.PM2_HOME, 'processes.json');
  const processes = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  if (args[0] === 'jlist') {
    console.log(JSON.stringify(processes));
  } else {
    fs.appendFileSync(path.join(process.env.PM2_HOME, 'calls.jsonl'),
      JSON.stringify(args) + '\n');
    if (args[0] === 'start') {
      const name = args[args.indexOf('--name') + 1];
      processes.push({ name, pm2_env: { status: 'online' } });
      fs.writeFileSync(statePath, JSON.stringify(processes));
    } else if (args[0] === 'delete') {
      if (args[1] === process.env.FAIL_PM2_DELETE) {
        console.error('PM2 could not delete the process');
        process.exit(1);
      }
      fs.writeFileSync(statePath, JSON.stringify(processes.filter(entry => entry.name !== args[1])));
    } else {
      process.exit(1);
    }
  }
}
