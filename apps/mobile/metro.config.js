const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The shared workspace packages are TypeScript source that imports siblings with an explicit `.js`
// specifier (NodeNext style). Metro does not map `./x.js` to `./x.ts`, so retry as TypeScript.
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? ((ctx, name, plat) => ctx.resolveRequest(ctx, name, plat));
  if (moduleName.startsWith('.') && moduleName.endsWith('.js')) {
    const stem = moduleName.slice(0, -3);
    for (const candidate of [stem + '.ts', stem + '.tsx']) {
      try {
        return resolve(context, candidate, platform);
      } catch {
        // try the next candidate, then the original specifier
      }
    }
  }
  return resolve(context, moduleName, platform);
};

config.resolver.assetExts.push('html');

module.exports = config;
