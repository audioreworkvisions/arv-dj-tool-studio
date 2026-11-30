# Third-party software

The portable includes Electron and the Windows FFmpeg executable. Build and test tools are development dependencies. See package-lock.json for exact resolutions and the individual packages for copyright and license texts.

| Component | Use and distribution |
| --- | --- |
| Electron 45.5.0 | Windows x64 desktop shell. Electron is MIT licensed. Chromium, Node.js, SQLite and other components have their own notices. The unpacked distribution includes LICENSE.electron.txt and LICENSES.chromium.html. [Electron licenses](https://github.com/electron/electron/blob/main/LICENSE) |
| ffmpeg-static 5.3.0 | Local executable locator and downloader. The package and the distributed FFmpeg executable have separate licenses. The package includes its LICENSE. [Package source](https://github.com/eugeneware/ffmpeg-static) |
| FFmpeg 6.1.1 essentials, Gyan Windows x64 | The included build identifies itself as GPLv3. Its ffmpeg.exe.LICENSE and ffmpeg.exe.README ship beside ffmpeg.exe in resources/app.asar.unpacked/node_modules/ffmpeg-static. The README identifies the component versions and build configuration. [Corresponding FFmpeg revision](https://github.com/FFmpeg/FFmpeg/commit/e38092ef93) · [Windows build provider](https://www.gyan.dev/ffmpeg/builds/) |
| Rubber Band 1.8.1 | Compiled into the bundled FFmpeg. The app calls the rubberband filter through a local child process. [Rubber Band licensing and source](https://breakfastquay.com/rubberband/) · [FFmpeg filter](https://ffmpeg.org/ffmpeg-filters.html#rubberband) |
| electron-builder | MIT, development and portable packaging. [Source](https://github.com/electron-userland/electron-builder) |
| ESLint, globals, Prettier | MIT, development-time linting and formatting. [ESLint](https://github.com/eslint/eslint) · [globals](https://github.com/sindresorhus/globals) · [Prettier](https://github.com/prettier/prettier) |

## DSP selection

The repository already contained a local onset/tempo/structure analyzer. Its typed-array implementation runs in a module Worker. Essentia.js provides a WASM alternative under AGPLv3 with separate licensing options. Adding its runtime would duplicate the existing analysis pipeline. [Essentia.js project](https://github.com/MTG/essentia.js) · [Essentia licensing](https://essentia.upf.edu/licensing_information.html)

Signalsmith Stretch provides an MIT-licensed official WASM AudioWorklet build. SoundTouch provides a C++ LGPL implementation supporting Windows. Rubber Band already ships in this exact FFmpeg binary. A preparatory render permits a shared playback path for live and offline sessions and shifts stretching CPU cost to loading or tempo changes. This decision was verified using the actual Windows filter and a frequency regression test. The previously declared Signalsmith package has been removed. [Signalsmith release](https://github.com/Signalsmith-Audio/signalsmith-stretch/blob/main/web/release/README.md) · [SoundTouch](https://www.surina.net/soundtouch/)

External distribution of a binary containing GPL software requires meeting the corresponding-source and license obligations for the complete distributed build. The development artifact includes vendor notices. A complete corresponding-source distribution for the Gyan binary has not been assembled here.
