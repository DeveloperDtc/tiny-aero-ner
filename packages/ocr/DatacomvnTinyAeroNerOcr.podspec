require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "DatacomvnTinyAeroNerOcr"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = "https://github.com/DeveloperDtc/tiny-aero-ner"
  s.license      = package["license"]
  s.authors      = package["author"]

  s.platforms    = { :ios => min_ios_version_supported }
  s.source       = { :git => "https://github.com/DeveloperDtc/tiny-aero-ner.git", :tag => "ocr-v#{s.version}" }

  s.source_files = [
    "ios/**/*.{swift}",
  ]
  s.frameworks = "Vision", "ImageIO", "CoreGraphics"

  load 'nitrogen/generated/ios/DatacomvnTinyAeroNerOcr+autolinking.rb'
  add_nitrogen_files(s)

  install_modules_dependencies(s)
end
