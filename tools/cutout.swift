// Cuts the subject out of a photo with macOS's Vision (as Preview's
// "Remove Background" does), leaving the rest transparent.
//
//   swift tools/cutout.swift <image> <out.png>
//
// tools/pixelate.ts --cutout runs it first, so the picture has no background.
import AppKit
import CoreImage
import Vision

let args = CommandLine.arguments
guard args.count == 3 else {
  FileHandle.standardError.write("usage: swift tools/cutout.swift <image> <out.png>\n".data(using: .utf8)!)
  exit(1)
}
guard let input = CIImage(contentsOf: URL(fileURLWithPath: args[1])) else {
  FileHandle.standardError.write("can't read \(args[1])\n".data(using: .utf8)!)
  exit(1)
}

let request = VNGenerateForegroundInstanceMaskRequest()
let handler = VNImageRequestHandler(ciImage: input)
try handler.perform([request])

guard let result = request.results?.first, !result.allInstances.isEmpty else {
  FileHandle.standardError.write("no subject found in \(args[1])\n".data(using: .utf8)!)
  exit(1)
}
let buffer = try result.generateMaskedImage(
  ofInstances: result.allInstances, from: handler, croppedToInstancesExtent: false)
let masked = CIImage(cvPixelBuffer: buffer)
let context = CIContext()
try context.writePNGRepresentation(
  of: masked, to: URL(fileURLWithPath: args[2]), format: .RGBA8,
  colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
