const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '..');

const config = getDefaultConfig(projectRoot);

// Allow importing the shared pure-TS PassengerNER engine directly from ../src and ../baseline
config.watchFolders = [
  path.resolve(workspaceRoot, 'src'),
  path.resolve(workspaceRoot, 'baseline'),
];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
];

module.exports = config;
