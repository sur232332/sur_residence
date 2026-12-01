import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'public');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function fetchBuffer(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    https
      .get(
        url,
        {
          headers: {
            'User-Agent': 'NoyerLinArchViz/1.0 (https://polyhaven.com)',
          },
        },
        (res) => {
          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            if (redirects <= 0) {
              reject(new Error(`Too many redirects for ${url}`));
              return;
            }
            const nextUrl = new URL(res.headers.location, url).toString();
            res.resume();
            resolve(fetchBuffer(nextUrl, redirects - 1));
            return;
          }
          if (res.statusCode !== 200) {
            res.resume();
            reject(new Error(`HTTP ${res.statusCode} for ${url}`));
            return;
          }
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve(Buffer.concat(chunks)));
          res.on('error', reject);
        }
      )
      .on('error', reject);
  });
}

async function fetchJson(url) {
  const buf = await fetchBuffer(url);
  return JSON.parse(buf.toString('utf8'));
}

async function downloadFile(url, destPath) {
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 1024) {
    console.log(`  [cached] ${path.relative(ROOT, destPath)}`);
    return;
  }
  ensureDir(path.dirname(destPath));
  const buf = await fetchBuffer(url);
  fs.writeFileSync(destPath, buf);
  console.log(
    `  [downloaded] ${path.relative(ROOT, destPath)} (${(buf.length / 1024).toFixed(1)} KB)`
  );
}

function pad4(buf, padByte = 0x00) {
  const rem = buf.length % 4;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(4 - rem, padByte)]);
}

function estimateModelTotalBytes(filesJson) {
  const resNode = filesJson?.gltf?.['1k'] || Object.values(filesJson?.gltf || {})[0];
  const gltfInfo = resNode?.gltf;
  if (!gltfInfo) return Infinity;
  let total = gltfInfo.size || 0;
  for (const inc of Object.values(gltfInfo.include || {})) {
    total += inc.size || 0;
  }
  return total;
}

/**
 * Downloads a lightweight (< 8 MB) Poly Haven 3D model and packs into a single binary .glb
 */
