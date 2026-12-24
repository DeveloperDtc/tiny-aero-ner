const path = require('path');
const corePkg = require('../react-native/package.json');
const ocrPkg = require('../ocr/package.json');

module.exports = {
  project: {
    ios: {
      automaticPodsInstallation: true,
    },
  },
  dependencies: {
    [corePkg.name]: {
      root: path.resolve(__dirname, '../react-native'),
      platforms: {
        // Codegen script incorrectly fails without this
        // So we explicitly specify the platforms with empty object
        ios: {},
        android: {},
      },
    },
    [ocrPkg.name]: {
      root: path.resolve(__dirname, '../ocr'),
      platforms: {
        ios: {},
        android: {},
      },
    },
  },
};
