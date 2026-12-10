# Palette v3

Three coordinated palettes for the owner to compare live. Every colour on screen, in the map, in the 3D model and in the illustrations comes from these roles. No literal outside the token file.

| Role | 1 شمس ونيل (default) | 2 برتقان | 3 غيط |
|---|---|---|---|
| `brand` big fields, live route | `#FFC21A` | `#FF6A1F` | `#1FB56B` |
| `deep` text, primary button, night ground | `#06343B` | `#111C3D` | `#0A2E23` |
| `support` progress, selection, rider's jacket | `#0E7C7B` | `#2F62E0` | `#E9EE5A` |
| `pop` one small accent per screen at most | `#FF6B4A` | `#FFD166` | `#FF7A45` |
| `ground` | `#F0F6F4` | `#F3F6FC` | `#F2F8F1` |
| `surface` | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` |
| `tint` quiet tiles | `#DCECE9` | `#E1E9FA` | `#DDF0DF` |
| `error` | `#C9302C` | `#B3261E` | `#C9302C` |

Night uses the same hues: ground is `deep` darkened, surfaces rise in two steps toward `support`, text is `ground`, `brand` stays.

Share of a screen: about 60% ground and surface, 30% brand or deep, 10% the rest. Text on `brand`: `deep`. White text on `brand` is never used for body text. All text meets 4.5:1, and 7:1 in the courier app.

## Map, day

| Feature | Rule |
|---|---|
| Town footprint | `ground` a step warmer and lighter than outside |
| Outside town | soft green toward `tint` |
| Lanes / streets / main roads | white, three clear widths; main roads carry a pale tint of `brand` and a soft casing |
| Canal | clear blue-green, never grey, with a lighter edge |
| Railway | thin dark line with ties, quiet |
| Labels | `deep` at about 70%, halo in the ground colour |
| Route ahead / done | `brand` with `deep` casing / `deep` at 25% |
