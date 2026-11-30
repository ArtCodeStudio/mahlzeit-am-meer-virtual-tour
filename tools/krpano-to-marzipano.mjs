#!/usr/bin/env node
// Generate data.js for the Marzipano viewer from the original krpano tour XML.
// Usage: node tools/krpano-to-marzipano.mjs [--check]
// --check additionally verifies that one tile per face and level exists.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const read = (path) => readFileSync(join(root, path), 'utf8').replace(/^\uFEFF/, '');

const decode = (s) => s
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'");

function attrs(tag) {
  const result = {};
  for (const [, key, value] of tag.matchAll(/([\w-]+)\s*=\s*"([^"]*)"/g)) {
    result[key] = decode(value);
  }
  return result;
}

function number(value, fallback) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function fragments(xml) {
  // cyvt.xml repeats <krpano> roots (one per scene), so parse scene bodies directly.
  return [...xml.matchAll(/<scene\b([^>]*)>([\s\S]*?)<\/scene>/g)]
    .map(([, tag, body]) => ({ ...attrs(tag), body }));
}

function imageFromXml(xml) {
  const levels = [...xml.matchAll(/<level\b([^>]*)>([\s\S]*?)<\/level>/g)].map(([, tag, body]) => {
    const cube = body.match(/<cube\b[^>]*\burl="([^"]+)"/);
    return { ...attrs(tag), url: cube ? decode(cube[1]) : null };
  });
  const sceneCube = xml.match(/<scene\b[\s\S]*?<image\b[^>]*>([\s\S]*?)<\/image>/);
  const fallback = sceneCube
    ? [...sceneCube[1].matchAll(/<level\b([^>]*)>([\s\S]*?)<\/level>/g)]
      .map(([, tag, body]) => {
        const cube = body.match(/<cube\b[^>]*\burl="([^"]+)"/);
        return { ...attrs(tag), url: cube ? decode(cube[1]) : null };
      })
    : [];
  return levels.length ? levels : fallback;
}

