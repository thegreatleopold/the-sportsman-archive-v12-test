// Photo utilities for The Sportsman Archive V1.2.1 TEST.
// All file versions remain under the existing Firebase Storage rules' permitted flat path.
export const VERSION_PREFIX = 'TSA12:';
export function encodeVersion(kind, groupId, originalName) {
  return `${VERSION_PREFIX}${kind}:${groupId}:${originalName.replace(/[\r\n]/g, ' ').slice(0, 80)}`.slice(0, 180);
}
export function parseVersion(media) {
  const cover = media.name?.match(/^TSA12:cover:([a-f0-9-]{36}):(\d{1,3}):(\d{1,3})$/);
  if (cover) return {kind:'cover',groupId:cover[1],x:Number(cover[2]),y:Number(cover[3])};
  const match = media.name?.match(/^TSA12:(display|thumb|original):([a-f0-9-]{36}):([\s\S]*)$/);
  return match ? {kind:match[1],groupId:match[2],name:match[3]} : null;
}
// Older V1.1 objects have no version marker: show them as single originals, unchanged.
export function groupAlbum(rows) {
  const groups = new Map();
  for (const row of rows) {
    const version = parseVersion(row);
    if (version?.kind === 'cover') continue; // cover marker is metadata, not a gallery photo
    if (!version) { groups.set(row.id, { id:row.id, display:row, thumb:row, original:row, name:row.name, by:row.by, type:row.type, legacy:true }); continue; }
    if (!groups.has(version.groupId)) groups.set(version.groupId, { id:version.groupId, name:version.name, by:row.by, type:row.type, versioned:true });
    groups.get(version.groupId)[version.kind] = row;
  }
  const when=m=>m?.at?.toMillis?.() ?? ((m?.at?.seconds??0)*1000);
  return [...groups.values()].map(g=>({ ...g, display:g.display || g.original || g.thumb, thumb:g.thumb || g.display || g.original }))
    .filter(g=>g.display && (!g.versioned || (g.display && g.thumb)))
    .sort((a,b)=>when(a.display)-when(b.display) || a.id.localeCompare(b.id));
}
export async function processPhoto(file, preserveOriginal) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    try { await img.decode(); } catch { throw Error(`Cannot decode ${file.name}; convert unsupported HEIC/HEIF to JPEG first.`); }
    if (!img.naturalWidth || !img.naturalHeight) throw Error(`Cannot read image dimensions: ${file.name}`);
    const draw = async maxSide => {
      const ratio = Math.min(1, maxSide / Math.max(img.naturalWidth,img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(img.naturalWidth*ratio));
      canvas.height = Math.max(1,Math.round(img.naturalHeight*ratio));
      const ctx=canvas.getContext('2d'); if(!ctx)throw Error('Photo resizing is unavailable in this browser.');
      ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const blob = await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Photo compression failed.')),'image/webp',.85));
      canvas.width=0;canvas.height=0;
      return blob;
    };
    return { display:await draw(2000), thumb:await draw(400), ...(preserveOriginal?{original:file}:{}) };
  } finally { URL.revokeObjectURL(url); }
}
export function pickCoverId(album, requestedId) {
  return album.find(m=>m.display.type.startsWith('image/') && (m.id===requestedId || m.display.id===requestedId))?.id || album.find(m=>m.display.type.startsWith('image/'))?.id || null;
}
