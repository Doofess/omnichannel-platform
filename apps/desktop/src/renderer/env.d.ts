// @omni/strings reads process.env.NODE_ENV to decide between failing loudly and showing a placeholder. The renderer has
// no Node (sandbox), so it guards with typeof; this declares the shape only for the web type check, and Vite replaces
// process.env.NODE_ENV at build time.
declare const process: { env: Record<string, string | undefined> } | undefined;
