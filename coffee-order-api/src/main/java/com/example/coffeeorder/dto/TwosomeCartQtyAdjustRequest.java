package com.example.coffeeorder.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;

/**
 * 투썸 장바구니 수량 조정 요청 (삭제 + 재담기 조합).
 * cartNo는 경로에서 받는다.
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class TwosomeCartQtyAdjustRequest {

    private String cartDtlNo;   // 수량을 바꿀 항목의 상세 키
    private Integer qty;        // 새 수량 (1 이상)
    private List<Map<String, Object>> cstmInfo; // 재담기용 퍼스널 옵션 (cartCstmInfo 배열 복원분)
    private Integer expectedQty; // 바꾸기 전에 보고 있던 수량. 실제 수량과 다르면 바꾸지 않음 (없으면 확인 생략)
}
