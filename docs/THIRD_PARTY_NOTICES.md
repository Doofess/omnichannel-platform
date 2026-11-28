# Third-party notices

## Phosphor Icons

Every icon the Android app and the Windows app draw is a shape from Phosphor Icons, duotone weight (D445), but one: the receptionist's role icon (`Waiter`, a person in a jacket with a bow tie) is drawn for the app in the same style, because Phosphor has no such shape (D514); it is the project's own work and carries no outside licence. The week icon of the calendar's views (`CalendarWeek`, S33) is Phosphor's `CalendarDots` with its two rows of dots replaced by one row of three: an adapted Phosphor shape under the same MIT licence. Source: https://github.com/phosphor-icons/core, `assets/duotone/<name>-duotone.svg`. The 55 Phosphor shapes, the adapted week icon and the one drawn for the app are written out as path data in `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/AppIcons.kt` and `apps/desktop/src/renderer/ui/icons.ts`; neither app depends on an icon library. They show as page-title icons, in the bottom bar and the side menu, as the four time-of-day icons of the Home title, and on buttons and small marks (add, edit, call, tick, close, previous, next, update), and the Light, Dark and Device setting choices of Settings (sun, moon, and a phone or a monitor), and before each staff role's word (D514) and each calendar view's word (S33).

The licence text, copied from the source:

```
MIT License

Copyright (c) 2023 Phosphor Icons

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
```

## WhatsApp

WhatsApp and the WhatsApp logo are trademarks of WhatsApp LLC. The Android app and the Windows app show WhatsApp's official one-colour glyph, unchanged, on the buttons that open WhatsApp, under WhatsApp's brand guidelines (https://www.meta.com/brand/resources/whatsapp/whatsapp-brand/; D460). Source file: `Digital_Glyph_Black_RGB_2026.svg` from WhatsApp's brand resource package, in `apps/desktop/src/renderer/ui/brand/whatsapp.svg` and, as a vector drawable, `apps/android/app/src/main/res/drawable/brand_whatsapp.xml`. This app is not affiliated with or endorsed by WhatsApp.
