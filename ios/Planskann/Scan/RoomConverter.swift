import Foundation
import RoomPlan
import simd

/// Turns Apple's room model into the engine's scan format, seen from above.
enum RoomConverter {
    static func convert(_ room: CapturedRoom, id: UUID, session: UUID, name: String) -> ScanDocument.Room {
        let floorY = room.floors.first.map { $0.transform.columns.3.y } ?? room.walls.map { $0.transform.columns.3.y - $0.dimensions.y / 2 }.min() ?? 0
        func surface(_ s: CapturedRoom.Surface) -> ScanDocument.Item { item(s.transform, s.dimensions, floorY, nil, nil) }
        var r = ScanDocument.Room(id: id.uuidString, session: session.uuidString, name: name)
        r.label = room.sections.first.map { String(describing: $0.label) }
        r.polygon = room.floors.first.flatMap { outline($0) }
        r.walls = room.walls.map(surface); r.doors = room.doors.map(surface); r.windows = room.windows.map(surface); r.openings = room.openings.map(surface)
        r.objects = room.objects.map { item($0.transform, $0.dimensions, floorY, String(describing: $0.category), Double($0.dimensions.z)) }
        return r
    }
    private static func item(_ t: simd_float4x4, _ d: simd_float3, _ floorY: Float, _ category: String?, _ depth: Double?) -> ScanDocument.Item {
        ScanDocument.Item(category: category, x: Double(t.columns.3.x), y: Double(t.columns.3.z), angle: Double(atan2(t.columns.0.z, t.columns.0.x)), w: Double(d.x), d: depth, h: Double(d.y), elev: Double(t.columns.3.y - floorY))
    }
    private static func outline(_ s: CapturedRoom.Surface) -> [[Double]]? {
        guard s.polygonCorners.count >= 3 else { return nil }
        return s.polygonCorners.map { c in let w = s.transform * simd_float4(c.x, c.y, c.z, 1); return [Double(w.x), Double(w.z)] }
    }
}
