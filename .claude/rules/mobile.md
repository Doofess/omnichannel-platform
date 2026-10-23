---
paths:
  - "apps/mobile/**"
---

# Mobile app (Expo)

- The app runs Expo SDK `~58.0.17`, React Native 0.88.0 and Expo Router. Check APIs against these versions with the Expo plugin skills or context7, not from memory.
- Hebrew is the default and lays out RTL; English is LTR. Use logical `start`/`end` styles instead of left/right, and flip direction icons yourself.
- Light and dark mode follow the device (D143–D144). Accents are black and yellow, and yellow is never text on white.
- Every role works fully on iOS and Android (D145). Screens call `/api/v1` only through `packages/api-client`, and their strings come from `packages/strings`.
- Run the mobile tests with `npx -y pnpm@12.4.1 --filter @omni/mobile test` (Jest). The full gate is `bash scripts/gate.sh`.
- The Expo MCP server stays off until an Expo/EAS account exists. EAS builds and store submissions are the user's to start.
