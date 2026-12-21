package dev.creesch.model;

import lombok.Builder;
import lombok.Data;

@Data
@Builder
public class HistoryMetaDataPayload {

    private long oldestMessageTimestamp;
    private String oldestMessageId;
    boolean moreHistoryAvailable;
}
