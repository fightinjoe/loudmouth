import Foundation

/// A parsed JSON document with JavaScript `JSON.parse` value semantics: booleans are distinct from
/// numbers, every number is a `Double`, and strings are kept exactly as received.
public enum JSONValue: Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    /// Parses one JSON text (any top-level value) like `Response.json()`: a leading UTF-8 byte order mark is
    /// skipped, invalid UTF-8 inside strings becomes U+FFFD, and a repeated key keeps its last value. Everything
    /// outside RFC 8259 is rejected (trailing commas, comments, `NaN`, leading zeros, raw control characters).
    /// Unlike JavaScript, it also rejects unpaired `\u` surrogate escapes and two keys that differ only by Unicode
    /// normalization, which Swift strings and dictionaries cannot represent, and nesting deeper than 512 levels.
    public static func parse(_ data: Data) throws -> JSONValue {
        var parser = JSONParser(bytes: [UInt8](data))
        return try parser.parseDocument()
    }

    /// Encodes `value` with `JSONEncoder` and parses the result, so the value has its exact wire shape.
    public init<T: Encodable>(encoding value: T) throws {
        self = try JSONValue.parse(try JSONEncoder().encode(value))
    }
}

private struct JSONParser {
    let bytes: [UInt8]
    var index = 0
    var depth = 0
    static let maximumDepth = 512

    init(bytes: [UInt8]) {
        self.bytes = bytes
        if bytes.starts(with: [0xEF, 0xBB, 0xBF]) { index = 3 }
    }

    private func invalid() -> SchemaError {
        SchemaError(path: "json", message: "must be valid JSON")
    }

    mutating func parseDocument() throws -> JSONValue {
        let value = try parseValue()
        skipWhitespace()
        guard index == bytes.count else { throw invalid() }
        return value
    }

    private mutating func skipWhitespace() {
        while index < bytes.count, [0x20, 0x09, 0x0A, 0x0D].contains(bytes[index]) { index += 1 }
    }

    private mutating func expect(_ literal: StaticString) throws {
        let utf8 = UnsafeBufferPointer(start: literal.utf8Start, count: literal.utf8CodeUnitCount)
        guard bytes.count - index >= utf8.count, bytes[index..<index + utf8.count].elementsEqual(utf8) else { throw invalid() }
        index += utf8.count
    }

    private mutating func parseValue() throws -> JSONValue {
        skipWhitespace()
        guard index < bytes.count else { throw invalid() }
        switch bytes[index] {
        case UInt8(ascii: "{"): return try parseObject()
        case UInt8(ascii: "["): return try parseArray()
        case UInt8(ascii: "\""): return .string(try parseString())
        case UInt8(ascii: "t"): try expect("true"); return .bool(true)
        case UInt8(ascii: "f"): try expect("false"); return .bool(false)
        case UInt8(ascii: "n"): try expect("null"); return .null
        default: return .number(try parseNumber())
        }
    }

    private mutating func enter() throws {
        depth += 1
        if depth > JSONParser.maximumDepth { throw SchemaError(path: "json", message: "must not nest deeper than \(JSONParser.maximumDepth) levels") }
        index += 1
    }

    private mutating func parseArray() throws -> JSONValue {
        try enter()
        defer { depth -= 1 }
        var array: [JSONValue] = []
        skipWhitespace()
        if index < bytes.count, bytes[index] == UInt8(ascii: "]") {
            index += 1
            return .array(array)
        }
        while true {
            array.append(try parseValue())
            skipWhitespace()
            guard index < bytes.count else { throw invalid() }
            let byte = bytes[index]
            index += 1
            if byte == UInt8(ascii: "]") { return .array(array) }
            guard byte == UInt8(ascii: ",") else { throw invalid() }
        }
    }

    private mutating func parseObject() throws -> JSONValue {
        try enter()
        defer { depth -= 1 }
        var object: [String: JSONValue] = [:]
        skipWhitespace()
        if index < bytes.count, bytes[index] == UInt8(ascii: "}") {
            index += 1
            return .object(object)
        }
        while true {
            skipWhitespace()
            guard index < bytes.count, bytes[index] == UInt8(ascii: "\"") else { throw invalid() }
            let key = try parseString()
            skipWhitespace()
            guard index < bytes.count, bytes[index] == UInt8(ascii: ":") else { throw invalid() }
            index += 1
            let value = try parseValue()
            if let existing = object.index(forKey: key), !object[existing].key.utf16.elementsEqual(key.utf16) {
                throw SchemaError(path: "json", message: "must not contain object keys that differ only by Unicode normalization")
            }
            object[key] = value
            skipWhitespace()
            guard index < bytes.count else { throw invalid() }
            let byte = bytes[index]
            index += 1
            if byte == UInt8(ascii: "}") { return .object(object) }
            guard byte == UInt8(ascii: ",") else { throw invalid() }
        }
    }

