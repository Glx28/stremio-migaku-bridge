# Stremio Migaku Bridge 0.0.4

Timestamp spacing hotfix for v0.0.3.

- Fixed cue timestamps reserving 128px of vertical space each. The width remains 128px; start and end times now sit together in a compact stack.
- Preserved the 28px timestamp text and touch-sized seek controls.

Verification: 130 automated tests pass, including CSS contract assertions for the vertical flex sizing. The owner-reported live layout should be visually rechecked after installing this build.
