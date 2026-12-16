// Text on a screenshot, one line of the screen per line: swift qa/ios/read-screen.swift shot.png
import Foundation
import Vision

let url = URL(fileURLWithPath: CommandLine.arguments[1])
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
try VNImageRequestHandler(url: url, options: [:]).perform([request])
for line in request.results ?? [] {
  if let text = line.topCandidates(1).first?.string { print(text) }
}
