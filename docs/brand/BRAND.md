# Identity: Дневник скальпера

The product name stays «Дневник скальпера» until a replacement below is approved.

## The mark: horns over the bottom line

Two tapered bronze horns stand on a plinth bar, and a thin turquoise rule sits underneath.
The bar and the rule together are the accountant's **double rule**, drawn under a final total.
One shape carries the three ideas of the product:

- **monument**: the bronze bull on its plinth, the same figure as the 3D sculpture on the Today screen;
- **discipline**: the plinth is what the trader stands on (rules, limits, plan);
- **record keeping**: the double rule closes the books on the day.

The bull stays the primary symbol. The mark is a sign for it, never a replacement for the sculpture.

| File | Use |
|---|---|
| `public/brand/mark.svg` | colour mark on dark grounds |
| `public/brand/mark-light.svg` | colour mark on light grounds (deeper bronze and turquoise for contrast) |
| `public/brand/mark-mono.svg` | one colour (`currentColor`): empty states, stamps, print |
| `public/brand/icon.svg` | app icon: dark plaque, hairline bronze edge |
| `public/brand/icon-maskable.svg` | Android/desktop maskable icon, mark inside the 80% safe circle |
| `public/favicon.svg` | simplified 16px drawing, follows the browser's light/dark scheme |
| `public/icons/*.png` | 192/512, maskable 192/512, apple-touch 180, favicon 32 |

Clear space: half the mark's height on every side. Minimum size: 16px (favicon drawing), 24px (full mark).
Never: outline it, add a glow, tilt it, recolour the horns turquoise, or set it on a photo.

## Colour

| Token | Dark | Light | Role |
|---|---|---|---|
| Ground | `#050708` | `#edf1f0` | page |
| Bronze | `#e2b07a → #a8733f → #6a4426` | `#9a6436 → #4d2f1a` | the mark, the sculpture, brand moments only |
| Turquoise | `#35e0c8` | `#08887d` | gains, the rule under the total, focus |
| Crimson | `#ff4d6d` | `#b0153e` | losses |
| Amber | `#ff9f43` | `#b3600a` | warnings and limits |

Bronze is the brand; turquoise and crimson are data. Bronze never encodes a number.

## Typography

| Role | Face | Setting |
|---|---|---|
| Display and headings | **Inter Tight** (variable, Cyrillic) | 600–700, tracking −0.03em at display sizes |
| Interface and text | **Inter** (variable) | 400–600, 16px base |
| Every figure: prices, P&L, R, time | **JetBrains Mono** (variable) | tabular numerals |

Space Grotesk was the previous display face. It has no Cyrillic, so Russian headings fell back to the system font
and mixed two typefaces inside one heading. Inter Tight fixes that and sits naturally beside Inter.

## Loading and empty states

- Loading: skeleton bars shimmer in place of numbers; while the 3D bull loads, its stage shows the mono mark
  with the turquoise rule drawing left to right. No spinners.
- Empty: the mono mark at low contrast, one plain sentence, one action. No illustrations, no pressure to trade more.

## Three name proposals (not adopted)

Each was checked only against obvious conflicts in this context; a trademark search is needed before adopting one.

### 1. Сальдо (Saldo): direction "Ledger"
The balance at the bottom of the account. Short, understood in Russian and in Latin script, and it says what the product
does: closes each day with an honest total. Visual: dark ledger, double rules as the main graphic device,
mono figures leading, bronze used like the ink of a signed total. The current mark fits it without change.

### 2. Постамент (Plinth): direction "Monument"
Discipline is the base the bull stands on. Visual: monumental Inter Tight at very large sizes, warm limestone light theme
(`#f3f0ea`), bronze sculpture lit like a museum piece, generous spacing. Strongest fit with the cinematic mode.

### 3. Литьё (Cast): direction "Foundry"
Every trade is cast into the record and cannot be quietly changed. Visual: engraved hairlines, entries numbered like cast
serials (№ 0147), bronze surfaces with a satin finish, very restrained colour. Most austere of the three.

Recommendation: **Сальдо**. It is the clearest name, it works in both scripts, and it matches the mark's double rule.
