Pod::Spec.new do |s|
  s.name = 'ClasswellTransport'
  s.version = '1.0.0'
  s.summary = 'Isolated HTTPS requests for a school bus trip.'
  s.description = 'Classwell transport requests with an ephemeral cookie policy.'
  s.license = { :type => 'Proprietary' }
  s.author = 'Classwell'
  s.homepage = 'https://classwell-school-manager.vercel.app'
  s.platform = :ios, '15.1'
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.swift_version = '5.9'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
