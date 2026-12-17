# StarMade DynMap v1.4.0

StarMade DynMap is a standalone 3D map for a StarMade server. Build this source archive on the target machine. You can run it without StarMade-Admin or a checkout of any other repository.

Use the language selector in the header to choose French, English, German, Spanish, Russian or Japanese. Press **F1** or choose **Help** to open the searchable guide.

## Upgrading from 1.3

Build the assets and a complete new release before switching over. The model cache uses a new revision. Allow time for previews to regenerate on the first start. Keep the previous release for rollback.

## Browser rendering

Detailed models use the StarMade-3D 1.6.0 lighting pipeline. A preview stays visible while a worker prepares the final geometry. CPU lighting is the default. To try hardware WebGPU with CPU fallback, open the map over HTTPS with `?lighting=webgpu`. Private block data is available only to authorized administrators and stays out of persistent browser storage.

## Requirements

Use Linux x86-64, Node.js 24.x (minimum 24.15.0, tested with 24.24.0), npm, the Node.js headers, a full JDK 24, Python 3, make, g++, ImageMagick 7 (`magick`) and unzip. The first `npm ci` needs access to the npm registry. Run the service as an unprivileged user with read access to the game, its libraries and the world, and write access to the map directory.

Before extracting the archive, run `sha256sum -c StarMade-DynMap-v1.4.0.tar.gz.sha256`. Extract the map outside the game directory. From the extracted directory, set up the JDK and create a local configuration file.

```sh
# If you use nvm, run nvm install and then nvm use from the project root.
node --version
export JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")"
export PATH="$JAVA_HOME/bin:$PATH"
export LD_LIBRARY_PATH="$JAVA_HOME/lib/server${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
cp config/standalone.json config/local.json
```

In `config/local.json`, set `game.directory` to the directory containing `StarMade.jar`. Set `game.world` to the name of the world under `server-database`. Relative paths start at the configuration directory. The template assumes the game is in a sibling directory named StarMade. Keep caches outside the game directory. By default, the map listens on `127.0.0.1:8006` and uses the Default 64 texture pack.

## Build and start

```sh
npm ci
npm run build:assets -- config/local.json
npm run build:client
npm run build:release -- var/releases/v1.4.0 config/local.json
node scripts/verify-release.js var/releases/v1.4.0
ln -s releases/v1.4.0 var/current
npm start
```

Open the [local map](http://127.0.0.1:8006/) and check [service health](http://127.0.0.1:8006/api/health). Use the same Java environment on subsequent starts. The server generates models in the background. Public visibility depends on which models are ready. Without the optional StarMade-DB feed, the map receives updates as the game saves data.

## Remote access and sign-in

Place an HTTPS reverse proxy in front of the local service. Forward HTTP requests to Node and keep the application directory private. To enable StarMade sign-in, create `var/releases/dynmap-auth.json` before startup. Use the exact HTTPS origin of the map with no trailing slash. Replace the example hostname with your own.

```json
{"origin":"https://carte.example.org:8006","admins":[]}
```

Session cookies require HTTPS. The server contacts the StarMade registry. Keep private files outside `public`. The archive excludes the game, its textures and the Signals mod.

## Upgrading

Build each release in a new directory at its final location. The build fixes configuration and module paths in place. After a configuration change, build under a new name, verify the manifest, stop the service and switch the `var/current` link. Keep the old target for rollback. Do not move a compiled release. The manifest checks critical files. It does not sign the entire dependency tree.

StarMade DynMap © 2026 InitSysRev is distributed under the [MIT license](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for individual assets and libraries.

## Installing from a package

Download `starmade-dynmap-1.4.0.tgz` and its SHA-256 checksum from the [GitHub release](https://github.com/blackcancer/StarMade-DynMap/releases/tag/v1.4.0). Place both files in an empty directory, then verify and extract the package.

```sh
sha256sum -c starmade-dynmap-1.4.0.tgz.sha256
tar -xzf starmade-dynmap-1.4.0.tgz
cd package
```

Follow the configuration and build instructions above. The package includes `npm-shrinkwrap.json` for `npm ci`. If your account has read access to GitHub Packages, you can also get `@blackcancer/starmade-dynmap` from `https://npm.pkg.github.com`.

You can also download the same source package from npm with `npm pack starmade-dynmap@1.4.0`. Extract it and follow the build instructions above.
