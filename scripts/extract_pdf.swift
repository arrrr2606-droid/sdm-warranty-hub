import Foundation
import PDFKit
import Vision
import AppKit

func ocrCGImage(_ cgImage: CGImage) -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["ru-RU", "en-US"]
    request.usesLanguageCorrection = true
    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try? handler.perform([request])
    let observations = request.results ?? []
    return observations.compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
}

let args = CommandLine.arguments
guard args.count >= 2 else {
    fputs("Usage: extract_pdf <path>\n", stderr)
    exit(1)
}

let path = args[1]
let url = URL(fileURLWithPath: path)
let ext = url.pathExtension.lowercased()

if ["png", "jpg", "jpeg", "webp", "tif", "tiff"].contains(ext) {
    if let img = NSImage(contentsOf: url),
       let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) {
        print(ocrCGImage(cg))
        exit(0)
    }
    fputs("Failed to open image\n", stderr)
    exit(2)
}

guard let doc = PDFDocument(url: url) else {
    fputs("Failed to open PDF\n", stderr)
    exit(2)
}

var output = ""
for i in 0..<doc.pageCount {
    if let page = doc.page(at: i), let text = page.string {
        output += text + "\n"
    }
}

if output.trimmingCharacters(in: .whitespacesAndNewlines).count < 50 {
    var ocrText = ""
    let maxPages = min(doc.pageCount, 4)
    for i in 0..<maxPages {
        if let page = doc.page(at: i) {
            let bounds = page.bounds(for: .mediaBox)
            let scale: CGFloat = 2.0
            let size = NSSize(width: bounds.width * scale, height: bounds.height * scale)
            let img = page.thumbnail(of: size, for: .mediaBox)
            if let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                ocrText += ocrCGImage(cg) + "\n"
            }
        }
    }
    output = ocrText
}

print(output)