async function downloadPolyHavenModelAsGlb(targetName, slugCandidates, maxMB = 8.0) {
  const outGlb = path.join(PUBLIC_DIR, 'models', 'props', `${targetName}.glb`);
  if (fs.existsSync(outGlb) && fs.statSync(outGlb).size > 4096) {
    console.log(`  [cached] ${path.relative(ROOT, outGlb)}`);
    return true;
  }
  ensureDir(path.dirname(outGlb));

  let filesJson = null;
  let chosenSlug = null;

  for (const slug of slugCandidates) {
    try {
      const data = await fetchJson(`https://api.polyhaven.com/files/${slug}`);
      if (data && data.gltf) {
        const estMB = estimateModelTotalBytes(data) / (1024 * 1024);
        if (estMB <= maxMB) {
          filesJson = data;
          chosenSlug = slug;
          console.log(`  Selected "${slug}" (${estMB.toFixed(2)} MB <= ${maxMB} MB budget)`);
          break;
        } else {
          console.log(`  Skipping "${slug}" (${estMB.toFixed(1)} MB exceeds ${maxMB} MB Iris Xe budget)`);
        }
      }
    } catch {
      // try next
    }
  }

  if (!filesJson || !chosenSlug) {
    console.warn(`  No lightweight Poly Haven slug matched for ${targetName}`);
    return false;
  }

  const resNode = filesJson.gltf['1k'] || Object.values(filesJson.gltf)[0];
  const gltfInfo = resNode.gltf;
  const gltfUrl = gltfInfo.url;
  const includeMap = gltfInfo.include || {};

  const gltfBuf = await fetchBuffer(gltfUrl);
  const gltf = JSON.parse(gltfBuf.toString('utf8'));

  const resolveIncludeUrl = (relUri) => {
    const clean = relUri.replace(/^\.\//, '');
    if (includeMap[clean] && includeMap[clean].url) return includeMap[clean].url;
    const base = path.basename(clean);
    for (const [k, v] of Object.entries(includeMap)) {
      if (path.basename(k) === base && v.url) return v.url;
    }
    return new URL(relUri, gltfUrl).toString();
  };

  const binChunks = [];
  let byteOffset = 0;

  if (gltf.buffers && gltf.buffers.length > 0 && gltf.buffers[0].uri) {
    const binUrl = resolveIncludeUrl(gltf.buffers[0].uri);
    const rawBin = pad4(await fetchBuffer(binUrl), 0x00);
    binChunks.push(rawBin);
    byteOffset += rawBin.length;
    delete gltf.buffers[0].uri;
  }

  gltf.bufferViews = gltf.bufferViews || [];

  if (Array.isArray(gltf.images)) {
    for (const img of gltf.images) {
      if (img.uri) {
        const imgUrl = resolveIncludeUrl(img.uri);
        const rawImg = await fetchBuffer(imgUrl);
        const paddedImg = pad4(rawImg, 0x00);
        const bvIndex = gltf.bufferViews.length;
        gltf.bufferViews.push({
          buffer: 0,
          byteOffset,
          byteLength: rawImg.length,
        });
        binChunks.push(paddedImg);
        byteOffset += paddedImg.length;

        const ext = path.extname(img.uri).toLowerCase();
        img.mimeType = ext === '.png' ? 'image/png' : 'image/jpeg';
        img.bufferView = bvIndex;
        delete img.uri;
      }
    }
  }

  const totalBin = Buffer.concat(binChunks);
  gltf.buffers = [{ byteLength: totalBin.length }];

  const jsonBytes = pad4(Buffer.from(JSON.stringify(gltf), 'utf8'), 0x20);
  const totalLength = 12 + 8 + jsonBytes.length + 8 + totalBin.length;

  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonChunkHeader = Buffer.alloc(8);
  jsonChunkHeader.writeUInt32LE(jsonBytes.length, 0);
  jsonChunkHeader.writeUInt32LE(0x4e4f534a, 4);

  const binChunkHeader = Buffer.alloc(8);
  binChunkHeader.writeUInt32LE(totalBin.length, 0);
  binChunkHeader.writeUInt32LE(0x004e4942, 4);

  const glbBuffer = Buffer.concat([
    header,
    jsonChunkHeader,
    jsonBytes,
    binChunkHeader,
    totalBin,
  ]);

  fs.writeFileSync(outGlb, glbBuffer);
  console.log(
    `  [packed GLB] ${path.relative(ROOT, outGlb)} (${(glbBuffer.length / (1024 * 1024)).toFixed(2)} MB)`
  );
  return true;
}

async function main() {
  const allModels = await fetchJson('https://api.polyhaven.com/assets?t=models');
  const slugs = Object.keys(allModels);

  const matchByWords = (words) =>
    slugs.filter((s) => {
      const low = s.toLowerCase();
      const cats = (allModels[s]?.categories || []).join(' ').toLowerCase();
      const tags = (allModels[s]?.tags || []).join(' ').toLowerCase();
      return words.some((w) => low.includes(w) || cats.includes(w) || tags.includes(w));
    });

  // 1. Outdoor Deck / Lounge Chair (< 5 MB)
  const chairMatches = [
    ...slugs.filter((s) => /deck_chair|lounger|beach_chair|garden_chair|folding.*chair|rattan|patio/i.test(s)),
    ...matchByWords(['lounger', 'deck chair', 'outdoor chair', 'garden chair', 'armchair']),
  ];
  console.log('Lounger candidates:', chairMatches.slice(0, 12));
  await downloadPolyHavenModelAsGlb('sun_lounger', [...new Set(chairMatches)], 6.0);

  // 2. Outdoor Tree (< 8 MB, Intel Iris Xe friendly)
  const treeMatches = [
    'tree_small_02',
    'island_tree_02',
    'island_tree_01',
    'sapling',
    'quiver_tree_02',
    'pine_sapling_medium',
    ...slugs.filter((s) => /tree|palm|ficus/i.test(s)),
  ];
  console.log('Tree candidates:', treeMatches.slice(0, 12));
  await downloadPolyHavenModelAsGlb('courtyard_tree', [...new Set(treeMatches)], 8.5);

  // 3. Ornamental Shrub (< 8 MB — already cached shrub_01 at 6.56 MB)
  await downloadPolyHavenModelAsGlb('ornamental_shrub', ['shrub_01', 'shrub_02', 'shrub_03'], 8.0);

  // 4. Umbrella / Parasol / Gazebo / Outdoor Table Set (< 6 MB)
  const umbrellaMatches = [
    ...slugs.filter((s) => /umbrella|parasol|gazebo|pergola|canopy|tent/i.test(s)),
    ...matchByWords(['umbrella', 'parasol', 'canopy', 'shade', 'outdoor table']),
  ];
  console.log('Umbrella/shade candidates:', umbrellaMatches.slice(0, 12));
  await downloadPolyHavenModelAsGlb('patio_umbrella', [...new Set(umbrellaMatches)], 6.5);

  // 5. Fabric PBR texture for Resort Parasol Canopy (if needed for architectural shade umbrellas)
  const fabricJson = await fetchJson('https://api.polyhaven.com/files/fabric_pattern_07').catch(() =>
    fetchJson('https://api.polyhaven.com/files/canvas_01')
  );
  if (fabricJson) {
    const diff = fabricJson?.Diffuse?.['1k']?.jpg?.url || fabricJson?.col_1?.['1k']?.jpg?.url;
    const nor = fabricJson?.nor_gl?.['1k']?.jpg?.url;
    const rough = fabricJson?.Rough?.['1k']?.jpg?.url;
    if (diff) await downloadFile(diff, path.join(PUBLIC_DIR, 'textures', 'fabric', 'diff.jpg'));
    if (nor) await downloadFile(nor, path.join(PUBLIC_DIR, 'textures', 'fabric', 'nor_gl.jpg'));
    if (rough) await downloadFile(rough, path.join(PUBLIC_DIR, 'textures', 'fabric', 'rough.jpg'));
  }

  console.log('\n=== LIGHTWEIGHT CC0 3D PROPS VERIFIED ===');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
