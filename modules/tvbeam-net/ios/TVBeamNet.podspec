Pod::Spec.new do |s|
  s.name           = 'TVBeamNet'
  s.version        = '1.0.0'
  s.summary        = 'TVBeam home network helpers'
  s.description    = 'Wi-Fi state, SSDP search, Bonjour browse, HTTP to LAN devices'
  s.author         = ''
  s.homepage       = 'https://example.com/tvbeam'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Network', 'CryptoKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,swift}'
end
