# Changelog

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
