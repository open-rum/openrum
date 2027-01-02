// The OpenHarmony Flutter port reports ohos through dart:io.
String mobileOSName(String system) => switch (system.toLowerCase()) {
      'ohos' || 'harmonyos' || 'openharmony' => 'HarmonyOS',
      'ios' => 'iOS',
      'android' => 'Android',
      _ => system,
    };
