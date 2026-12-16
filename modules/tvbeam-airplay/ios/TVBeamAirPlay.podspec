Pod::Spec.new do |s|
  s.name           = 'TVBeamAirPlay'
  s.version        = '1.0.0'
  s.summary        = 'TVBeam AirPlay playback'
  s.description    = 'Plays a file of the phone on an AirPlay receiver with AVPlayer'
  s.author         = ''
  s.homepage       = 'https://example.com/tvbeam'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'Photos', 'UIKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,swift}'
end
