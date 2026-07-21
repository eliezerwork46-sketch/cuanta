import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const client = join(dist, 'client');
const server = join(dist, 'server');
const hostingSource = join(root, '.openai', 'hosting.json');
const hostingTarget = join(dist, '.openai', 'hosting.json');
const publicFiles = ['index.html', 'styles.css', 'app.js', 'finance-core.js', 'supabase-client.js', 'supabase-config.js'];

await rm(dist, { recursive: true, force: true });
await mkdir(client, { recursive: true });
await mkdir(server, { recursive: true });
await mkdir(dirname(hostingTarget), { recursive: true });

await Promise.all(publicFiles.map((file) => copyFile(join(root, file), join(client, file))));
await copyFile(hostingSource, hostingTarget);

const worker = `const securityHeaders = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' https://cdn.jsdelivr.net; connect-src 'self' https://uxdohaghqspbpfbdchmr.supabase.co wss://uxdohaghqspbpfbdchmr.supabase.co; base-uri 'none'; form-action 'self'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY'
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let response = await env.ASSETS.fetch(request);
    if (response.status === 404 && request.method === 'GET' && !url.pathname.includes('.')) {
      response = await env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
    }
    const headers = new Headers(response.headers);
    Object.entries(securityHeaders).forEach(([name, value]) => headers.set(name, value));
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
};
`;

await writeFile(join(server, 'index.js'), worker, 'utf8');

const hosting = JSON.parse(await readFile(hostingSource, 'utf8'));
if (!hosting.project_id) throw new Error('Falta project_id en .openai/hosting.json');
console.log('Build listo para Sites');
