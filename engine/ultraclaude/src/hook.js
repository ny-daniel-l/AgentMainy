#!/usr/bin/env node
// Claude Code hook: forwards the event to the UltraClaude server and prints its answer.
// Does nothing outside of an UltraClaude agent, and never blocks Claude if the server is gone.
// Uses node:http and ends without process.exit(): fetch() + process.exit() crashes Node on Windows under load
// ("Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c"), and the answer is then lost.
import http from 'node:http';

const url = process.env.ULTRACLAUDE_HOOK_URL;
if (url) {
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) input += chunk;

  const req = http.request(url, { method: 'POST', agent: false, timeout: 4000, headers: { 'content-type': 'application/json' } }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (c) => { text += c; });
    res.on('end', () => { if (res.statusCode >= 200 && res.statusCode < 300 && text) process.stdout.write(text); });
    res.on('error', () => {});
  });
  req.on('timeout', () => req.destroy());
  req.on('error', () => {}); // server not reachable: stay silent
  req.end(input || '{}');
}
