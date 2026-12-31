Pod::Spec.new do |s|
  s.name = 'OpenRUMMonitor'
  s.version = '0.0.0'
  s.summary = 'Optional React Native monitoring bridge for OpenRUM'
  s.homepage = 'https://openrum.dev'
  s.author = 'OpenRUM'
  s.license = 'MIT'
  s.source = { :git => 'https://github.com/open-rum/openrum.git' }
  s.ios.deployment_target = '15.0'
  s.swift_version = '5.9'
  s.source_files = 'ios/*.{m,swift,h}'
  s.dependency 'React-Core'
  s.dependency 'OpenRUMQueue'
end