function tileTemplate(url) {
  const level = url.match(/\/l(\d+)\//);
  if (!level) throw new Error(`Cannot find krpano level in tile URL: ${url}`);
  return url
    .replace(new RegExp(`l${level[1]}(?=[/_])`, 'g'), 'l{level}')
    .replace(/%s/g, '{face}')
    .replace(/%v/g, '{row}')
    .replace(/%h/g, '{col}');
}

const tourXml = read('cyvt.xml');
const sceneFragments = fragments(tourXml);
const startMatch = tourXml.match(/set\(startscene,\s*(scene_[\w]+)\)/);
if (!startMatch) throw new Error('Default scene not found in cyvt.xml');
const defaultScene = startMatch[1];

const panosXmlDir = join(root, 'panos_xml');
const scenes = sceneFragments.map((scene) => {
  const id = scene.name;
  if (!id) throw new Error('Scene without name in cyvt.xml');
  const imageXmlFile = join(panosXmlDir, `${id.replace(/^scene_/, '')}.xml`);
  const levelData = existsSync(imageXmlFile)
    ? imageFromXml(readFileSync(imageXmlFile, 'utf8').replace(/^\uFEFF/, ''))
    : imageFromXml(`<scene><image>${scene.body.match(/<image\b[^>]*>([\s\S]*?)<\/image>/)?.[1] || ''}</image></scene>`);

  // Use stitched full-face images for l2/l3: krpano edge tiles are partial
  // (956/1910 px), which Marzipano's CubeGeometry cannot represent.
  const sceneName = id.replace(/^scene_/, '');
  const levels = levelData
    .filter((level) => level.url && !/mobile_/.test(level.url))
    .map((level) => {
      const tileSize = number(level.tilesize, 512);
      const width = number(level.tiledimagewidth);
      if (!width) throw new Error(`Missing tiledimagewidth for ${id}`);
      const krpanoLevel = level.url.match(/\/l(\d+)\//)?.[1];
      if (!krpanoLevel) throw new Error(`Missing level number for ${id}: ${level.url}`);
      const exactSize = Math.round(width);
      if (krpanoLevel === '1') {
        return { size: exactSize, tileSize, krpanoLevel, face: false };
      }
      return { size: exactSize, tileSize: exactSize, krpanoLevel, face: true };
    })
    .sort((a, b) => a.size - b.size);
  if (!levels.length) throw new Error(`No tiled cube levels for ${id}`);

  const tileTemplates = {};
  for (const level of levelData) {
    if (level.url && !/mobile_/.test(level.url)) {
      const krpanoLevel = level.url.match(/\/l(\d+)\//)[1];
      tileTemplates[krpanoLevel] = krpanoLevel === '1'
        ? tileTemplate(level.url)
        : `panos/${sceneName}.faces/l${krpanoLevel}_{face}.jpg`;
    }
  }

  const viewTag = scene.body.match(/<view\b([^>]*)\/>/)?.[1] || '';
  const view = attrs(viewTag);
  const initialView = {
    yaw: number(view.hlookat, 0),
    pitch: number(view.vlookat, 0),
    hfov: number(view.fov, 120),
    hfovMin: number(view.fovmin, 70),
    hfovMax: number(view.fovmax, 140),
  };

  // krpano has one desktop and one mobile hotspot per link; keep only one.
  const seen = new Set();
  const linkHotspots = [];
  for (const [, tag] of scene.body.matchAll(/<hotspot\b([^>]*)>/g)) {
    const hotspot = attrs(tag);
    const match = hotspot.onclick?.match(/loadscene\('(scene_[\w]+)'([^)]*)\)/);
    if (!match) continue;
    const target = match[1];
    const targetView = match[2].match(/view\.hlookat=(-?[\d.]+)&view\.vlookat=(-?[\d.]+)/);
    const entry = {
      yaw: number(hotspot.ath, 0),
      pitch: number(hotspot.atv, 0),
      target,
      targetYaw: targetView ? number(targetView[1], 0) : null,
      targetPitch: targetView ? number(targetView[2], 0) : null,
    };
    const key = [entry.yaw, entry.pitch, entry.target, entry.targetYaw, entry.targetPitch].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    linkHotspots.push(entry);
  }

  return {
    id,
    name: scene.title || id.replace(/^scene_/, ''),
    thumb: scene.thumburl || null,
    preview: scene.body.match(/<preview\b[^>]*\burl="([^"]+)"/)?.[1] || null,
    levels,
    tileTemplates,
    initialView,
    linkHotspots,
  };
});

const known = new Set(scenes.map((scene) => scene.id));
for (const scene of scenes) {
  for (const hotspot of scene.linkHotspots) {
    if (!known.has(hotspot.target)) throw new Error(`Unknown hotspot target ${hotspot.target} in ${scene.id}`);
  }
}
if (!known.has(defaultScene)) throw new Error(`Default scene ${defaultScene} not found`);

if (check) {
  for (const scene of scenes) {
    for (const level of scene.levels) {
      const template = scene.tileTemplates[level.krpanoLevel];
      for (const face of 'bdflru') {
        const url = template.replaceAll('{level}', level.krpanoLevel)
          .replaceAll('{face}', face).replaceAll('{row}', '1').replaceAll('{col}', '1');
        if (!existsSync(join(root, url))) throw new Error(`Missing tile ${url}`);
      }
    }
  }
}

const output = `// Generated by tools/krpano-to-marzipano.mjs from cyvt.xml and panos_xml/*.xml.
// Run: node tools/krpano-to-marzipano.mjs --check
window.tourData = ${JSON.stringify({
  defaultScene,
  settings: { autorotateEnabled: true },
  scenes,
}, null, 2)};
`;
writeFileSync(join(root, 'data.js'), output);
console.log(`Wrote data.js: ${scenes.length} scenes, ${scenes.reduce((n, s) => n + s.linkHotspots.length, 0)} link hotspots`);
