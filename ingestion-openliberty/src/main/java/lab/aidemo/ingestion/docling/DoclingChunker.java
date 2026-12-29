package lab.aidemo.ingestion.docling;

import com.fasterxml.jackson.databind.JsonNode;
import lab.aidemo.ingestion.config.AppConfig;
import lab.aidemo.ingestion.model.DocChunk;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * Converts a Docling {@code json_content} {@link JsonNode} into a list of {@link DocChunk}s.
 *
 * <p>Algorithm:
 * <ol>
 *   <li>Index all text and group nodes by {@code self_ref}.</li>
 *   <li>Walk {@code body.children} recursively via {@code $ref} pointers to collect an ordered
 *       flat list of text items.</li>
 *   <li>Accumulate text items into chunks limited by {@code CHUNK_MAX_TOKENS}; extract headings
 *       and page numbers per chunk.</li>
 * </ol>
 */
@ApplicationScoped
public class DoclingChunker {

    /** A heading in the current path: Docling section level (1 = top) and text. */
    private record Heading(int level, String text) {}

    @Inject
    AppConfig config;

    /**
     * Produces an ordered list of {@link DocChunk}s from a Docling document node.
     *
     * @param doclingDocument the {@code json_content} subtree returned by docling-serve
     * @return ordered list of chunks; may be empty if the document has no text
     */
    public List<DocChunk> chunk(JsonNode doclingDocument) {
        // Step 1: build index by self_ref
        Map<String, JsonNode> index = buildIndex(doclingDocument);

        // Step 2: collect ordered text items via body.children walk
        List<JsonNode> textItems = new ArrayList<>();
        Set<String> visited = new HashSet<>();
        JsonNode body = doclingDocument.path("body");
        JsonNode bodyChildren = body.path("children");
        if (bodyChildren.isArray()) {
            for (JsonNode child : bodyChildren) {
                String ref = child.path("$ref").asText(null);
                if (ref != null) {
                    JsonNode resolved = index.get(ref);
                    if (resolved != null) {
                        collectTexts(resolved, index, textItems, visited);
                    }
                }
            }
        }

        // Step 3: chunk with token budget
        return buildChunks(textItems);
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    /** Builds a lookup map: self_ref → JsonNode, from both texts[] and groups[]. */
    private Map<String, JsonNode> buildIndex(JsonNode doc) {
        Map<String, JsonNode> index = new HashMap<>();
        addToIndex(doc.path("texts"), index);
        addToIndex(doc.path("groups"), index);
        addToIndex(doc.path("pictures"), index);
        addToIndex(doc.path("tables"), index);
        return index;
    }

    private void addToIndex(JsonNode array, Map<String, JsonNode> index) {
        if (!array.isArray()) return;
        for (JsonNode node : array) {
            String selfRef = node.path("self_ref").asText(null);
            if (selfRef != null) {
                index.put(selfRef, node);
            }
        }
    }

    /**
     * Recursively collects text-bearing nodes into {@code result}, in document order.
     *
     * <ul>
     *   <li>If the node has a {@code text} field it is a text item — add it.</li>
     *   <li>Then, if the node has a {@code children} field, recurse into the children (a text item
     *       such as a {@code section_header} may own the content below it in hierarchical bodies).</li>
     * </ul>
     *
     * <p>{@code visited} holds the {@code self_ref}s already traversed, so a node reachable twice
     * (or a cycle) is processed only once.
     */
    private void collectTexts(JsonNode node, Map<String, JsonNode> index, List<JsonNode> result,
                              Set<String> visited) {
        String selfRef = node.path("self_ref").asText(null);
        if (selfRef != null && !visited.add(selfRef)) {
            return;
        }
        if (node.has("text")) {
            result.add(node);
        } else if ("table".equals(node.path("label").asText())) {
            addTableRows(node, result);
        }
        JsonNode children = node.path("children");
        if (children.isArray()) {
            for (JsonNode child : children) {
                String ref = child.path("$ref").asText(null);
                if (ref != null) {
                    JsonNode resolved = index.get(ref);
                    if (resolved != null) {
                        collectTexts(resolved, index, result, visited);
                    }
                }
            }
        }
    }

    /**
     * Adds one synthetic {@code table_row} item per non-empty table row (cells joined with
     * {@code " | "}), carrying the table's {@code prov}. Tables have no {@code text} field; the
     * cells are in {@code data.grid} (rows of cells; a spanning cell repeats at each position it
     * covers) or, when no grid is present, in {@code data.table_cells} with row/column offsets.
     */
    private void addTableRows(JsonNode table, List<JsonNode> result) {
        JsonNode data = table.path("data");
        // row index -> (column index -> cell text); a cell is kept only at its starting position
        Map<Integer, Map<Integer, String>> rows = new TreeMap<>();
        JsonNode grid = data.path("grid");
        if (grid.isArray() && grid.size() > 0) {
            for (int r = 0; r < grid.size(); r++) {
                JsonNode rowNode = grid.get(r);
                for (int c = 0; c < rowNode.size(); c++) {
                    addCell(rows, rowNode.get(c), r, c);
                }
            }
        } else {
            JsonNode cells = data.path("table_cells");
            if (cells.isArray()) {
                for (JsonNode cell : cells) {
                    addCell(rows, cell, cell.path("start_row_offset_idx").asInt(-1),
                            cell.path("start_col_offset_idx").asInt(-1));
                }
            }
        }

        for (Map<Integer, String> row : rows.values()) {
            String line = String.join(" | ", row.values());
            if (line.isBlank()) continue;
            ObjectNode item = JsonNodeFactory.instance.objectNode();
            item.put("text", line);
            item.put("label", "table_row");
            item.set("prov", table.path("prov"));
            result.add(item);
        }
    }

    /** Records the cell text at (row, col) if the cell starts there and has text. */
    private void addCell(Map<Integer, Map<Integer, String>> rows, JsonNode cell, int row, int col) {
        if (row < 0 || col < 0) return;
        if (cell.path("start_row_offset_idx").asInt(row) != row
                || cell.path("start_col_offset_idx").asInt(col) != col) {
            return; // continuation of a spanning cell: text already used at its start
        }
        String text = cell.path("text").asText("").trim().replaceAll("\\s+", " ");
        if (text.isEmpty()) return;
        rows.computeIfAbsent(row, k -> new TreeMap<>()).put(col, text);
    }

    /** Applies the sliding token-budget window to produce chunks. */
    private List<DocChunk> buildChunks(List<JsonNode> textItems) {
        int maxTokens = config.getChunkMaxTokens();

        List<DocChunk> chunks = new ArrayList<>();
        StringBuilder buffer = new StringBuilder();
        // Heading stack: a heading of level N pops all headings with level >= N, then pushes itself.
        List<Heading> headingStack = new ArrayList<>();
        // Heading path in effect where the current buffer started (last element = nearest heading).
        List<String> bufferHeadings = new ArrayList<>();
        Set<Integer> currentPages = new LinkedHashSet<>();
        int tokenCount = 0;
        int chunkIndex = 0;

        boolean prevWasRow = false; // last item in the buffer was a table row
        for (JsonNode item : textItems) {
            String text = item.path("text").asText("").trim();
            if (text.isEmpty()) continue;

            String label = item.path("label").asText("");

            // Heading detection: section_header label OR bold text (not list_item)
            boolean isSectionHeader = "section_header".equals(label);
            boolean isBoldText = item.path("formatting").path("bold").asBoolean(false)
                    && "text".equals(label);
            if (isSectionHeader || isBoldText) {
                // section_header carries a 1-based "level" (default 1 when missing); bold text has no
                // level, so it ranks below every section header and only pops other bold text.
                int level = isSectionHeader ? item.path("level").asInt(1) : Integer.MAX_VALUE;
                headingStack.removeIf(h -> h.level() >= level);
                headingStack.add(new Heading(level, text));
            }

            // Page extraction from prov array
            JsonNode prov = item.path("prov");
            if (prov.isArray()) {
                for (JsonNode p : prov) {
                    int pageNo = p.path("page_no").asInt(-1);
                    if (pageNo >= 0) {
                        currentPages.add(pageNo);
                    }
                }
            }

            int itemTokens = estimateTokens(text);

            // Flush if adding this item would exceed the budget (and buffer is non-empty)
            if (tokenCount + itemTokens > maxTokens && buffer.length() > 0) {
                DocChunk flushed = flush(buffer, chunkIndex++, bufferHeadings, currentPages);
                if (flushed != null) chunks.add(flushed);
                buffer.setLength(0);
                currentPages.clear();
                tokenCount = 0;
            }

            boolean isRow = "table_row".equals(label);
            if (buffer.length() > 0) {
                // table rows sit on their own lines; other items are joined by a space
                buffer.append(isRow || prevWasRow ? '\n' : ' ');
            } else {
                bufferHeadings = path(headingStack);
            }
            prevWasRow = isRow;
            buffer.append(text);
            tokenCount += itemTokens;
        }

        // Final flush
        if (buffer.length() > 0) {
            DocChunk flushed = flush(buffer, chunkIndex, bufferHeadings, currentPages);
            if (flushed != null) chunks.add(flushed);
        }

        return chunks;
    }

    private List<String> path(List<Heading> stack) {
        List<String> path = new ArrayList<>(stack.size());
        for (Heading h : stack) path.add(h.text());
        return path;
    }

    private DocChunk flush(StringBuilder buffer, int index,
                           List<String> headings, Set<Integer> pages) {
        String text = buffer.toString().trim();
        if (text.isEmpty()) return null;

        List<Integer> sortedPages = new ArrayList<>(pages);
        Collections.sort(sortedPages);

        return new DocChunk(text, index, new ArrayList<>(headings), sortedPages);
    }

    /** Approximates token count as whitespace-separated word count. */
    private int estimateTokens(String text) {
        if (text == null || text.isBlank()) return 0;
        return text.split("\\s+").length;
    }
}
