import ARKit
import RoomPlan
import UIKit

/// Runs RoomPlan room by room inside one AR session, so all rooms and floors share the same coordinates.
final class ScanViewController: UIViewController, RoomCaptureViewDelegate, RoomCaptureSessionDelegate {
    var onRoom: ((CapturedRoom) -> Void)?
    var onError: ((String) -> Void)?
    let arSession = ARSession()
    private var roomView: RoomCaptureView!
    private(set) var isCapturing = false

    override func viewDidLoad() {
        super.viewDidLoad()
        roomView = RoomCaptureView(frame: view.bounds, arSession: arSession)
        roomView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        roomView.captureSession.delegate = self
        roomView.delegate = self
        view.insertSubview(roomView, at: 0)
    }
    func startRoom() {
        guard !isCapturing else { return }
        isCapturing = true
        UIApplication.shared.isIdleTimerDisabled = true
        roomView.captureSession.run(configuration: RoomCaptureSession.Configuration())
    }
    /// Ends this room but keeps tracking the phone, ready for the next one.
    func finishRoom() { guard isCapturing else { return }; isCapturing = false; roomView.captureSession.stop(pauseARSession: false) }
    func end() {
        if isCapturing { isCapturing = false; roomView.captureSession.stop(pauseARSession: true) }
        arSession.pause()
        UIApplication.shared.isIdleTimerDisabled = false
    }

    func captureView(shouldPresent roomDataForProcessing: CapturedRoomData, error: Error?) -> Bool {
        if let error { report(error) }
        return true
    }
    func captureView(didPresent processedResult: CapturedRoom, error: Error?) {
        if let error { report(error); return }
        DispatchQueue.main.async { self.onRoom?(processedResult) }
    }
    private func report(_ e: Error) {
        let text: String
        switch e as? RoomCaptureSession.CaptureError {
        case .exceedSceneSizeLimit: text = "Rommet er for stort for én skann. Del det i to rom."
        case .deviceTooHot: text = "Telefonen er for varm. Vent litt før neste rom."
        case .worldTrackingFailure: text = "Mistet posisjonen. Gå tilbake til forrige rom og skann på nytt."
        default: text = e.localizedDescription
        }
        DispatchQueue.main.async { self.isCapturing = false; self.onError?(text) }
    }
}
