// On-device OCR + face detection with Apple's Vision framework (free, local).
// Usage: vision <img1> [img2 ...]  ->  JSON array [{path, text, faces}]
import Foundation
import Vision
import AppKit

var out: [[String: Any]] = []
for path in CommandLine.arguments.dropFirst() {
  guard let img = NSImage(contentsOfFile: path),
        let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    out.append(["path": path, "text": "", "faces": 0, "error": "unreadable"]); continue
  }
  let text = VNRecognizeTextRequest()
  text.recognitionLevel = .accurate
  text.usesLanguageCorrection = true
  let faces = VNDetectFaceRectanglesRequest()
  let handler = VNImageRequestHandler(cgImage: cg, options: [:])
  try? handler.perform([text, faces])
  let lines = (text.results ?? []).compactMap { $0.topCandidates(1).first }.filter { $0.confidence > 0.4 }.map { $0.string }
  // Only count faces that are reasonably large (on-camera presenter, not a crowd in the background).
  let bigFaces = (faces.results ?? []).filter { $0.boundingBox.width * $0.boundingBox.height > 0.01 }.count
  out.append(["path": path, "text": lines.joined(separator: " / "), "faces": bigFaces])
}
let data = try JSONSerialization.data(withJSONObject: out, options: [])
FileHandle.standardOutput.write(data)
