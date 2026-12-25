import { createServer } from 'node:http';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
const host = '127.0.0.1';
const port = 4173;
const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/src/app.js', ['src/app.js', 'text/javascript; charset=utf-8']],
  ['/src/composition.js', ['src/composition.js', 'text/javascript; charset=utf-8']],
  ['/src/tracker.js', ['src/tracker.js', 'text/javascript; charset=utf-8']],
  ['/src/selection.js', ['src/selection.js', 'text/javascript; charset=utf-8']],
]);

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Permissions-Policy', 'camera=(self), microphone=()');
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' });
    response.end('Method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, `http://${host}:${port}`).pathname);
  } catch {
    response.writeHead(400);
    response.end('Invalid request');
    return;
  }

  const route = routes.get(pathname);
  if (!route) {
    response.writeHead(404);
    response.end('Not found');
    return;
  }

  try {
    const [relativePath, contentType] = route;
    const path = resolve(root, relativePath);
    const info = await lstat(path);
    const actualPath = await realpath(path);
    if (!info.isFile() || info.isSymbolicLink() || !actualPath.startsWith(`${root.replace(/\/$/, '')}${sep}`)) {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    const body = await readFile(path);
    response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': body.length });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    const status = error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : 500;
    response.writeHead(status);
    response.end(status === 404 ? 'Not found' : 'Unable to read file');
  }
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is already in use. Stop the other preview server and try again.`
    : `Preview server failed: ${error.message}`);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  console.log(`CAM preview: http://${host}:${port}`);
  console.log('Preview is available only on this computer. Use HTTPS hosting for phone camera testing.');
});
