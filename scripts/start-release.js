import { spawn } from 'node:child_process';
import path from 'node:path';
const release = path.resolve(process.env.DYNMAP_RELEASE ?? 'var/current');
const child = spawn(path.join(release, 'runtime/node'), [path.join(release, 'main.js')], {
  stdio: 'inherit', env: { ...process.env, DYNMAP_CONFIG: process.env.DYNMAP_CONFIG ?? path.join(release, 'runtime.json') }
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
