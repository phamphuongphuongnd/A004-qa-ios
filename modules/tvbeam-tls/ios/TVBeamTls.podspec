Pod::Spec.new do |s|
  s.name           = 'TVBeamTls'
  s.version        = '1.0.0'
  s.summary        = 'TVBeam connections to TVs'
  s.description    = 'TCP and TLS to a TV on the home network with a pinned certificate, client certificate, Wake-on-LAN'
  s.author         = ''
  s.homepage       = 'https://example.com/tvbeam'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Network', 'CryptoKit', 'Security'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,swift}'
end
