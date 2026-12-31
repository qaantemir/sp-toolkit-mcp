#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server';
import { diagnose } from './cli';

const args = process.argv.slice(2);
if (args.length) {
  const { status, output } = await diagnose(args, process.env);
  process.exitCode = status;
  if (typeof output !== 'string') console.log(JSON.stringify(output));
  else if (status) console.error(output);
  else console.log(output);
} else try {
  await createServer(process.env).connect(new StdioServerTransport());
} catch {
  console.error('START_FAILED');
  process.exitCode = 1;
}
