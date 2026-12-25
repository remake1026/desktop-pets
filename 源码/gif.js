// Read GIF blocks without decoding pixels; bound the import size in the caller.
function readGifDuration(data) {
  const fail = () => { throw new Error('这个文件不是完整的 GIF 图片，请换一个文件重试。'); };
  const check = (offset, size) => { if (offset + size > data.length) fail(); };
  if (data.length < 14 || !['GIF87a', 'GIF89a'].includes(data.toString('ascii', 0, 6))) fail();
  const width = data.readUInt16LE(6), height = data.readUInt16LE(8);
  if (!width || !height || width > 4096 || height > 4096) throw new Error('GIF 尺寸需在 4096 × 4096 以内。');
  let offset = 13, delay = 100, duration = 0, frames = 0;
  if (data[10] & 128) offset += 3 * (2 ** ((data[10] & 7) + 1));
  const skipBlocks = () => {
    while (true) { check(offset, 1); const size = data[offset++]; if (!size) break; check(offset, size); offset += size; }
  };
  while (offset < data.length) {
    const tag = data[offset++];
    if (tag === 0x3b) { if (!frames) fail(); return Math.max(20, duration); }
    if (tag === 0x21) {
      check(offset, 1); const label = data[offset++];
      if (label === 0xf9) {
        check(offset, 6); if (data[offset] !== 4 || data[offset + 5] !== 0) fail();
        delay = Math.max(20, data.readUInt16LE(offset + 2) * 10); offset += 6;
      } else skipBlocks();
    } else if (tag === 0x2c) {
      check(offset, 9); if (!data.readUInt16LE(offset + 4) || !data.readUInt16LE(offset + 6) || data.readUInt16LE(offset + 4) > 4096 || data.readUInt16LE(offset + 6) > 4096) fail(); const packed = data[offset + 8]; offset += 9;
      if (packed & 128) offset += 3 * (2 ** ((packed & 7) + 1));
      check(offset, 1); const codeSize = data[offset++]; if (codeSize < 2 || codeSize > 8) fail();
      skipBlocks(); duration += delay; frames++; delay = 100;
      if (frames > 20000 || duration > 3600000) throw new Error('GIF 动画过长，请选择较短的动画。');
    } else fail();
  }
  fail();
}
module.exports = { readGifDuration };
