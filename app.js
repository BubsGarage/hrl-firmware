// HRL Firmware flasher page. By Hamer Radio Labs, a Bub's Garage project.
//
// What happens when Flash is pressed, all in this browser:
//   1. firmware/latest.json names the newest HRL build; the .bin is fetched and checked against its SHA-256.
//   2. Baofeng's stock update file for the chosen radio version is fetched from where it is published (MEGA) and
//      MM9PDY's loader patch from this site's unmodified copy, each checked against its pinned SHA-256
//      (lib/fetchstock.js). This site never holds Baofeng's firmware.
//   3. The patch adds the update loader to the stock file, HRL goes into its app slot, and every check of the
//      upstream flasher runs (lib/ufw.js prepareImage: CRCs, loader, kind, stock bytes, update mode).
//   4. The radio, in update mode, is flashed over Web Serial (lib/flasher.js).
// lib/ is Open UV-5R Mini's web flasher code (flasher.js with two HRL fixes): https://github.com/MegaTheLEGEND/Open-UV5R-Mini

import { prepareImage, sha256, KINDS, ufwcheck, checkImage, applyPatch } from './lib/ufw.js';
import { soundFix } from './lib/soundfix.js';
import { fetchStock, fetchPatch } from './lib/fetchstock.js';
import { flashRadio, WebSerialLink, APP_BAUD } from './lib/flasher.js';

const $ = id => document.getElementById(id);
const BASE = new URL('.', import.meta.url).href;
const state = { builds: {}, flashing: false, cancel: false, trace: [], cache: {} };

const log = t => { const l = $('log'); l.textContent += t + '\n'; l.scrollTop = l.scrollHeight; };
const status = (t, kind = '') => { const s = $('status'); s.textContent = t; s.className = 'status ' + kind; };
const kind = () => document.querySelector('input[name=kind]:checked').value;
const canSerial = 'serial' in navigator;

function refresh() {
  $('b-flash').disabled = state.flashing || !canSerial || !build(kind()) || !$('ack-kind').checked || !$('ack-risk').checked;
  $('b-cancel').disabled = !state.flashing;
  $('b-trace').disabled = !state.trace.length;
  for (const e of document.querySelectorAll('input')) e.disabled = state.flashing;
}

