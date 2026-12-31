const { withPodfile } = require("expo/config-plugins");

module.exports = (config) =>
  withPodfile(config, (mod) => {
    const pod =
      "pod 'OpenRUMQueue', :podspec => '../node_modules/@openrum/react-native-monitor/support/OpenRUMQueue.podspec'";
    const file = mod.modResults;
    if (!file.contents.includes(pod)) {
      const target = /^target .+ do\s*$/m;
      if (!target.test(file.contents))
        throw new Error("OpenRUM requires an iOS application target");
      file.contents = file.contents.replace(target, (line) => line + "\n  " + pod);
    }
    return mod;
  });
