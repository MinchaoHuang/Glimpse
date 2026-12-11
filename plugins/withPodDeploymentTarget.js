const {withPodfile} = require('expo/config-plugins');

const MARKER = 'GLIMPSE_POD_DEPLOYMENT_TARGET';

// Xcode 27 refuses to build pods that still target iOS 9 or 11 (SDWebImage, SwiftProtobuf and others).
// Raise every pod target below the app's own minimum to that minimum.
const BLOCK = `
    # ${MARKER}: Xcode 27 rejects pods that target iOS older than 15; raise them to the app's minimum.
    min_ios = podfile_properties['ios.deploymentTarget'] || '15.5'
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |config|
        current = config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        if current.nil? || Gem::Version.new(current) < Gem::Version.new(min_ios)
          config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = min_ios
        end
      end
    end
`;

module.exports = function withPodDeploymentTarget(config) {
  return withPodfile(config, (podConfig) => {
    const contents = podConfig.modResults.contents;
    if (contents.includes(MARKER)) return podConfig;
    const start = contents.indexOf('post_install do |installer|');
    const end = start === -1 ? -1 : contents.indexOf('\n  end', start);
    if (end === -1) throw new Error('withPodDeploymentTarget: no post_install block found in the Podfile.');
    podConfig.modResults.contents = contents.slice(0, end) + BLOCK + contents.slice(end);
    return podConfig;
  });
};
