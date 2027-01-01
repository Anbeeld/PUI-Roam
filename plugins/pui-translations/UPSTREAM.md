# Russian translation sources

The Russian [catalog index](https://github.com/d0nperinion/pi/blob/1bd0c1023c807c2a9733d357c9d98d59a305022b/apps/roam/plugins/translations/catalogs/ru.ts) and [catalog directory](https://github.com/d0nperinion/pi/tree/1bd0c1023c807c2a9733d357c9d98d59a305022b/apps/roam/plugins/translations/catalogs/ru) come from d0nperinion’s Pi fork at commit `1bd0c1023c807c2a9733d357c9d98d59a305022b`, including the plural helper, glossary and plugin descriptions. The [upstream MIT license](https://github.com/d0nperinion/pi/blob/1bd0c1023c807c2a9733d357c9d98d59a305022b/LICENSE) is included in [LICENSE](LICENSE).

## Adaptations for Pi Roam 1.12.0

- Register Russian from a managed PUI web facet. The catalog index uses an inferred type in place of the upstream plugin’s private language type.
- Remove 71 keys absent from the published English catalogs. Add `newest`, `goToNewest` and `errors` for HTML widgets and `toolsHeading` and `unsupported` for port forwarding. Align port controls and descriptions with the published settings.
- Apply PUI Roam branding to Home and onboarding.
