// Injects a release signingConfig that reads credentials from keystore.properties
// (default: ~/.rainytoken/keystore.properties, or $RAINY_KEYSTORE_PROPERTIES).
// Build fails fast with a clear message when the file is missing.
const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const RELEASE_BLOCK = `
        // RAINY_RELEASE_SIGNING
        release {
            def props = new Properties()
            def propsFile = file(System.getenv("RAINY_KEYSTORE_PROPERTIES") ?: "\${System.getProperty("user.home")}/.rainytoken/keystore.properties")
            if (!propsFile.exists()) {
                throw new GradleException("Release keystore properties not found at \${propsFile}. See docs/DELIVERY.md")
            }
            props.load(new FileInputStream(propsFile))
            def storePath = props["storeFile"]
            def storePass = props["storePassword"]
            def alias = props["keyAlias"]
            def keyPass = props["keyPassword"]
            if (!storePath || !storePass || !alias || !keyPass) {
                throw new GradleException("keystore.properties must define storeFile, storePassword, keyAlias, keyPassword")
            }
            storeFile file(storePath.toString())
            storePassword storePass.toString()
            keyAlias alias.toString()
            keyPassword keyPass.toString()
        }
`;

module.exports = function withReleaseSigning(config) {
  return withDangerousMod(config, ['android', async (cfg) => {
    const buildGradlePath = path.join(cfg.modRequest.projectRoot, 'android', 'app', 'build.gradle');
    let text = fs.readFileSync(buildGradlePath, 'utf8');
    if (!text.includes('RAINY_RELEASE_SIGNING')) {
      // Insert release config at the start of the existing signingConfigs block.
      text = text.replace(/signingConfigs\s*\{/, `signingConfigs {${RELEASE_BLOCK}`);
    }
    // Point the release buildType at the release config (template defaults to debug).
    text = text.replace(/(release\s*\{[^}]*?)signingConfig\s+signingConfigs\.debug/, '$1signingConfig signingConfigs.release');
    fs.writeFileSync(buildGradlePath, text);
    return cfg;
  }]);
};
