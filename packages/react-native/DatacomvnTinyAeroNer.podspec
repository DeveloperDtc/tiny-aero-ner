require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "DatacomvnTinyAeroNer"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = package["homepage"]
  s.license      = package["license"]
  s.authors      = package["author"]

  s.platforms    = { :ios => min_ios_version_supported }
  s.source       = { :git => "https://github.com/DeveloperDtc/tiny-aero-ner.git", :tag => "v#{s.version}" }

  s.source_files = [
    "ios/**/*.{swift}",
    "ios/**/*.{m,mm}",
    "cpp/*.{hpp,cpp}",
  ]
  s.exclude_files = [
    "cpp/tests/**/*",
  ]

  s.frameworks = "Vision", "ImageIO", "CoreGraphics"

  s.dependency 'React-jsi'
  s.dependency 'React-callinvoker'

  load 'nitrogen/generated/ios/DatacomvnTinyAeroNer+autolinking.rb'
  add_nitrogen_files(s)

  install_modules_dependencies(s)
end