    private mutating func parseHex4() throws -> UInt16 {
        guard bytes.count - index >= 4 else { throw invalid() }
        var value: UInt16 = 0
        for byte in bytes[index..<index + 4] {
            let digit: UInt8
            switch byte {
            case UInt8(ascii: "0")...UInt8(ascii: "9"): digit = byte - UInt8(ascii: "0")
            case UInt8(ascii: "a")...UInt8(ascii: "f"): digit = byte - UInt8(ascii: "a") + 10
            case UInt8(ascii: "A")...UInt8(ascii: "F"): digit = byte - UInt8(ascii: "A") + 10
            default: throw invalid()
            }
            value = value << 4 | UInt16(digit)
        }
        index += 4
        return value
    }

    private mutating func parseString() throws -> String {
        index += 1
        var buffer: [UInt8] = []
        while true {
            guard index < bytes.count else { throw invalid() }
            let byte = bytes[index]
            index += 1
            switch byte {
            case UInt8(ascii: "\""):
                return String(decoding: buffer, as: UTF8.self)
            case 0x00..<0x20:
                throw invalid()
            case UInt8(ascii: "\\"):
                guard index < bytes.count else { throw invalid() }
                let escape = bytes[index]
                index += 1
                switch escape {
                case UInt8(ascii: "\""), UInt8(ascii: "\\"), UInt8(ascii: "/"): buffer.append(escape)
                case UInt8(ascii: "b"): buffer.append(0x08)
                case UInt8(ascii: "f"): buffer.append(0x0C)
                case UInt8(ascii: "n"): buffer.append(0x0A)
                case UInt8(ascii: "r"): buffer.append(0x0D)
                case UInt8(ascii: "t"): buffer.append(0x09)
                case UInt8(ascii: "u"):
                    let unit = try parseHex4()
                    let scalar: Unicode.Scalar?
                    if UTF16.isLeadSurrogate(unit) {
                        guard bytes.count - index >= 2, bytes[index] == UInt8(ascii: "\\"), bytes[index + 1] == UInt8(ascii: "u") else {
                            throw SchemaError(path: "json", message: "must not contain unpaired UTF-16 surrogates")
                        }
                        index += 2
                        let trail = try parseHex4()
                        guard UTF16.isTrailSurrogate(trail) else {
                            throw SchemaError(path: "json", message: "must not contain unpaired UTF-16 surrogates")
                        }
                        scalar = Unicode.Scalar(0x10000 + (UInt32(unit - 0xD800) << 10) + UInt32(trail - 0xDC00))
                    } else {
                        scalar = Unicode.Scalar(unit)
                    }
                    guard let scalar else { throw SchemaError(path: "json", message: "must not contain unpaired UTF-16 surrogates") }
                    buffer.append(contentsOf: UTF8.encode(scalar)!)
                default:
                    throw invalid()
                }
            default:
                buffer.append(byte)
            }
        }
    }

    /// `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?`, rounded like `Number(text)`.
    private mutating func parseNumber() throws -> Double {
        let start = index
        func digits() -> Int {
            let first = index
            while index < bytes.count, (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(bytes[index]) { index += 1 }
            return index - first
        }
        if index < bytes.count, bytes[index] == UInt8(ascii: "-") { index += 1 }
        guard index < bytes.count else { throw invalid() }
        if bytes[index] == UInt8(ascii: "0") {
            index += 1
        } else if digits() == 0 {
            throw invalid()
        }
        if index < bytes.count, bytes[index] == UInt8(ascii: ".") {
            index += 1
            guard digits() > 0 else { throw invalid() }
        }
        if index < bytes.count, bytes[index] == UInt8(ascii: "e") || bytes[index] == UInt8(ascii: "E") {
            index += 1
            if index < bytes.count, bytes[index] == UInt8(ascii: "+") || bytes[index] == UInt8(ascii: "-") { index += 1 }
            guard digits() > 0 else { throw invalid() }
        }
        guard let number = Double(String(decoding: bytes[start..<index], as: UTF8.self)) else { throw invalid() }
        return number
    }
}

// MARK: - JavaScript-compatible serialization (for identity keys)

/// `JSON.stringify` of a string: quotes, `\"`, `\\`, short escapes, `\u00xx` for other C0 controls,
/// everything else literal.
func jsJSONString(_ value: String) -> String {
    var output = "\""
    output.reserveCapacity(value.utf16.count + 2)
    for scalar in value.unicodeScalars {
        switch scalar {
        case "\"": output += "\\\""
        case "\\": output += "\\\\"
        case "\u{08}": output += "\\b"
        case "\u{0C}": output += "\\f"
        case "\n": output += "\\n"
        case "\r": output += "\\r"
        case "\t": output += "\\t"
        default:
            if scalar.value < 0x20 {
                let hex = String(scalar.value, radix: 16)
                output += "\\u" + String(repeating: "0", count: 4 - hex.count) + hex
            } else {
                output.unicodeScalars.append(scalar)
            }
        }
    }
    output += "\""
    return output
}

/// One element of a JSON tuple serialized like `JSON.stringify([...])`.
enum JSTupleElement {
    case string(String)
    case integer(Int)
    case null
}

func jsJSONTuple(_ elements: [JSTupleElement]) -> String {
    "[" + elements.map { element in
        switch element {
        case let .string(value): jsJSONString(value)
        case let .integer(value): String(value)
        case .null: "null"
        }
    }.joined(separator: ",") + "]"
}
