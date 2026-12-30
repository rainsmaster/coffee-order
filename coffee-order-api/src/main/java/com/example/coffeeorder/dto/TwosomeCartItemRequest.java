package com.example.coffeeorder.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 투썸 장바구니 담기 요청 항목
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class TwosomeCartItemRequest {

    private String menuCd;          // 기본 메뉴 코드
    private String upMenuCd;        // 원메뉴 코드 (일반 메뉴는 menuCd와 동일)
    private String midCd;           // 중분류 코드 (미지정 시 DB에서 보완)
    private Integer qty;            // 수량
    private List<String> opts;      // 선택 옵션 조합 (["010I","020L",...])
    private String variantMenuCd;   // 변형 메뉴 코드 (opts 조합의 resolve 결과, 비어 있으면 담을 때 확인)
    private List<Map<String, Object>> cstmInfo; // 투썸 퍼스널 옵션 (cartCstmInfo 배열, 필드명 원문 그대로)
    private Long orderId;           // 팀 주문 ID. 있으면 화면이 읽은 뒤 담겼거나 바뀐 주문과 이미 결제한 주문은 담지 않음
    private LocalDateTime cartReflectedAt; // 화면에서 본 담김 시각. 이미 담은 주문을 일부러 한 번 더 담을 때만 있음
}
