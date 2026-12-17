# Changelog

## 1.4.0 — 2026-12-17

- Keep previews visible while browser workers build detailed geometry. Reuse models when moving between stations and docked turrets.
- Render local lighting with StarMade-3D 1.6.0, match the Isanth materials and resolve sunlight by star system. CPU lighting is the default. Use `?lighting=webgpu` to try hardware tracing with CPU fallback.
- Generate supported planetary terrain in the browser with StarMade-WorldGen and stream authorized model data in compact form.
- Improve camera panning and limit server memory use when multiple administrators explore different areas.
- Rebuild the assets and the full release before switching over.

## 1.3.0

- Show a coarse preview first and refine visible models as the camera moves closer. Selected entities take priority.
- Reuse unchanged segments, identical blueprints and worker processes. Keep SMD3 previews compact and expand native blocks on demand.
- Transfer binary geometry and batch identical visible previews into one draw call. Browsers can reuse public meshes after the server checks access and content again.

- Use StarMade-Decoder 2.5.4 and StarMade-3D 1.5.0 to stream compact segments, share neighbor lookups and decode planetary edges with the installed geometry.
- Recover retired block shapes and texture colors from the optional game backup. Current and custom definitions take priority.
- Rebuild assets and the full release when upgrading. The new cache revision automatically replaces outdated entity models.

## 1.2.0

- Switch between French, English, German, Spanish, Russian and Japanese from the header or Preferences. The map remembers your choice.
- Press F1 or open Help for a searchable guide with eight chapters, a visual legend, keyboard shortcuts and links to map tools.
- The language selector and help button stay visible on mobile, even with the ribbon collapsed.

## 1.1.2

- The standalone archive and npm package now include installation instructions, the changelog and third-party notices in English.

## 1.1.1

- Restored corner block and rail orientations in legacy SMD3 v2 blueprints. The server now sends shared vertex data only once for both 3D rendering attributes.
- Close-up views and the 3D inspector now load the game's detailed block models. Crossed planes on planets retain their orientation, and the ground remains visible through gaps in their textures.
- Fixed a cactus generation error that prevented some desert planets from appearing.

## 1.1.0

- Grouped contacts by position and reused stable groups during camera rotation.
- Moved mesh preparation to a worker and added a 64 MiB server cache for model responses.
- Switched development and server builds to Node.js 24.x, starting with 24.15.0.
- Updated StarMade-DB to 2.5.2, StarMade-Decoder to 2.5.2 and StarMade-3D to 1.4.2 for StarMade 0.305.11.
- Regenerated cached models on first use of the new SDKs.

## 1.0.0

First standalone Linux release. No administration panel is required.

- Continuous 3D navigation with a camera target marker, scale, search and radial icon groups.
- Progressive entity rendering, asynchronous model loading and Default 64 textures.
- Faction territories, celestial bodies, route planning, bookmarks and carrier jump range.
- Player and entity tracking from the database and save files. The Signals feed adds position and stealth updates.
- StarMade authentication with visibility filtering for each player.
- Locked dependencies and local builds using the operator's game assets.

Previous caches are excluded. Allow time for the server to generate models on first startup.
