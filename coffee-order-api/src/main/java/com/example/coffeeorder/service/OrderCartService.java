package com.example.coffeeorder.service;

import com.example.coffeeorder.dto.OrderResponseDto;
import com.example.coffeeorder.dto.TwosomeCartItemResponse;
import com.example.coffeeorder.dto.TwosomeCartQtyAdjustRequest;
import com.example.coffeeorder.entity.Member;
import com.example.coffeeorder.exception.TwosomeStoreException;
import com.example.coffeeorder.repository.MemberRepository;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;

/**
 * 메뉴를 바꾸거나 취소한 주문의 음료를 대표 투썸 장바구니에서 뺀다.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OrderCartService {

    private static final Duration LOCK_WAIT = Duration.ofSeconds(10);
    private static final List<String> CUSTOM_CODES = List.of(
            "CSTM_GRP_CD", "TYPE_ADD_CD", "CSTM_ADD_CD", "TYPE_CHG_CD", "CSTM_CHG_CD");
    private static final String CHECK_CART = " 실제 장바구니 수량을 확인해주세요.";

    private final OrderService orderService;
    private final MemberRepository memberRepository;
    private final TwosomeStoreIntegrationService twosomeStoreIntegrationService;
    private final DistributedLockService lockService;
    private final ObjectMapper objectMapper;

    /**
     * 장바구니에서 주문 음료 1개를 뺀다. 주문은 이미 저장된 뒤이므로 실패해도 예외 대신 안내 문구로 알린다.
     *
     * @param order 바꾸거나 취소하기 전의 주문
     * @return 화면 안내 문구. 장바구니 반영 기록이 없는 주문이면 null
     */
    public String removeFromCart(OrderResponseDto order) {
        Long repMemberId = order.getCartReflectedBy();
        if (repMemberId == null) {
            return null;
        }
        if (!isInCart(order.getCartReflectedAt(), order.getExternalOrderLinkedAt())) {
            log.info("Kept cart items of an order linked to a Twosome order (orderId={})", order.getId());
            return "이미 투썸에서 주문한 것으로 기록돼 장바구니에서 빼지 않았습니다. 실제 투썸 주문은 바뀌지 않습니다."
                    + CHECK_CART;
        }
        String cart = memberRepository.findById(repMemberId).map(Member::getName).orElse("대표") + " 장바구니";
        try {
            return lockService.tryWithLock(TwosomePaymentObservationService.lockKey(repMemberId),
                            LOCK_WAIT, Duration.ZERO, () -> removeOne(order, cart))
                    .orElseThrow(() -> new TwosomeStoreException("같은 대표의 장바구니 작업이 끝나지 않았습니다."));
        } catch (RuntimeException e) {
            log.warn("Failed to remove order item from cart (orderId={}, repMemberId={})",
                    order.getId(), repMemberId, e);
            return cart + "에서 '" + order.getMenuName() + "' 1개를 빼는 중 오류가 났습니다."
                    + (e instanceof TwosomeStoreException ? " " + e.getMessage() : "") + CHECK_CART;
        }
    }

    private String removeOne(OrderResponseDto order, String cart) {
        String sessionKey = TwosomeStoreIntegrationService.repSessionKey(order.getCartReflectedBy());
        JsonNode cstmInfo = readCustom(order.getCstmInfo());
        List<String> customKeys = customKeys(cstmInfo);
        List<TwosomeCartItemResponse> lines = findLines(sessionKey, order, customKeys);
        int inCart = totalQty(lines);

        // 이 주문분을 이미 따로 뺐으면 남은 수량은 다른 주문 몫이다. 다른 주문 수보다 많이 담겼을 때만 뺀다.
        long otherOrders = orderService.findTodayOrders().stream()
                .filter(other -> !other.getId().equals(order.getId())
                        && order.getCartReflectedBy().equals(other.getCartReflectedBy())
                        && isInCart(other.getCartReflectedAt(), other.getExternalOrderLinkedAt())
                        && other.getTwosomeMenu() != null
                        && isSameMenu(order, other.getVariantMenuCd(), other.getTwosomeMenu().getMenuCd(),
                                other.getVariantOpts())
                        && customKeys.equals(customKeys(readCustom(other.getCstmInfo()))))
                .count();
        if (inCart <= otherOrders) {
            log.info("Kept cart items (orderId={}, inCart={}, otherOrders={})", order.getId(), inCart, otherOrders);
            return cart + (inCart == 0
                    ? "에 옵션까지 같은 '" + order.getMenuName() + "' 항목이 없어 빼지 않았습니다."
                    : "의 '" + order.getMenuName() + "' " + inCart + "개는 다른 주문분으로 보여 빼지 않았습니다.")
                    + CHECK_CART;
        }

        TwosomeCartItemResponse line = Collections.min(lines,
                Comparator.comparingInt(TwosomeCartItemResponse::getQty));
        TwosomeStoreException failure = null;
        try {
            if (line.getQty() > 1) {
                twosomeStoreIntegrationService.adjustCartItemQty(sessionKey, line.getCartNo(),
                        new TwosomeCartQtyAdjustRequest(line.getCartDtlNo(), line.getQty() - 1,
                                objectMapper.convertValue(cstmInfo, new TypeReference<>() {
                                }), line.getQty()));
            } else {
                twosomeStoreIntegrationService.removeCartItem(sessionKey, line.getCartNo(), line.getCartDtlNo());
            }
        } catch (TwosomeStoreException e) {
            // 처리되고 응답만 못 받았을 수 있어, 결과는 장바구니를 다시 읽어 판단한다
            log.warn("Cart removal failed, checking the quantity again (orderId={})", order.getId(), e);
            failure = e;
        }
        int left;
        try {
            left = totalQty(findLines(sessionKey, order, customKeys));
        } catch (TwosomeStoreException e) {
            log.warn("Failed to read the cart again after removal (orderId={}, before={})", order.getId(), inCart, e);
            return cart + "에서 '" + order.getMenuName() + "' 1개를 뺐는지 확인하지 못했습니다(빼기 전 " + inCart + "개). "
                    + (failure != null ? failure : e).getMessage() + CHECK_CART;
        }
        if (left == inCart - 1) {
            return cart + "에서 '" + order.getMenuName() + "' 1개를 뺐습니다.";
        }
        log.warn("Unexpected cart quantity after removal (orderId={}, before={}, after={})",
                order.getId(), inCart, left);
        return cart + "에서 '" + order.getMenuName() + "' 1개를 제대로 빼지 못했습니다(빼기 전 " + inCart + "개, 지금 "
                + left + "개)." + (failure != null ? " " + failure.getMessage() : "") + CHECK_CART;
    }

    /** 옵션까지 주문과 같은 장바구니 줄 */
    private List<TwosomeCartItemResponse> findLines(String sessionKey, OrderResponseDto order,
                                                    List<String> customKeys) {
        return twosomeStoreIntegrationService.getCartItems(sessionKey).stream()
                .filter(line -> isSameMenu(order, line.getMenuCd(), line.getUpMenuCd(), line.getMenuOptVal()))
                .filter(line -> {
                    List<String> lineKeys = customKeys(twosomeStoreIntegrationService.getCartCustomList(
                            sessionKey, line.getCartNo(), line.getCartDtlNo()));
                    if (lineKeys.isEmpty() && line.getCstmCnt() > 0) {
                        throw new TwosomeStoreException("장바구니의 퍼스널 옵션을 확인하지 못했습니다.");
                    }
                    return customKeys.equals(lineKeys);
                })
                .toList();
    }

    private static int totalQty(List<TwosomeCartItemResponse> lines) {
        return lines.stream().mapToInt(TwosomeCartItemResponse::getQty).sum();
    }

    /**
     * 투썸 주문에 연결된 뒤 다시 담지 않았으면 장바구니를 떠난 것으로 본다.
     * 메뉴를 바꾸거나 투썸 주문이 취소되면 다시 담을 수 있어 시각을 비교한다.
     */
    private static boolean isInCart(LocalDateTime reflectedAt, LocalDateTime linkedAt) {
        return linkedAt == null || reflectedAt.isAfter(linkedAt);
    }

    /**
     * 변형 코드는 옵션 조합으로 조회한 값이라, 코드가 같으면 옵션도 같다고 본다.
     * 변형 코드 없이 저장된 주문이 있을 수 있어 그때만 기본 코드와 옵션 조합으로 비교한다.
     */
    private static boolean isSameMenu(OrderResponseDto order, String variantMenuCd, String menuCd, String opts) {
        return order.getVariantMenuCd() != null && variantMenuCd != null
                ? order.getVariantMenuCd().equals(variantMenuCd)
                : order.getTwosomeMenuCode() != null && order.getTwosomeMenuCode().equals(menuCd)
                        && Objects.equals(order.getVariantOpts(), opts);
    }

    /** 퍼스널 옵션 비교값. 조정 옵션은 수량 0으로 보내므로 장바구니 응답이 0이든 1이든 같게 본다. */
    private static List<String> customKeys(JsonNode options) {
        List<String> keys = new ArrayList<>();
        for (JsonNode option : options) {
            StringBuilder key = new StringBuilder();
            CUSTOM_CODES.forEach(code -> key.append(option.path(code).asText("")).append('|'));
            keys.add(key.append(Math.max(1, option.path("CSTM_ORD_CNT").asInt())).toString());
        }
        Collections.sort(keys);
        return keys;
    }

    private JsonNode readCustom(String cstmInfo) {
        try {
            return objectMapper.readTree(cstmInfo == null || cstmInfo.isBlank() ? "[]" : cstmInfo);
        } catch (JsonProcessingException e) {
            throw new TwosomeStoreException("주문의 퍼스널 옵션을 읽지 못했습니다.", e);
        }
    }
}
