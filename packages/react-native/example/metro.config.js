const path = require('path');
const { getDefaultConfig } = require('@react-native/metro-config');
const { withMetroConfig } = require('react-native-monorepo-config');

const root = path.resolve(__dirname, '..');
const repoRoot = path.resolve(__dirname, '../../..');

/**
 * Metro configuration for the unified `@datacomvn/tiny-aero-ner` example app
 * (Text NER C++20 + Excel `.xlsx` + OS-native Vision / ML Kit OCR & QR).
 *
 * @type {import('metro-config').MetroConfig}
 */
const config = withMetroConfig(getDefaultConfig(__dirname), {
  root,
  dirname: __dirname,
  conditions: ['datacomvn-tiny-aero-ner-source'],
});

config.watchFolders = [...(config.watchFolders || []), repoRoot];

module.exports = config;