// HRL: NRFB builds come from latest.json (written by release.sh); NRF test builds from nrf.json, one per stock version
const NRF_KINDS = ['nrf', 'nrfhw10', 'nrf10'];
// HRL: 'nrf10' is an NRF V0.27 radio on hardware V1.0: V0.27's stock file, the build with its two PTT buttons swapped
const stockKind = k => k === 'nrf10' ? 'nrf' : k;
async function getBin(name, sha) {
  const b = await fetch(BASE + 'firmware/' + name);
  if (!b.ok) throw new Error(name + ': ' + b.status);
  const bin = new Uint8Array(await b.arrayBuffer());
  if (await sha256(bin) !== sha) throw new Error(name + ' is damaged (SHA-256 differs). Reload the page.');
  return bin;
}
const build = k => state.builds[NRF_KINDS.includes(k) ? k : 'nrfb'];
function showBuild() {
  const B = build(kind());
  if (!B) return;
  $('ver-top').textContent = B.version;
  $('b-flash').textContent = 'Flash HRL Firmware ' + B.version + (NRF_KINDS.includes(kind()) ? ' (NRF)' : '');
}
async function loadLatest() {
  try {
    const r = await fetch(BASE + 'firmware/latest.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error('latest.json: ' + r.status);
    const L = await r.json();
    state.builds.nrfb = { version: L.version, date: L.date, bin: await getBin(L.file, L.sha256) };
    try {
      const n = await fetch(BASE + 'firmware/nrf.json', { cache: 'no-cache' });
      if (n.ok) {
        const N = await n.json();
        for (const [k, F] of Object.entries(N.files))
          state.builds[k] = { version: N.version, date: N.date, bin: await getBin(F.file, F.sha256) };
      }
    } catch (e) { log('NRF builds not loaded: ' + e.message); }
    showBuild();
    status(`Ready: HRL Firmware ${L.version} (${L.date}).`);
  } catch (e) {
    status('Could not load the firmware: ' + e.message, 'bad');
  }
  refresh();
}

// the stock file and patch for a kind, kept for a second try
async function outsideFiles(k) {
  if (state.cache[k]) return state.cache[k];
  log(`Downloading Baofeng's stock file for ${KINDS[k].label} ${KINDS[k].stockName}...`);
  let shown = -1;
  const stock = await fetchStock(k, (got, total) => {
    const p = total ? Math.floor(got * 100 / total) : 0;
    if (p >= shown + 25) { shown = p; log(`  ${p} %`); }
  });
  log('  checked: it is ' + KINDS[k].stockFile);
  log("Loading MM9PDY's loader patch...");
  const patch = await fetchPatch(k, BASE);
  log('  checked.');
  return (state.cache[k] = { stock, patch });
}

$('b-flash').addEventListener('click', async () => {
  if ($('b-flash').disabled) return;
  const k = kind(), sk = stockKind(k);
  state.flashing = true; state.cancel = false; state.trace = [];
  $('log').textContent = ''; $('progress').value = 0;
  status('Preparing...');
  refresh();
  let link, port;
  try {
    // ask for the port first: Chrome only allows it straight after the click
    port = await navigator.serial.requestPort();
    let img, checks;
    const own = $('f-ufw').files[0], stock = $('stock').checked;
    if (stock) {                             // Baofeng's own firmware, with MM9PDY's loader added (the patched base)
      const o = await outsideFiles(sk);
      log("Adding the update loader to Baofeng's stock firmware...");
      img = await applyPatch(o.patch, o.stock);
      if (!ufwcheck(img).ok) throw new Error('the stock image failed its CRC check, so nothing was sent to the radio');
      checks = (await checkImage(img, o.stock, sk)).filter(c => c[0] !== 'Update mode');
    } else if (own) {                               // a .ufw of the user's own: the same checks, against itself for the stock bytes
      img = new Uint8Array(await own.arrayBuffer());
      log(`Using ${own.name} (${img.length} bytes).`);
      if (!ufwcheck(img).ok) throw new Error('that file fails its own CRC check, so nothing was sent to the radio');
      checks = (await checkImage(img, img, sk)).filter(c => c[0] !== 'Stock bytes' && c[0] !== 'Update mode');   // both compare it with itself here
    } else {
      const { stock, patch } = await outsideFiles(sk);
      log(`Putting HRL Firmware ${build(k).version} into it...`);
      ({ img, checks } = await prepareImage(stock, patch, build(k).bin, sk));
    }
    for (const [what, ok, detail] of checks) log(`  ${ok ? 'OK ' : 'NO '} ${what}: ${detail}`);
    if (!checks.every(c => c[1])) throw new Error('a check failed, so nothing was sent to the radio');
    // HRL: some radios' factory voice prompts differ from the update file's, and the loader then refuses at the end
    // (0x88, black screen). Make the checksum cover only what is written (lib/soundfix.js).
    let how;
    [img, how] = soundFix(img);
    if (!ufwcheck(img).ok) throw new Error('the voice-prompt fix failed its CRC check, so nothing was sent to the radio');
    log(`  OK  Voice prompts: ${how === 'fixed' ? 'checksum set to the written part (works with any factory prompts)' : 'already fixed'}`);
    status('Flashing: keep the cable in and the radio on.');
    link = new WebSerialLink(port);
    await link.open(APP_BAUD);
    const [ok, text] = await flashRadio(link, img, {
      log, progress: p => { $('progress').value = p; }, cancelled: () => state.cancel, trace: l => state.trace.push(l),
    });
    log((ok ? 'OK: ' : 'NOT DONE: ') + text);
    status(ok ? (stock ? "Done: Baofeng's stock firmware is on the radio. It restarts by itself." : own ? 'Done: the file is on the radio. It restarts by itself.' : `Done: HRL Firmware ${build(k).version} is on the radio. It restarts by itself.`) : 'Not done: ' + text,
      ok ? 'good' : 'bad');
  } catch (e) {
    const m = e.name === 'NotFoundError' ? 'No port was picked.' : e.message;
    log('Stopped: ' + m);
    status('Stopped: ' + m, 'bad');
    if (/open/i.test(m)) log('Another program probably has the cable open (CHIRP, a serial monitor, or this page in another tab). Close it and press Flash again.');
  }
  if (link) await link.close();
  state.flashing = false;
  refresh();
});

$('b-cancel').addEventListener('click', () => { state.cancel = true; });
$('b-trace').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([state.trace.join('\n') + '\n'], { type: 'text/plain' }));
  a.download = 'hrl-flash-log.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
for (const e of document.querySelectorAll('input')) e.addEventListener('change', () => { showBuild(); refresh(); });
$('f-ufw').addEventListener('change', () => { const f = $('f-ufw').files[0]; $('f-ufw-name').textContent = f ? 'Will flash ' + f.name : ''; });

$('nobrowser').hidden = canSerial;
loadLatest();
