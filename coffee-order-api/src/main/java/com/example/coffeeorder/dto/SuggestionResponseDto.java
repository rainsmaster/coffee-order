package com.example.coffeeorder.dto;

import com.example.coffeeorder.entity.Suggestion;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class SuggestionResponseDto {
    private Long id;
    private String title;
    private String content;
    private String author;
    private Boolean pinned;
    private Boolean deleted;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
    private int commentCount;

    public static SuggestionResponseDto from(Suggestion suggestion, int commentCount) {
        SuggestionResponseDto dto = new SuggestionResponseDto();
        dto.setId(suggestion.getId());
        dto.setDeleted("Y".equals(suggestion.getDelYn()));

        if (dto.getDeleted()) {
            dto.setTitle("삭제된 글입니다");
            dto.setContent("");
            dto.setAuthor("");
        } else {
            dto.setTitle(suggestion.getTitle());
            dto.setContent(suggestion.getContent());
            dto.setAuthor(suggestion.getAuthor());
        }

        dto.setPinned(suggestion.getPinned());
        dto.setCreatedAt(suggestion.getCreatedAt());
        dto.setUpdatedAt(suggestion.getUpdatedAt());
        dto.setCommentCount(commentCount);
        return dto;
    }

}
