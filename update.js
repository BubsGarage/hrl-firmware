// HRL Firmware: updating a radio that already runs it, over the cable or Bluetooth. By Hamer Radio Labs.
//
// The same steps as the terminal installer (hrl-install.py, radio_update.py), with Open UV-5R Mini's web updater
// (lib/updater.js, lib/patch.js, lib/remote.js, unchanged): the radio says what it runs; the page finds that build in
// firmware/index.json by the radio's own checksum, makes a patch from it to the newest build here, asks the radio
// (UPDATE AVAILABLE, the user presses MENU), sends the patch and the apps that changed, and the radio swaps them in and
// restarts. Until it has all of it, checked, the radio runs its old firmware unchanged.

import { radioInfo, askRadio, waitMenu, install, bye, Refused } from './lib/updater.js';
import { systemOf, headOf, modulesOf, sectorSum } from './lib/patch.js';
import { SerialRemote, BleRemote } from './lib/remote.js';
import { sha256 } from './lib/ufw.js';

const $ = id => document.getElementById(id);
const BASE = new URL('.', import.meta.url).href;
const vkey = v => v.split('.').map(Number);
const newer = (a, b) => { const x = vkey(a), y = vkey(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

let busy = false, index = null;
const bins = {};
const log = t => { const l = $('up-log'); l.textContent += t + '\n'; l.scrollTop = l.scrollHeight; };
const status = (t, k = '') => { const s = $('up-status'); s.textContent = t; s.className = 'status ' + k; };

async function getIndex() {
  if (!index) {
    const r = await fetch(BASE + 'firmware/index.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error('index.json: ' + r.status);
    index = await r.json();
  }
  return index;
}

async function getBin(v) {
  if (bins[v.file]) return bins[v.file];
  const r = await fetch(BASE + 'firmware/' + v.file);
  if (!r.ok) throw new Error(v.file + ': ' + r.status);
  const b = new Uint8Array(await r.arrayBuffer());
  if (await sha256(b) !== v.sha256) throw new Error(v.file + ' is damaged (SHA-256 differs). Reload the page.');
  return (bins[v.file] = b);
}

// the HRL build the radio runs: by its name first, then by its checksum among all of them
async function running(have, idx) {
  const sumOf = async v => { const s = systemOf(await getBin(v)); return s ? sectorSum(s) : -1; };
  const m = /hrl(\d+(?:\.\d+)*)/.exec(have.build || '');
  const named = m && idx.versions.find(v => v.version === m[1]);
  if (named && await sumOf(named) === have.sum) return named;
  for (const v of [...idx.versions].reverse()) {
    if (v === named) continue;
    if (await sumOf(v) === have.sum) return v;
  }
  return null;
}

// NRF radios: firmware/nrf.json lists each version's build per stock version (nrf = V0.27, nrfhw10 = V0.26, which
// differ only in the PTT wiring). The radio's own checksum says both which version it runs and which of the two it is.
async function nrfPlan(have) {
  const r = await fetch(BASE + 'firmware/nrf.json', { cache: 'no-cache' });
  if (!r.ok) throw new Refused('the NRF builds could not be loaded (' + r.status + '). Try again later.');
  const N = await r.json();
  const hist = N.history || [{ version: N.version, files: N.files }];
  for (const h of hist) {
    for (const [k, f] of Object.entries(h.files)) {
      const s = systemOf(await getBin(f));
      if (s && sectorSum(s) === have.sum) {
        log(`That is HRL Firmware ${h.version} for NRF${k === 'nrf' ? ' V0.27' : ' with its PTT buttons swapped (hardware V1.0)'}.`);
        return { latest: { version: N.version, ...N.files[k] }, cur: { version: h.version, ...f } };
      }
    }
  }
  throw new Refused("this NRF radio runs a build this page can't place, so it can't tell V0.27 from V0.26. Use New install (Flash it) once; updates work after that.");
}

async function update(kind) {
  if (busy) return;
  busy = true; refresh();
  $('up-log').textContent = ''; $('up-progress').value = 0;
  status('Connecting...');
  let link = null;
  try {
    link = kind === 'ble' ? new BleRemote() : new SerialRemote();
    await link.open();
    log('Connected over ' + (kind === 'ble' ? 'Bluetooth' : 'the cable') + '.');
    const have = await radioInfo(link);
    log(`The radio runs ${have.build}, battery ${have.batt} %.`);
    if (!/hrl/i.test(have.build || '')) throw new Refused("this radio isn't running HRL Firmware. Use Flash it above instead.");
    const idx = await getIndex();
    let latest = idx.versions.find(v => v.version === idx.latest);
    let image = await getBin(latest), sys = systemOf(image), head = headOf(sys);
    let cur;
    status('Finding which version it runs...');
    if (head.kind !== have.kind) {           // not an NRFB: try the NRF builds
      ({ latest, cur } = await nrfPlan(have));
      image = await getBin(latest); sys = systemOf(image); head = headOf(sys);
      if (head.kind !== have.kind) throw new Refused("this radio isn't a kind HRL Firmware is made for.");
    } else {
      cur = await running(have, idx);
      if (cur) log(`That is HRL Firmware ${cur.version}.`);
    }
    if (head.layout !== have.layout) throw new Refused('this radio needs one full flash first: use Flash it above.');
    if (cur) { /* found */ }
    else log("It runs a build this page doesn't have: the whole system goes, which may not fit. Flash it above if this fails.");
    if (cur && !newer(latest.version, cur.version) && cur.version !== latest.version)
      log(`It is newer than ${latest.version}; it gets ${latest.version}.`);
    const mods = modulesOf(image).filter(m => !have.mods.some(x => x.at === m.at && x.crc === m.crc));
    const system = sectorSum(sys) !== have.sum;
    if (!system && !mods.length) {
      status(`Up to date: HRL Firmware ${latest.version} is on the radio.`, 'good');
      log('Nothing to send.');
      await bye(link);
      return;
    }
    if (have.batt < 30) throw new Refused('charge the battery first (30 % or more). Nothing was changed.');
    log(`To send: ${system ? 'the system' : ''}${system && mods.length ? ' and ' : ''}${mods.length ? mods.map(m => m.name).join(', ') : ''}.`);
    const c = { sys, head };
    await askRadio(link, system, mods.length, head.build.slice(0, 20), mods.length ? ['APPS: ' + mods.map(m => m.name).join(', ')] : []);
    status('Press MENU on the radio (it shows UPDATE AVAILABLE).');
    log('Waiting for MENU on the radio...');
    const r = await waitMenu(link, () => busy, 120000);
    if (r !== 'go') {
      await bye(link);
      throw new Refused(r === 'no' ? 'Later was chosen on the radio. Nothing changed.' : 'Nobody pressed MENU on the radio. Nothing changed.');
    }
    status('Sending: keep the radio on.');
    const old = cur ? systemOf(await getBin(cur)) : null;
    await install(link, have, c, {
      system, mods, old, log,
      progress: (a, n) => { $('up-progress').value = n ? a / n : 0; },
    });
    $('up-progress').value = 1;
    log('Done: the radio restarts.');
    status(`Done: HRL Firmware ${latest.version} is going in. The radio restarts by itself.`, 'good');
  } catch (e) {
    const m = e.name === 'NotFoundError' ? 'nothing was picked.' : e.message;
    log('Stopped: ' + m);
    status('Stopped: ' + m, 'bad');
    if (e.name === 'NotFoundError' && kind === 'ble') log('Radio not in the list? Don\'t pair it in your phone or computer\'s Bluetooth settings: if it is paired there, "forget" it, then try again and pick it from this page\'s list. Bluetooth must be on in the radio. Brave: turn on brave://flags/#brave-web-bluetooth-api. iPhone and iPad browsers can\'t do Bluetooth: use the cable or an Android phone or computer.');
    if (/open/i.test(m) && kind !== 'ble') log('Another program probably has the cable open (CHIRP, a serial monitor, or this page in another tab). Close it and try again.');
  }
  if (link) try { await link.close(); } catch { /* */ }
  busy = false; refresh();
}

function refresh() {
  const s = 'serial' in navigator, b = 'bluetooth' in navigator;
  $('b-up-cable').disabled = busy || !s;
  $('b-up-ble').disabled = busy || !b;
  const n = $('up-nolink');
  n.hidden = s && b;
  n.textContent = !s && !b ? "This browser can't reach the radio: use Chrome or Edge on a computer, or Chrome on Android."
    : !s ? 'No cable here (a phone): update over Bluetooth.' : 'No Bluetooth in this browser: update over the cable.';
}

$('b-up-cable').addEventListener('click', () => update('cable'));
$('b-up-ble').addEventListener('click', () => update('ble'));
refresh();
