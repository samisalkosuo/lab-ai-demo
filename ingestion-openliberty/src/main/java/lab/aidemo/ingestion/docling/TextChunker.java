package lab.aidemo.ingestion.docling;

import lab.aidemo.ingestion.config.AppConfig;
import lab.aidemo.ingestion.model.DocChunk;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Splits plain text or Markdown into {@link DocChunk}s using headings and paragraphs.
 */
@ApplicationScoped
public class TextChunker {

    private static final Pattern HEADING_PATTERN = Pattern.compile("^(#{1,6})\\s+(.+)$");

    /** A heading in the current path: markdown level (1-6) and text. */
    private record Heading(int level, String text) {}

    @Inject
    AppConfig config;

    /**
     * Splits text or markdown into an ordered list of {@link DocChunk}s.
     *
     * @param text raw markdown or plain text content
     * @return list of chunks
     */
    public List<DocChunk> chunk(String text) {
        if (text == null || text.isBlank()) {
            return Collections.emptyList();
        }

        int maxTokens = config.getChunkMaxTokens();
        List<DocChunk> chunks = new ArrayList<>();
        // Heading stack: a heading of level N pops all headings with level >= N, then pushes itself.
        List<Heading> headingStack = new ArrayList<>();
        // Heading path in effect where the current buffer started (last element = nearest heading).
        List<String> bufferHeadings = new ArrayList<>();
        StringBuilder buffer = new StringBuilder();
        int tokenCount = 0;
        int chunkIndex = 0;

        String[] lines = text.split("\\r?\\n");

        for (String rawLine : lines) {
            String line = rawLine.trim();
            if (line.isEmpty()) {
                continue;
            }

            Matcher headingMatcher = HEADING_PATTERN.matcher(line);
            if (headingMatcher.matches()) {
                int level = headingMatcher.group(1).length();
                headingStack.removeIf(h -> h.level() >= level);
                headingStack.add(new Heading(level, headingMatcher.group(2).trim()));
            }

            int lineTokens = estimateTokens(line);

            if (lineTokens > maxTokens) {
                if (buffer.length() > 0) {
                    DocChunk flushed = flush(buffer, chunkIndex++, bufferHeadings);
                    if (flushed != null) chunks.add(flushed);
                    buffer.setLength(0);
                    tokenCount = 0;
                }
                String[] words = line.split("\\s+");
                StringBuilder wordBuffer = new StringBuilder();
                int wordTokens = 0;
                for (String word : words) {
                    if (wordTokens + 1 > maxTokens && wordBuffer.length() > 0) {
                        DocChunk flushed = flush(wordBuffer, chunkIndex++, path(headingStack));
                        if (flushed != null) chunks.add(flushed);
                        wordBuffer.setLength(0);
                        wordTokens = 0;
                    }
                    if (wordBuffer.length() > 0) wordBuffer.append(' ');
                    wordBuffer.append(word);
                    wordTokens++;
                }
                if (wordBuffer.length() > 0) {
                    bufferHeadings = path(headingStack);
                    buffer.append(wordBuffer);
                    tokenCount = wordTokens;
                }
                continue;
            }

            if (tokenCount + lineTokens > maxTokens && buffer.length() > 0) {
                DocChunk flushed = flush(buffer, chunkIndex++, bufferHeadings);
                if (flushed != null) chunks.add(flushed);
                buffer.setLength(0);
                tokenCount = 0;
            }

            if (buffer.length() > 0) {
                buffer.append("\n\n");
            } else {
                bufferHeadings = path(headingStack);
            }
            buffer.append(line);
            tokenCount += lineTokens;
        }

        if (buffer.length() > 0) {
            DocChunk flushed = flush(buffer, chunkIndex, bufferHeadings);
            if (flushed != null) chunks.add(flushed);
        }

        return chunks;
    }

    private List<String> path(List<Heading> stack) {
        List<String> path = new ArrayList<>(stack.size());
        for (Heading h : stack) path.add(h.text());
        return path;
    }

    private DocChunk flush(StringBuilder buffer, int index, List<String> headings) {
        String content = buffer.toString().trim();
        if (content.isEmpty()) return null;
        return new DocChunk(content, index, new ArrayList<>(headings), Collections.emptyList());
    }

    private int estimateTokens(String text) {
        if (text == null || text.isBlank()) return 0;
        return text.split("\\s+").length;
    }
}
