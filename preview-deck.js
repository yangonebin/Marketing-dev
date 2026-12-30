import { unzipSync, strFromU8 } from 'fflate';
import { createHash } from 'node:crypto';

export function readCreativeDeck(bytes) {
  let size = 0;
  const files = unzipSync(bytes, { filter(entry) {
    if (!/^ppt\/(?:slides\/(?:_rels\/)?slide\d+\.xml(?:\.rels)?|media\/image\d+\.(?:png|jpe?g))$/.test(entry.name)) return false;
    size += entry.originalSize;
    if (size > 96 * 1024 ** 2) throw Error('Deck too large');
    return true;
  } });
  const result = new Map();
  for (const path of Object.keys(files)) {
    const slide = Number(path.match(/^ppt\/slides\/slide(\d+)\.xml$/)?.[1]);
    if (!slide) continue;
    const xml = strFromU8(files[path]);
    const text = shape => [...shape.matchAll(/<a:t>(.*?)<\/a:t>/gs)].map(m => m[1]).join('').trim();
    const ungrouped = xml.replace(/<p:grpSp>.*?<\/p:grpSp>/gs, '');
    const shapes = [...ungrouped.matchAll(/<p:(sp|pic|graphicFrame)>(.*?)<\/p:\1>/gs)].flatMap(([, type, body]) => {
      if (type === 'graphicFrame' && (body.match(/<a:tc>/g) ?? []).length !== 1) return [];
      const box = body.match(/<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/);
      if (!box) return [];
      const [x,y,width,height] = box.slice(1).map(Number);
      // Slides exports table frames with placeholder dimensions.
      const w = Number(body.match(/<a:gridCol w="(\d+)"/)?.[1] ?? width);
      const h = Number(body.match(/<a:tr h="(\d+)"/)?.[1] ?? height);
      return [{ type, label: text(body).replace(/^소재명\s*:\s*/, ''), center: x+w/2, y, w, h, rel: body.match(/<a:blip r:embed="(rId\d+)"/)?.[1] }];
    });
    const headings = shapes.filter(s => s.type === 'sp' && s.y < 1250000).map(s => s.label);
    const meta = headings.some(h => /^(?:메타|sns\b|meta\b)|:\s*SNS_/i.test(h));
    const youtube = headings.some(h => /(?:^|:\s*)(?:유튜브|youtube\b)/i.test(h) && !/디맨드젠|demand gen/i.test(h));
    if (meta === youtube) continue;
    const tab = meta ? '메타' : '유튜브';
    const rels = strFromU8(files['ppt/slides/_rels/slide'+slide+'.xml.rels'] ?? new Uint8Array());
    const labels = shapes.filter(s => s.type !== 'pic' && /^[\w가-힣.-]+_[\w가-힣().+-]+$/.test(s.label)
      && (meta || /^VID(?:EO)?_/i.test(s.label)));
    // Meta captions can sit above or below a preview. YouTube names also appear in a separate column.
    function aligned(l, p) {
      const sameColumn = Math.abs(l.center-p.center) < p.w*0.45;
      const gap = Math.min(Math.abs(l.y-p.y-p.h), Math.abs(p.y-l.y-l.h));
      return (sameColumn && gap < p.h*0.28)
        || (youtube && Math.abs(l.y+l.h/2-p.y-p.h/2) < p.h*0.35);
    }
    for (const l of labels) {
      const pics = shapes.filter(p => p.type === 'pic' && aligned(l,p));
      const p = pics[0];
      const key = tab+'|'+l.label;
      const previous = result.get(key);
      result.set(key,null);
      if (pics.length !== 1 || !p.rel || labels.filter(a => aligned(a,p)).length !== 1) continue;
      const media = rels.match(new RegExp('Id="'+p.rel+'"[^>]*Target="\\.\\./media/(image\\d+\\.(png|jpe?g))"'));
      const data = media && files['ppt/media/'+media[1]];
      if (!data?.length) continue;
      const image = createHash('sha256').update(data).digest('hex').slice(0,16)+'.'+media[2];
      if (previous === undefined || previous?.image === image) {
        result.set(key,{ image, slide, relationship:p.rel, data });
      }
    }
  }
  return result;
}

export function createPreviewLookup(getToken) {
  const cache = new Map();
  function load(id) {
    if (cache.has(id)) return cache.get(id);
    const request = (async () => {
      const token = await getToken('https://www.googleapis.com/auth/drive.readonly');
      const response = await fetch('https://docs.google.com/presentation/d/'+id+'/export/pptx', {
        headers: { Authorization: 'Bearer '+token }, signal: AbortSignal.timeout(25000),
      });
      if (!response.ok || !response.body) throw Error('Export failed');
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 80 * 1024 ** 2) throw Error('Export too large');
        chunks.push(chunk);
      }
      return readCreativeDeck(Buffer.concat(chunks));
    })().catch(() => {
      console.warn('게재보고 자동 조회 실패', id);
      return null;
    });
    cache.set(id, request);
    request.then(deck => setTimeout(() => cache.delete(id), deck ? 300000 : 60000).unref());
    return request;
  }
  return async (ids, rows) => {
    const decks = await Promise.all(ids.map(load));
    return resolvePreviews(decks, rows);
  };
}

// Preserve the original advertising names for display and performance grouping.
function previewKey(tab, name) {
  return tab + '|' + name.toLowerCase();
}

function addCandidate(index, key, candidate) {
  // A null entry marks an ambiguous match and must remain blocked.
  if (!index.has(key)) index.set(key, candidate);
  else if (index.get(key)?.image !== candidate?.image) index.set(key, null);
}

export function resolveCatalogs(catalogs, rows, available) {
  const index = new Map();
  for (const { dir, index: catalog } of catalogs) {
    for (const [tab, entries] of Object.entries(catalog ?? {})) {
      for (const [name, image] of Object.entries(entries)) {
        if (available(dir, image)) addCandidate(index, previewKey(tab, name), { image });
      }
    }
  }
  const filenames = new Map(), missing = [];
  for (const row of rows) {
    const key = previewKey(row.tab, row.adName);
    const match = index.get(key);
    if (match) filenames.set(row, match.image);
    else if (!index.has(key)) missing.push(row);
  }
  return { filenames, missing };
}

export function resolvePreviews(decks, rows) {
  const matches = new Map();
  if (decks.includes(null)) return matches;
  const index = new Map();
  for (const deck of decks) {
    for (const [key, candidate] of deck) {
      const separator = key.indexOf('|');
      addCandidate(index, previewKey(key.slice(0, separator), key.slice(separator + 1)), candidate);
    }
  }
  for (const row of rows) {
    const match = index.get(previewKey(row.tab, row.adName));
    if (match) matches.set(row, match);
  }
  return matches;
}
