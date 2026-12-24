const path = require('path');
const { getDefaultConfig } = require('@react-native/metro-config');
const { withMetroConfig } = require('react-native-monorepo-config');

const coreRoot = path.resolve(__dirname, '../react-native');
const ocrRoot = path.resolve(__dirname, '../ocr');
const repoRoot = path.resolve(__dirname, '../..');

/**
 * Metro configuration resolving both sibling workspace packages:
 * - `@datacomvn/tiny-aero-ner`     (`packages/react-native`, includes Excel)
 * - `@datacomvn/tiny-aero-ner-ocr` (`packages/ocr`, optional OS-native OCR/QR)
 *
 * @type {import('metro-config').MetroConfig}
 */
const config = withMetroConfig(getDefaultConfig(__dirname), {
  root: coreRoot,
  dirname: __dirname,
  conditions: ['datacomvn-tiny-aero-ner-source'],
});

config.watchFolders = [
  ...(config.watchFolders || []),
  ocrRoot,
  repoRoot,
];

config.resolver = {
  ...config.resolver,
  extraNodeModules: {
    ...(config.resolver?.extraNodeModules || {}),
    '@datacomvn/tiny-aero-ner': coreRoot,
    '@datacomvn/tiny-aero-ner-ocr': ocrRoot,
    fflate: path.join(coreRoot, 'node_modules/fflate'),
  },
};

module.exports = config;
