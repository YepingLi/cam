import { lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const destination = resolve(root, 'dist');

async function build() {
  const sourceEntries = await readdir(resolve(root, 'src'), { withFileTypes: true });
  const modules = sourceEntries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => `src/${entry.name}`)
    .sort();
  if (!modules.includes('src/app.js')) throw new Error('Missing src/app.js');
  const files = ['index.html', 'styles.css', ...modules];
  const contents = await Promise.all(files.map(async (name) => {
    const path = resolve(root, name);
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Not a regular source file: ${name}`);
    return [name, await readFile(path)];
  }));

  // Only these public application files enter the deployment artifact.
  await rm(destination, { recursive: true, force: true });
  await mkdir(resolve(destination, 'src'), { recursive: true });
  await Promise.all(contents.map(([name, content]) => writeFile(resolve(destination, name), content)));
  await writeFile(resolve(destination, '.nojekyll'), '');
  console.log(`Built ${files.length} application files into dist/`);
}

build().catch((error) => {
  console.error(`Build failed: ${error.message}`);
  process.exitCode = 1;
});
