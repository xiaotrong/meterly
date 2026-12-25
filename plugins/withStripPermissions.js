// Strip template-injected Android permissions RainyToken does not need.
// 1) Delete the template's own <uses-permission> lines for stripped names.
// 2) Insert tools:node="remove" markers so library-contributed declarations
//    are also stripped by the manifest merger.
const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const STRIP = [
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_AUDIO',
];

module.exports = function withStripPermissions(config) {
  return withDangerousMod(config, ['android', async (cfg) => {
    const manifestPath = path.join(cfg.modRequest.projectRoot, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
    let text = fs.readFileSync(manifestPath, 'utf8');
    if (!text.includes('RAINY_STRIP_PERMISSIONS')) {
      for (const name of STRIP) {
        const re = new RegExp(`\\s*<uses-permission[^>]*android:name="${name.replace(/\./g, '\\.').replace(/\*/g, '\\*')}"[^>]*/>`, 'g');
        text = text.replace(re, '');
      }
      if (!/xmlns:tools=/.test(text)) {
        text = text.replace(/<manifest\b/, '<manifest xmlns:tools="http://schemas.android.com/tools"');
      }
      const entries = STRIP.map((name) => `    <uses-permission android:name="${name}" tools:node="remove"/>`).join('\n');
      text = text.replace(/(<manifest[^>]*>)/, `$1\n    <!-- RAINY_STRIP_PERMISSIONS -->\n${entries}`);
    }
    fs.writeFileSync(manifestPath, text);
    return cfg;
  }]);
};
