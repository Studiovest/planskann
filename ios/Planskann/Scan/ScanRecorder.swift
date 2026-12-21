import ARKit
import CoreImage
import ImageIO

/// Saves one photo, depth map and camera position per second, so a scan can be reprocessed later.
/// Stays on the phone and is deleted automatically (see Settings).
final class ScanRecorder {
    private let folder: URL
    private let queue = DispatchQueue(label: "planskann.recorder", qos: .utility)
    private let context = CIContext()
    private var timer: Timer?
    private var busy = false
    private var count = 0

    init(folder: URL) { self.folder = folder }
    func start(_ session: ARSession) {
        stop()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self, weak session] _ in
            guard let self, !self.busy, let f = session?.currentFrame, case .normal = f.camera.trackingState else { return }
            self.busy = true; self.count += 1
            let n = self.count, image = f.capturedImage, depth = (f.sceneDepth ?? f.smoothedSceneDepth)?.depthMap, pose = f.camera.transform, k = f.camera.intrinsics, t = f.timestamp
            self.queue.async { self.write(n, image, depth, pose, k, t); DispatchQueue.main.async { self.busy = false } }
        }
    }
    func stop() { timer?.invalidate(); timer = nil }

    private func write(_ n: Int, _ image: CVPixelBuffer, _ depth: CVPixelBuffer?, _ pose: simd_float4x4, _ k: simd_float3x3, _ t: TimeInterval) {
        let name = String(format: "%05d", n), half = CIImage(cvPixelBuffer: image).transformed(by: CGAffineTransform(scaleX: 0.5, y: 0.5)).oriented(.right)
        if let space = CGColorSpace(name: CGColorSpace.sRGB), let jpg = context.jpegRepresentation(of: half, colorSpace: space, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.6]) { try? jpg.write(to: folder.appendingPathComponent(name + ".jpg")) }
        var size = [0, 0]
        if let depth {
            CVPixelBufferLockBaseAddress(depth, .readOnly); defer { CVPixelBufferUnlockBaseAddress(depth, .readOnly) }
            let w = CVPixelBufferGetWidth(depth), h = CVPixelBufferGetHeight(depth), row = CVPixelBufferGetBytesPerRow(depth)
            if let base = CVPixelBufferGetBaseAddress(depth) {
                var d = Data(capacity: w * h * 4)
                for y in 0..<h { d.append(Data(bytes: base + y * row, count: w * 4)) }
                if let z = try? (d as NSData).compressed(using: .lzfse) { try? z.write(to: folder.appendingPathComponent(name + ".depth"), options: .atomic); size = [w, h] }
            }
        }
        let c = [pose.columns.0, pose.columns.1, pose.columns.2, pose.columns.3].map { [$0.x, $0.y, $0.z, $0.w] }
        let info: [String: Any] = ["time": t, "pose": c, "fx": k.columns.0.x, "fy": k.columns.1.y, "cx": k.columns.2.x, "cy": k.columns.2.y, "imageScale": 0.5, "imageRotated": 90, "depthSize": size]
        if let j = try? JSONSerialization.data(withJSONObject: info) { try? j.write(to: folder.appendingPathComponent(name + ".json")) }
    }
}
