// HRL: the voice-prompt checksum fix (from fix-sounds.py, Dec 2026).
//
// An update file writes only the first part of the radio's voice-prompt ("tone") section, but that section's
// checksum covers all of it, including the factory prompts the update never writes. On a radio whose factory prompts
// differ from those in Baofeng's update file (a UV-5G Mini NRFB V0.05, Hardware V1.0), the loader writes every block
// and then refuses at its last check with result 0x88, and the radio is left on a black screen.
//
// This makes the tone section's length and checksum cover only the bytes the update writes. The firmware, its own
// checksum and every other check are unchanged: a wrong bit anywhere in the written area is still refused.
// Checked by running the radio's real loader (1.1.2) in the emulator: unfixed 0x88, fixed 0.
import { ufwFiles, jlCrypt, appAreaCrypt, crc16, APP_AREA } from './ufw.js';

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const p16 = (b, o, v) => { b[o] = v & 0xFF; b[o + 1] = (v >> 8) & 0xFF; };
const p32 = (b, o, v) => { b[o] = v & 0xFF; b[o + 1] = (v >>> 8) & 0xFF; b[o + 2] = (v >>> 16) & 0xFF; b[o + 3] = (v >>> 24) & 0xFF; };
const isStr = (b, o, s) => [...s].every((c, i) => b[o + i] === c.charCodeAt(0));

// Returns [image, what happened]. Throws if the file isn't laid out as expected (then nothing should be sent).
export function soundFix(img) {
  const u = new Uint8Array(img);
  const { files } = ufwFiles(u);
  const f = files['flash.bin'];
  if (!f) throw new Error('voice-prompt fix: no flash.bin in the file');
  const A = f.off + APP_AREA, n = f.len - APP_AREA;
  const P = appAreaCrypt(u.subarray(A, A + n), 0);
  if (!isStr(P, 16, 'app_area_head')) throw new Error('voice-prompt fix: unexpected app area');
  const o = u32(P, 8), e = P.slice(o, o + 32);
  if (!isStr(e, 16, 'tone\0') || crc16(e.subarray(2)) !== u16(e, 0)) throw new Error('voice-prompt fix: no tone section where expected');
  const written = n - o;
  const len = u32(e, 8);
  if (len === written) return [img, 'already fixed'];
  if (!(len > written && written > 32)) throw new Error('voice-prompt fix: tone section size unexpected');
  p32(e, 8, written); p16(e, 14, 1);
  p16(e, 2, crc16(P.subarray(o + 32, n)));
  p16(e, 0, crc16(e.subarray(2)));
  P.set(e, o);
  u.set(appAreaCrypt(P, 0), A);
  for (const r of Object.values(files)) {          // flash.bin's record checksum, then the header's
    if (r !== f) continue;
    const rec = new Uint8Array(r.rec); p16(rec, 4, crc16(u.subarray(f.off, f.off + f.len)));
    u.set(jlCrypt(rec), r.recOff);
  }
  const nrec = Object.keys(files).length;
  const h = jlCrypt(u.subarray(0, 0x40));
  p16(h, 2, crc16(u.subarray(0x40, 0x40 + 0x50 * nrec)));
  p16(h, 0, crc16(h.subarray(2)));
  u.set(jlCrypt(h), 0);
  return [u, 'fixed'];
}
