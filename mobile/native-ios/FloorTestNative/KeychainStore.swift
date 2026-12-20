import Security
import Foundation

struct KeychainStore: TokenStore {
    let service = "app.floortest.native.session"
    func save(_ tokens: AppTokens) throws {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "tokens"]
        SecItemDelete(query as CFDictionary)
        var insert = query
        insert[kSecValueData as String] = try JSONEncoder().encode(tokens)
        insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(insert as CFDictionary, nil) == errSecSuccess else { throw FloorTestError.message("The secure session could not be saved.") }
    }
    func load() throws -> AppTokens? {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "tokens", kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        // Not readable right now (before the first unlock, say): the saved sign-in stays.
        guard status == errSecSuccess else { throw TokenStoreUnavailable(status: status) }
        guard let data = item as? Data else { throw FloorTestError.message("The secure session could not be read.") }
        return try JSONDecoder().decode(AppTokens.self, from: data)
    }
    func clear() {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "tokens"] as CFDictionary)
    }
}
