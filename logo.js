// WABI: the power-on picture (Update page). Your own picture, or the HRL logo. The radio keeps a 128 x 128 picture in its own memory chip and
// shows it at power-on before WABI's screen; Baofeng ships its logo there. This writes the HRL logo in its place, or
// puts back a picture saved from the radio first. Cable only: the programming protocol's "P"/"Q" (lib/radio.js).
import { WebSerialLink } from './lib/flasher.js';
import { PROG_BAUD, PIC_BYTES, writePicture, readPicture, pictureFrom, drawRgb565 } from './lib/radio.js';

const $ = id => document.getElementById(id);
const say = (t, kind) => { const s = $('logo-status'); s.textContent = t; s.className = 'status' + (kind ? ' ' + kind : ''); };
let saved = null;          // the picture read from this radio, if any

async function withLink(job) {
  if (!('serial' in navigator)) throw new Error('this browser has no Web Serial: use Chrome or Edge on a computer.');
  const port = await navigator.serial.requestPort();
  const link = new WebSerialLink(port);
  await link.open(PROG_BAUD);
  try { return await job(link); } finally { try { await link.close(); } catch { /* */ } }
}

function download(bytes, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

let pic = null, picFile = null;    // the chosen picture, converted for the radio
let busy = false;
function buttons(on) {
  busy = !on;
  for (const b of ['b-logo-hrl', 'b-logo-save', 'b-logo-back']) $(b).disabled = !on || !('serial' in navigator);
  $('b-pic').disabled = !on || !pic || !('serial' in navigator);
}
const progress = p => { $('logo-progress').value = p; };

async function job(what, fn) {
  saved = null;
  buttons(false);
  say(what + '...');
  try { await withLink(fn); }
  catch (e) { say(e.name === 'NotFoundError' ? 'No port picked: nothing done.' : 'Not done: ' + e.message, 'bad'); }
  buttons(true);
}

async function hrlLogo() {
  const r = await fetch('img/hrl-boot.png');
  if (!r.ok) throw new Error('img/hrl-boot.png: ' + r.status);
  return pictureFrom(await r.blob(), 'contain');
}

async function preview() {
  try { drawRgb565($('logo-preview'), await hrlLogo()); } catch { /* the page still works without it */ }
}

// Read first and offer the radio's own picture, unless it already shows the HRL logo or has none.
async function backup(link, logo) {
  const pix = await readPicture(link, { progress: p => progress(p / 3) });
  const same = pix.every((v, i) => v === logo[i]);
  const blank = pix.every(v => v === 0xFF);
  let hrl = false;
  try { const h = await hrlLogo(); hrl = pix.every((v, i) => v === h[i]); } catch { /* */ }
  if (!same && !blank && !hrl) {
    saved = pix;
    download(pix, 'radio-power-on-picture.bin');
  }
  return same;
}

$('b-logo-hrl').addEventListener('click', () => job('Putting the HRL logo on', async link => {
  const logo = await hrlLogo();
  if (await backup(link, logo)) { progress(1); say('The HRL logo is already on this radio.', 'good'); return; }
  await writePicture(link, logo, { progress: p => progress(1 / 3 + p * 2 / 3) });
  say('Done and read back. Switch the radio off and on to see it.' +
      (saved ? ' The old picture was saved as radio-power-on-picture.bin: keep it to put it back.' : ''), 'good');
}));

$('b-logo-save').addEventListener('click', () => job('Saving the radio\'s picture', async link => {
  const pix = await readPicture(link, { progress });
  if (pix.every(v => v === 0xFF)) { say('This radio has no power-on picture.'); return; }
  download(pix, 'radio-power-on-picture.bin');
  say('Saved as radio-power-on-picture.bin.', 'good');
}));

$('b-logo-back').addEventListener('click', () => $('f-logo').click());
$('f-logo').addEventListener('change', () => {
  const f = $('f-logo').files[0];
  if (!f) return;
  job('Putting the saved picture back', async link => {
    const pix = new Uint8Array(await f.arrayBuffer());
    if (pix.length !== PIC_BYTES) throw new Error(`that file is ${pix.length} bytes; a saved picture is ${PIC_BYTES}.`);
    await writePicture(link, pix, { progress });
    say('Done and read back. Switch the radio off and on to see it.', 'good');
  }).finally(() => { $('f-logo').value = ''; });
});

// Your own picture: chosen or dropped, previewed at the radio's size, then sent.
const fit = () => document.querySelector('input[name=fit]:checked').value;
async function choose(f) {
  if (!f) return;
  if (!f.type.startsWith('image/')) { say('That is not a picture: choose a PNG, JPG, GIF, WEBP or BMP.', 'bad'); return; }
  try {
    pic = await pictureFrom(f, fit()); picFile = f;
    drawRgb565($('pic-preview'), pic);
    $('pic-name').textContent = f.name + ': this is how the radio will show it';
    say('Looks right? Press "Put my picture on the radio".');
  } catch { pic = null; say('That picture could not be read: try another, or save it as PNG or JPG.', 'bad'); }
  buttons(!busy);
}
$('f-pic').addEventListener('change', () => choose($('f-pic').files[0]));
for (const r of document.querySelectorAll('input[name=fit]')) r.addEventListener('change', () => picFile && choose(picFile));
const drop = $('drop');
for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); });
for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); choose(e.dataTransfer.files[0]); });

$('b-pic').addEventListener('click', () => job('Putting your picture on', async link => {
  const mine = pic;
  if (await backup(link, mine)) { progress(1); say('This picture is already on the radio.', 'good'); return; }
  await writePicture(link, mine, { progress: p => progress(1 / 3 + p * 2 / 3) });
  say('Done and read back. Switch the radio off and on to see it.' +
      (saved ? ' The picture that was there was saved as radio-power-on-picture.bin: keep it to put it back.' : ''), 'good');
}));

if (!('serial' in navigator)) {
  buttons(false);
  say('You can choose and preview a picture here, but sending it needs the cable: open this page in Chrome or Edge on a computer.');
}
preview();
