# Select only the upstream storage component. Starting the standalone SDK would
# create a second session, URL instrumentation and an independent transport.
Pod::Spec.new do |s|
  s.name = 'OpenRUMQueue'
  s.version = '0.1.0'
  s.summary = 'OpenRUM iOS atomic file queue'
  s.homepage = 'https://github.com/open-rum/openrum-ios'
  s.author = 'OpenRUM'
  s.license = { :type => 'Apache-2.0', :file => 'LICENSE' }
  s.source = { :git => 'https://github.com/open-rum/openrum-ios.git', :tag => s.version.to_s }
  s.ios.deployment_target = '15.0'
  s.swift_version = '5.9'
  s.source_files = 'Sources/OpenRUMCore/Storage/FileEventQueue.swift'
end
