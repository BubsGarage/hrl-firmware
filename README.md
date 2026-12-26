# HRL Firmware

Custom firmware (WABI, *Way Above Baofeng's Intent*) for the Baofeng **UV-5G Mini / UV-5R Mini, NRFB kind**, from
Hamer Radio Labs, a Bub's Garage project.

**Flash it from your browser:** https://bubsgarage.github.io/hrl-firmware/
(Chrome or Edge on a computer, plus the K1 programming cable.)

Already on HRL Firmware? The same page updates it over the cable or Bluetooth (Android Chrome), sending only what
changed. Each [release](https://github.com/BubsGarage/hrl-firmware/releases) also has a zip with a
terminal installer: unzip it and run `python3 hrl-install.py` with the radio switched on normally.

## How the flasher works

Everything happens in your browser. The page loads the newest HRL build from `firmware/`, downloads Baofeng's own
stock update file for your radio's version from where it is published, adds MM9PDY's update loader to it, puts HRL
Firmware into its app slot, checks the result, and sends it to the radio over Web Serial. This repository never
holds Baofeng's firmware.

## Credits

- Made from [Open UV-5R Mini](https://github.com/MegaTheLEGEND/Open-UV5R-Mini) by MegaTheLEGEND and contributors.
  The flasher and updater code in `lib/` is theirs (`lib/flasher.js` with two HRL fixes, marked at its top).
- Update loader: [MM9PDY's Codeplug Studio](https://github.com/pskillen/mm9pdy-firmware), unmodified (`vendor/mm9pdy`).
- Licence: MIT with the Commons Clause and a credit condition ([LICENSE.md](LICENSE.md)). Free to use and share, not
  to be sold.

Baofeng didn't make HRL Firmware and doesn't support it. Only transmit where your license allows.

## Publishing a new version (for Bub)

    ./release.sh 1.5.3 ~/Downloads/hrl-firmware-1.5.3.zip

It copies the new build into `firmware/`, adds it to `index.json` and points `latest.json` at it, pushes the site, and makes the GitHub release
with the installer zip attached.
