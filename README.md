# MitCad Measure

MitCad Measure is a separate Windows desktop companion for inspecting CAD
models. It uses MitCad's open-source geometry engine (`mitcad-cli`) for
imports, physical properties, wall analysis, and preview export. Model files
are processed locally.

## Features

- STEP, IGES, BRep, STL, OBJ, glTF/GLB, 3MF, and native `.mitcad` inputs.
- Exact B-rep volume, bounding dimensions, and density-based mass for
  supported solid CAD geometry.
- Mesh-based mass and size for STL/OBJ/glTF/3MF inputs.
- Minimum and maximum wall thickness with the MitCad wall-analysis query.
- A Three.js viewport with orbit, zoom, fit, and cached GLB previews.
- Local model/result caching to avoid repeating imports and expensive
  analysis for unchanged files.
- Heuristic suitability ranking and editable lot/unit cost estimates for CNC
  milling, turning, sheet metal, casting, forging, and additive manufacturing.
  The estimates use the selected material, geometry features, quantity, and
  local editable rates; they are not supplier quotes or manufacturing advice.
- Offline Windows packaging with a bundled MitCad CLI runtime and an Inno
  Setup installer.

3MF is converted to STL for the MitCad CLI import path. Its analysis is
therefore mesh-based, and color/material metadata is not used for density.
The density field applies to bodies without a material; existing body
materials take precedence.

Thickness is sampled from face points along inward normals. The query uses a
0.02 mm mesh deviation; it is not an exact minimum-inscribed-sphere
measurement, and narrow rims or sharp corners can report a longer reading.
The result panel calls this out rather than presenting it as an exact
manufacturing guarantee.

## Run on Windows

### Open the source in Visual Studio

1. In Visual Studio, select **Git > Clone Repository** and enter
   `https://github.com/youngjoongkim-coder/mitcad-measure`.
2. Select **File > Open > Folder** and choose the cloned `mitcad-measure`
   folder if Visual Studio does not open it automatically.
3. Install Node.js 20 or newer. In Visual Studio's terminal, run `npm install`
   and `npm test`.

This is an Electron/JavaScript project, not a C# `.sln` project. Visual Studio
can clone and edit it as a folder; Node.js runs the app and its tests.

### Run the app

1. Install MitCad and locate its `mitcad-cli.exe`.
2. Install Node.js 20 or newer.
3. In this directory run `npm install`, then `npm start`.
4. Choose `mitcad-cli.exe` with **엔진 연결**, then open or drop a model.

To build the offline Windows app, set `MITCAD_RUNTIME_DIR` to the extracted
MitCad Windows runtime directory containing `bin/mitcad-cli.exe`. On Windows,
install Inno Setup 6 to also create an installer. From Linux or macOS, provide
an extracted Windows Electron runtime with `ELECTRON_RUNTIME_DIR`. Then run
`npm install` and `npm run dist:win`.
The portable app is written to `dist/win-portable/`, and the setup program to
`dist/installer/MitCadMeasureSetup.exe`. The CLI runtime is bundled for
offline use; no network access is required after installation.

The cost profile, including currency, quantity, material, density, material
price, hourly rates, and setup fees, is saved locally. Currency changes do not
perform exchange-rate conversion. Automatic material detection uses STEP
material metadata when available and otherwise states its default assumption.

## Development

```sh
npm install
npm test
npm start
```

The project is MIT-licensed. MitCad is also MIT-licensed; see the upstream
project at https://github.com/mitcad/Mitcad.
