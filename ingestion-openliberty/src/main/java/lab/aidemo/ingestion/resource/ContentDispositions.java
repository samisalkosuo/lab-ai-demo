package lab.aidemo.ingestion.resource;

import java.nio.charset.StandardCharsets;

/**
 * Builds a Content-Disposition header value that is pure ASCII and therefore valid for any filename.
 *
 * <p>Java writes each header character as a single byte, so a filename with a character outside
 * Latin-1 (for example an en dash, U+2013) was truncated to a control byte and the header became
 * invalid; clients such as Node's fetch then reject the whole response. This follows RFC 6266:
 * an ASCII fallback {@code filename} plus a percent-encoded UTF-8 {@code filename*}.
 */
final class ContentDispositions {

    private ContentDispositions() {
    }

    /**
     * @param type     {@code inline} or {@code attachment}
     * @param filename the original filename (may contain any Unicode characters)
     */
    static String of(String type, String filename) {
        String name = (filename == null || filename.isBlank()) ? "download" : filename;
        return type + "; filename=\"" + asciiFallback(name) + "\"; filename*=UTF-8''" + percentEncode(name);
    }

    /** Replaces every character that is not printable ASCII (and quotes and backslashes) with an underscore. */
    private static String asciiFallback(String name) {
        StringBuilder sb = new StringBuilder(name.length());
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            sb.append(c >= 0x20 && c <= 0x7E && c != '"' && c != '\\' ? c : '_');
        }
        return sb.toString();
    }

    /** RFC 5987 percent-encoding of the UTF-8 bytes; only attr-chars are left as they are. */
    private static String percentEncode(String name) {
        StringBuilder sb = new StringBuilder();
        for (byte b : name.getBytes(StandardCharsets.UTF_8)) {
            int v = b & 0xFF;
            boolean attrChar = (v >= 'a' && v <= 'z') || (v >= 'A' && v <= 'Z') || (v >= '0' && v <= '9')
                    || "!#$&+-.^_`|~".indexOf(v) >= 0;
            if (attrChar) {
                sb.append((char) v);
            } else {
                sb.append('%').append(Character.toUpperCase(Character.forDigit(v >> 4, 16)))
                        .append(Character.toUpperCase(Character.forDigit(v & 0xF, 16)));
            }
        }
        return sb.toString();
    }
}
