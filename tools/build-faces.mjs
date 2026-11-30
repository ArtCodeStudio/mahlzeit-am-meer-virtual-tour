#!/usr/bin/env node
// Stitch krpano cube tiles into one exact JPEG per face/level.
// krpano levels: l1 512x512 (1x1), l2 956x956 (2x2, tile 512, edge 444),
// l3 1910x1910 (4x4, tile 512, edge 374). CubeGeometry can't handle partial
// edge tiles, so we stitch into full-face images.
import { readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const levels = [
  { krpano: 'l2', size: 956, tile: 512, grid: 2 },
  { krpano: 'l3', size: 1910, tile: 512, grid: 4 },
];
const faces = ['f','b','l','r','u','d'];
const panoDirs = readdirSync(join(root, 'panos')).filter((d) => d.endsWith('.tiles')).sort();

let total = 0;
for (const dir of panoDirs) {
  const scene = dir.replace(/\.tiles$/, '');
  const outDir = join(root, 'panos', `${scene}.faces`);
  mkdirSync(outDir, { recursive: true });
  for (const level of levels) {
    for (const face of faces) {
      const out = join(outDir, `${level.krpano}_${face}.jpg`);
      if (existsSync(out)) { total += 1; continue; }
      // Build with python/pillow for robust JPEG stitching.
      const py = `
from PIL import Image
import sys, os
root,scene,kr,face,size,tile,grid,out = sys.argv[1:]
size,tile,grid=int(size),int(tile),int(grid)
img=Image.new('RGB',(size,size))
for row in range(1,grid+1):
  for col in range(1,grid+1):
    p=os.path.join(root,'panos',scene+'.tiles',face,kr,str(row),f'{kr}_{face}_{row}_{col}.jpg')
    t=Image.open(p).convert('RGB')
    img.paste(t,((col-1)*tile,(row-1)*tile))
img.save(out,'JPEG',quality=85,optimize=True,progressive=True)
print(os.path.getsize(out))
`;
      const bytes = execFileSync('python3', ['-I', '-c', py, root, scene, level.krpano, face, String(level.size), String(level.tile), String(level.grid), out], { encoding: 'utf8' }).trim();
      total += 1;
      process.stdout.write(`${scene} ${level.krpano}_${face}.jpg ${bytes}\n`);
    }
  }
}
console.log(`faces=${total}`);
