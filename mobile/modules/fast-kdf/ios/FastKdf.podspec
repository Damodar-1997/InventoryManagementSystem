Pod::Spec.new do |s|
  s.name           = 'FastKdf'
  s.version        = '1.0.0'
  s.summary        = 'PBKDF2-HMAC-SHA256 with CommonCrypto, for checking passwords quickly.'
  s.description    = 'PBKDF2-HMAC-SHA256 with CommonCrypto, for checking passwords quickly (design 10 4.3).'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }

  s.source_files = "**/*.{h,m,swift}"
end
