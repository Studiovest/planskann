import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Norwegian addresses from Kartverket's open register. No key needed.
struct AddressSearch {
    struct Hit: Decodable, Hashable, Identifiable {
        var adressetekst: String
        var postnummer: String?
        var poststed: String?
        var kommunenavn: String?
        var id: String { "\(adressetekst)|\(postnummer ?? "")|\(kommunenavn ?? "")" }
        var city: String { (poststed ?? "").capitalized(with: Locale(identifier: "nb_NO")) }
    }
    struct Reply: Decodable { var adresser: [Hit] }
    static func url(text: String) -> URL? {
        var c = URLComponents(string: "https://ws.geonorge.no/adresser/v1/sok")
        c?.queryItems = [.init(name: "sok", value: text), .init(name: "fuzzy", value: "true"), .init(name: "treffPerSide", value: "8")]
        return c?.url
    }
    static func url(lat: Double, lon: Double) -> URL? {
        var c = URLComponents(string: "https://ws.geonorge.no/adresser/v1/punktsok")
        c?.queryItems = [.init(name: "lat", value: "\(lat)"), .init(name: "lon", value: "\(lon)"), .init(name: "radius", value: "100"), .init(name: "treffPerSide", value: "8")]
        return c?.url
    }
    static func parse(_ d: Data) throws -> [Hit] { var seen = Set<String>(); return try JSONDecoder().decode(Reply.self, from: d).adresser.filter { seen.insert($0.id).inserted } }
    static func fetch(_ url: URL?) async throws -> [Hit] { guard let url else { return [] }; return try parse(await URLSession.shared.data(from: url).0) }
}
