# Assets and libraries

The project created the `public/icons/atlas-*.png` icons in VectorCraft and exported them from `art/`.

The other icons in `public/icons/` come from [StarOS_Map](https://github.com/blackcancer/StarOS/tree/master/StarOS_Map) by Blackcancer, revision 223d8d305c03fdcd5070afe9862ff3eedf6eeb1d.
They are licensed under [Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/).
DynMap distributes these icons unchanged and may adjust their size and color at display time.
StarOS_Map also inspired the space background, type-specific markers and navigation between systems.

DynMap reads assets served under `/assets/` from the configured StarMade installation.
The build prepares the atlases and shaders under `/render-assets/` from the same installation. The repository excludes those game assets. Their respective authors retain all rights.

Three.js, StarMade-3D and StarMade-Decoder use the MIT license.
StarMade-3D includes the maintained OgreMax loader. See that package's THIRD_PARTY_NOTICES.md.

## VectorCraft icons from StarMade Logic

MIT License

Copyright (c) 2026 InitSysRev

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## StarMade-DB 2.5.2

npm installs StarMade-DB 2.5.2 under the MIT license (Copyright 2024 StarMade-DB Contributors). The npm lockfile verifies package integrity. The Signals mod is optional and distributed separately.

npm installs the Three.js, StarMade-3D and StarMade-Decoder licenses in their respective packages. Retain these notices in derivative distributions.
